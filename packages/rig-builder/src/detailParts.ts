import * as THREE from 'three';
import type { DetailPartDef, VehicleType } from '@vs/vehicle-type';
import { toBodyX } from './endLocal';
import { patchGeometry } from './patch';
import { sweepGeometry } from './sweep';

/** Gap between a part's inner side and the shell recessed under it. */
export const RECESS_GAP = 0.002;
/** A shell vertex has a part over it when its outward ray hits the part within this distance. */
const COVER_REACH = 0.3;
/**
 * The outward ray starts this far behind the vertex. The shell lies on the part's outer surface by design (the
 * silhouette is the envelope including the parts), so a ray from the vertex itself is a knife-edge case; starting it
 * 1 cm inside also catches a shell vertex up to 1 cm outside the part.
 */
const COVER_BACKOFF = 0.01;
const MERGE = 1e-6;

const partMaterial = () => new THREE.MeshStandardMaterial({ color: 0x9a9a9a, roughness: 0.7, metalness: 0.1 });

/** End-local geometry of a part: x = d, y = y, z = z. */
function partGeometry(p: DetailPartDef): THREE.BufferGeometry {
  return p.kind === 'frontPanel' ? patchGeometry(p.curves, p.thickness) : sweepGeometry(p.profile, p.path);
}

/**
 * Maps end-local geometry (x = d) to body-local x = sign·(Lᵢ/2 − d). At the front this is a reflection in x, so the
 * triangle winding is flipped and the normals' x negated to keep the part wound outward; at the rear it is a shift.
 */
function toBody(g: THREE.BufferGeometry, type: VehicleType, i: number, end: 'front' | 'rear'): THREE.BufferGeometry {
  const pos = g.getAttribute('position'), nor = g.getAttribute('normal');
  const front = end === 'front';
  for (let k = 0; k < pos.count; k++) {
    pos.setX(k, toBodyX(type, i, end, pos.getX(k)));
    if (front) nor.setX(k, -nor.getX(k));
  }
  if (front) {
    // non-indexed: swap the 2nd and 3rd corner of every triangle
    for (const a of [pos, nor]) {
      for (let k = 0; k < a.count; k += 3) {
        for (let c = 0; c < 3; c++) {
          const t = a.getComponent(k + 1, c);
          a.setComponent(k + 1, c, a.getComponent(k + 2, c));
          a.setComponent(k + 2, c, t);
        }
      }
    }
  }
  return g;
}

/** Length of the end region of `end` on section i: the silhouette start, else the nose length, else the section. */
function regionLength(type: VehicleType, i: number, end: 'front' | 'rear'): number {
  const sil = type.detail?.silhouette;
  const L = type.sections[i].length;
  const start = sil ? (end === 'front' ? sil.front : (sil.rear ?? sil.front)).start : type.sections[i].nose?.length;
  return Math.min(start ?? L, L);
}

interface Placed {
  mesh: THREE.Mesh;
  end: 'front' | 'rear';
  /** double-sided identity probe sharing the mesh geometry */
  probe: THREE.Mesh;
  box: THREE.Box3;
}

/**
 * `part_{id}` meshes for body i, in body-local coordinates, added to `body` and returned: front parts on the first
 * section, rear parts on the last, plus `part_{id}_rear` (the front data at the rear end) for front parts with
 * `rearCopy` (ignored on rear parts). A single-section vehicle gets all of them. Then recesses `shell_i` under them.
 * A type without `detail` (or without parts on this body) adds nothing and leaves the shell untouched.
 */
export function addDetailParts(type: VehicleType, i: number, body: THREE.Group): THREE.Mesh[] {
  const parts = type.detail?.parts ?? [];
  const last = type.sections.length - 1;
  const placed: Placed[] = [];
  const place = (p: DetailPartDef, end: 'front' | 'rear', name: string) => {
    const geo = toBody(partGeometry(p), type, i, end);
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, partMaterial());
    mesh.name = name;
    const probe = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
    probe.updateMatrixWorld(true);
    placed.push({ mesh, end, probe, box: geo.boundingBox!.clone() });
  };
  for (const p of parts) {
    if (i === 0 && p.end === 'front') place(p, 'front', `part_${p.id}`);
    if (i === last && p.end === 'rear') place(p, 'rear', `part_${p.id}`);
    if (i === last && p.end === 'front' && p.rearCopy) place(p, 'rear', `part_${p.id}_rear`);
  }
  if (placed.length === 0) return [];
  for (const p of placed) body.add(p.mesh);
  const shell = body.getObjectByName(`shell_${i}`) as THREE.Mesh | undefined;
  if (shell) recessShell(type, i, shell.geometry, placed);
  return placed.map((p) => p.mesh);
}

