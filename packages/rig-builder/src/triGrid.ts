import * as THREE from 'three';

/** Target cells along the longest side of the box. */
const CELLS = 48;

export interface GridHit {
  distance: number;
  /** the triangle's own normal (from its corner order), as three.js reports `face.normal` */
  normal: THREE.Vector3;
}

/**
 * Double-sided ray casts against a fixed geometry in its own frame, bucketed in a uniform grid so a ray only tests the
 * triangles in the cells its segment's box covers. Hits are the same as three.js `Mesh.raycast` with a double-sided
 * material and an identity world matrix (same triangle test, same distances), without testing every triangle: the
 * planes' snapping and the shell recess cast many rays at large shells.
 */
export class TriangleGrid {
  private readonly tris: THREE.Vector3[][] = [];
  private readonly cells = new Map<number, number[]>();
  private readonly box = new THREE.Box3();
  private readonly size: number;
  private readonly dims: [number, number, number];
  private stamp: Uint32Array;
  private pass = 0;

  constructor(geo: THREE.BufferGeometry) {
    const pos = geo.getAttribute('position');
    const index = geo.getIndex();
    const n = (index ? index.count : pos.count) / 3;
    const at = (k: number) => new THREE.Vector3().fromBufferAttribute(pos, index ? index.getX(k) : k);
    for (let t = 0; t < n; t++) this.tris.push([at(3 * t), at(3 * t + 1), at(3 * t + 2)]);
    for (const t of this.tris) for (const v of t) this.box.expandByPoint(v);
    const ext = this.box.getSize(new THREE.Vector3());
    this.size = Math.max(ext.x, ext.y, ext.z, 1e-6) / CELLS;
    this.dims = [ext.x, ext.y, ext.z].map((e) => Math.max(1, Math.ceil(e / this.size))) as [number, number, number];
    this.stamp = new Uint32Array(this.tris.length);
    const tb = new THREE.Box3();
    this.tris.forEach((t, k) => {
      tb.setFromPoints(t);
      this.forCells(tb.min, tb.max, (key) => {
        const c = this.cells.get(key);
        if (c) c.push(k);
        else this.cells.set(key, [k]);
      });
    });
  }

  private cell(v: number, axis: 0 | 1 | 2): number {
    const lo = axis === 0 ? this.box.min.x : axis === 1 ? this.box.min.y : this.box.min.z;
    return Math.min(this.dims[axis] - 1, Math.max(0, Math.floor((v - lo) / this.size)));
  }

  private forCells(min: THREE.Vector3, max: THREE.Vector3, f: (key: number) => void) {
    const [x0, y0, z0] = [this.cell(min.x, 0), this.cell(min.y, 1), this.cell(min.z, 2)];
    const [x1, y1, z1] = [this.cell(max.x, 0), this.cell(max.y, 1), this.cell(max.z, 2)];
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) f((x * this.dims[1] + y) * this.dims[2] + z);
  }

  /** Every hit of the ray at distance near..far, nearest first. */
  intersect(origin: THREE.Vector3, direction: THREE.Vector3, near = 0, far = Infinity): GridHit[] {
    const ray = new THREE.Ray(origin.clone(), direction.clone().normalize());
    // the part of the ray inside the (slightly grown) box, clipped to near..far
    const grown = this.box.clone().expandByScalar(this.size * 1e-3 + 1e-9);
    let t0 = near, t1 = far;
    for (const a of ['x', 'y', 'z'] as const) {
      const o = ray.origin[a], d = ray.direction[a];
      if (Math.abs(d) < 1e-15) {
        if (o < grown.min[a] || o > grown.max[a]) return [];
        continue;
      }
      let ta = (grown.min[a] - o) / d, tb = (grown.max[a] - o) / d;
      if (ta > tb) [ta, tb] = [tb, ta];
      t0 = Math.max(t0, ta);
      t1 = Math.min(t1, tb);
    }
    if (!(t0 <= t1)) return [];
    const a = ray.at(t0, new THREE.Vector3()), b = ray.at(t1, new THREE.Vector3());
    const min = a.clone().min(b), max = a.clone().max(b);
    if (++this.pass === 0xffffffff) {
      this.stamp.fill(0);
      this.pass = 1;
    }
    const hits: GridHit[] = [];
    const point = new THREE.Vector3();
    this.forCells(min, max, (key) => {
      for (const k of this.cells.get(key) ?? []) {
        if (this.stamp[k] === this.pass) continue;
        this.stamp[k] = this.pass;
        const [pa, pb, pc] = this.tris[k];
        if (ray.intersectTriangle(pa, pb, pc, false, point) === null) continue;
        const distance = origin.distanceTo(point);
        if (distance < near || distance > far) continue;
        hits.push({ distance, normal: THREE.Triangle.getNormal(pa, pb, pc, new THREE.Vector3()) });
      }
    });
    return hits.sort((p, q) => p.distance - q.distance);
  }
}
