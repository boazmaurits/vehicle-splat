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
  /** 9 coordinates per triangle */
  private readonly xyz: Float64Array;
  private readonly count: number;
  /** triangle ids per cell, compressed: cell c holds ids[offsets[c] .. offsets[c + 1]) */
  private readonly offsets: Uint32Array;
  private readonly ids: Uint32Array;
  private readonly min: [number, number, number];
  private readonly max: [number, number, number];
  private readonly size: number;
  private readonly dims: [number, number, number];
  private readonly stamp: Uint32Array;
  private pass = 0;

  constructor(geo: THREE.BufferGeometry) {
    const pos = geo.getAttribute('position');
    const index = geo.getIndex();
    const count = (index ? index.count : pos.count) / 3;
    const xyz = new Float64Array(count * 9);
    const min: [number, number, number] = [Infinity, Infinity, Infinity], max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
    for (let c = 0; c < count * 3; c++) {
      const v = index ? index.getX(c) : c;
      for (let a = 0; a < 3; a++) {
        const x = pos.getComponent(v, a);
        xyz[c * 3 + a] = x;
        if (x < min[a]) min[a] = x;
        if (x > max[a]) max[a] = x;
      }
    }
    this.xyz = xyz;
    this.count = count;
    this.min = min;
    this.max = max;
    this.size = Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2], 1e-6) / CELLS;
    this.dims = [0, 1, 2].map((a) => Math.max(1, Math.ceil((max[a] - min[a]) / this.size))) as [number, number, number];
    this.stamp = new Uint32Array(count);
    // two passes over the triangles' cell ranges: count, then fill
    const cells = this.dims[0] * this.dims[1] * this.dims[2];
    const offsets = new Uint32Array(cells + 1);
    const lo = [0, 0, 0], hi = [0, 0, 0];
    const range = (t: number) => {
      for (let a = 0; a < 3; a++) {
        const p = t * 9 + a;
        const v0 = xyz[p], v1 = xyz[p + 3], v2 = xyz[p + 6];
        lo[a] = this.cell(Math.min(v0, v1, v2), a);
        hi[a] = this.cell(Math.max(v0, v1, v2), a);
      }
    };
    const each = (f: (key: number) => void) => {
      for (let x = lo[0]; x <= hi[0]; x++) for (let y = lo[1]; y <= hi[1]; y++) for (let z = lo[2]; z <= hi[2]; z++) f((x * this.dims[1] + y) * this.dims[2] + z);
    };
    for (let t = 0; t < count; t++) {
      range(t);
      each((key) => offsets[key + 1]++);
    }
    for (let c = 0; c < cells; c++) offsets[c + 1] += offsets[c];
    const fill = offsets.slice(0, cells);
    const ids = new Uint32Array(offsets[cells]);
    for (let t = 0; t < count; t++) {
      range(t);
      each((key) => (ids[fill[key]++] = t));
    }
    this.offsets = offsets;
    this.ids = ids;
  }

  private cell(v: number, axis: number): number {
    return Math.min(this.dims[axis] - 1, Math.max(0, Math.floor((v - this.min[axis]) / this.size)));
  }

  /** Every hit of the ray at distance near..far, nearest first. */
  intersect(origin: THREE.Vector3, direction: THREE.Vector3, near = 0, far = Infinity): GridHit[] {
    if (this.count === 0) return [];
    const ray = new THREE.Ray(origin.clone(), direction.clone().normalize());
    // the part of the ray inside the (slightly grown) box, clipped to near..far
    const grow = this.size * 1e-3 + 1e-9;
    let t0 = near, t1 = far;
    for (let a = 0; a < 3; a++) {
      const o = ray.origin.getComponent(a), d = ray.direction.getComponent(a);
      const bl = this.min[a] - grow, bh = this.max[a] + grow;
      if (Math.abs(d) < 1e-15) {
        if (o < bl || o > bh) return [];
        continue;
      }
      let ta = (bl - o) / d, tb = (bh - o) / d;
      if (ta > tb) [ta, tb] = [tb, ta];
      t0 = Math.max(t0, ta);
      t1 = Math.min(t1, tb);
    }
    if (!(t0 <= t1)) return [];
    const pa = ray.at(t0, new THREE.Vector3()), pb = ray.at(t1, new THREE.Vector3());
    const lo = [0, 1, 2].map((a) => this.cell(Math.min(pa.getComponent(a), pb.getComponent(a)), a));
    const hi = [0, 1, 2].map((a) => this.cell(Math.max(pa.getComponent(a), pb.getComponent(a)), a));
    if (++this.pass === 0xffffffff) {
      this.stamp.fill(0);
      this.pass = 1;
    }
    const hits: GridHit[] = [];
    const point = new THREE.Vector3(), A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3();
    const xyz = this.xyz;
    for (let x = lo[0]; x <= hi[0]; x++) for (let y = lo[1]; y <= hi[1]; y++) for (let z = lo[2]; z <= hi[2]; z++) {
      const key = (x * this.dims[1] + y) * this.dims[2] + z;
      for (let j = this.offsets[key]; j < this.offsets[key + 1]; j++) {
        const k = this.ids[j];
        if (this.stamp[k] === this.pass) continue;
        this.stamp[k] = this.pass;
        const p = k * 9;
        A.set(xyz[p], xyz[p + 1], xyz[p + 2]);
        B.set(xyz[p + 3], xyz[p + 4], xyz[p + 5]);
        C.set(xyz[p + 6], xyz[p + 7], xyz[p + 8]);
        if (ray.intersectTriangle(A, B, C, false, point) === null) continue;
        const distance = origin.distanceTo(point);
        if (distance < near || distance > far) continue;
        hits.push({ distance, normal: THREE.Triangle.getNormal(A, B, C, new THREE.Vector3()) });
      }
    }
    return hits.sort((p, q) => p.distance - q.distance);
  }
}