/**
 * Moves every shell vertex in an end region that has a part over it to sit `depth + RECESS_GAP` inside the part's
 * outer surface, along its outward normal. The outer surface is the farthest hit of the outward ray within reach;
 * `depth` is the part's depth along the ray behind that point (a sweep's own depth; a patch's thickness, or more where
 * the ray crosses it obliquely), so the vertex ends just behind the part's inner side. Vertices are only moved inward.
 * Coincident vertices (the end cap repeats its ring) move together along their summed normal, so the shell stays closed.
 */
function recessShell(type: VehicleType, i: number, geo: THREE.BufferGeometry, placed: Placed[]): void {
  const pos = geo.getAttribute('position'), nor = geo.getAttribute('normal');
  const half = type.sections[i].length / 2;
  const regions = { front: -1, rear: -1 };
  for (const p of placed) regions[p.end] = regionLength(type, i, p.end);
  const inRegion = (x: number) =>
    (regions.front >= 0 && half - x <= regions.front + MERGE) || (regions.rear >= 0 && x + half <= regions.rear + MERGE);

  // group coincident vertices
  const groups = new Map<string, number[]>();
  for (let k = 0; k < pos.count; k++) {
    if (!inRegion(pos.getX(k))) continue;
    const key = [pos.getX(k), pos.getY(k), pos.getZ(k)].map((v) => Math.round(v / MERGE)).join(',');
    const g = groups.get(key);
    if (g) g.push(k);
    else groups.set(key, [k]);
  }

  const ray = new THREE.Raycaster();
  const reach = COVER_REACH + COVER_BACKOFF;
  const v = new THREE.Vector3(), n = new THREE.Vector3(), o = new THREE.Vector3();
  let moved = false;
  for (const ks of groups.values()) {
    v.fromBufferAttribute(pos, ks[0]);
    n.set(0, 0, 0);
    for (const k of ks) n.add(new THREE.Vector3().fromBufferAttribute(nor, k));
    if (n.lengthSq() < 1e-24) continue;
    n.normalize();
    let shift = 0; // signed distance along n; most inward over all parts
    for (const p of placed) {
      if (p.box.distanceToPoint(v) > reach) continue;
      o.copy(v).addScaledVector(n, -COVER_BACKOFF);
      ray.set(o, n);
      ray.far = reach;
      const hits = ray.intersectObject(p.probe, false);
      if (hits.length === 0) continue;
      const outer = hits[hits.length - 1].distance - COVER_BACKOFF; // along n from v
      const depth = partDepth(ray, p.probe, o.copy(v).addScaledVector(n, outer), n);
      if (depth === undefined) continue;
      shift = Math.min(shift, outer - depth - RECESS_GAP);
    }
    if (shift < 0) {
      moved = true;
      for (const k of ks) pos.setXYZ(k, v.x + n.x * shift, v.y + n.y * shift, v.z + n.z * shift);
    }
  }
  if (moved) {
    pos.needsUpdate = true;
    geo.computeVertexNormals();
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
  }
}

/** Depth of the part along −n behind its outer-surface point `p`: the distance to where the inward ray leaves it. */
function partDepth(ray: THREE.Raycaster, probe: THREE.Mesh, p: THREE.Vector3, n: THREE.Vector3): number | undefined {
  const lift = 1e-4;
  const dir = n.clone().negate();
  ray.set(p.clone().addScaledVector(n, lift), dir);
  ray.far = Infinity;
  for (const h of ray.intersectObject(probe, false)) {
    // the outer face itself is entered at ~lift; the first face crossed leaving the part is its inner side
    if (h.distance > lift * 2 && h.face && h.face.normal.dot(dir) > 0) return h.distance - lift;
  }
  return undefined;
}
