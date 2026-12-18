import * as THREE from 'three';
import { buildRig } from '@vs/rig-builder';
import type { ImageCamera, Px } from '@vs/type-editor-core';
import type { VehicleType } from '@vs/vehicle-type';

/** Meshes outlined: shells, bellows, door leaves, the lamp/sign/fleet planes and the detail parts. */
export const OUTLINED = /^(shell_|bellows_|door_|light_|sign_|fleet_|part_)/;
/** Crease angle (degrees): sharper edges are always drawn, as THREE.EdgesGeometry does. */
export const CREASE_DEG = 25;

/**
 * Rig edges in world space:
 * - `fixed`: creases and open boundaries, drawn in every view (xyz pairs, flat);
 * - `cand` + `normals`: smooth edges with the normals of their two faces. Such an edge is on the
 *   silhouette for a view direction d when the faces differ in facing (see `viewSegments`). This
 *   is what outlines a smooth roof or nose, which a crease-only EdgesGeometry leaves out.
 */
export interface RigEdges { fixed: Float32Array; cand: Float32Array; normals: Float32Array }

function meshEdges(m: THREE.Mesh, fixed: number[], cand: number[], normals: number[]) {
  const pos = m.geometry.getAttribute('position');
  if (!pos) return;
  const index = m.geometry.getIndex();
  const nTri = (index ? index.count : pos.count) / 3;
  // Weld vertices by position so faces across UV/normal seams share edges.
  const ids = new Map<string, number>();
  const verts: THREE.Vector3[] = [];
  const vid = (i: number) => {
    const v = new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld);
    const k = `${Math.round(v.x * 1e5)},${Math.round(v.y * 1e5)},${Math.round(v.z * 1e5)}`;
    let id = ids.get(k);
    if (id === undefined) {
      id = verts.length;
      ids.set(k, id);
      verts.push(v);
    }
    return id;
  };
  const faceN: THREE.Vector3[] = [];
  const edges = new Map<string, { a: number; b: number; faces: number[] }>();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  for (let t = 0; t < nTri; t++) {
    const tri = [0, 1, 2].map((k) => vid(index ? index.getX(t * 3 + k) : t * 3 + k));
    if (tri[0] === tri[1] || tri[1] === tri[2] || tri[0] === tri[2]) continue;
    const n = new THREE.Vector3().crossVectors(ab.subVectors(verts[tri[1]], verts[tri[0]]), ac.subVectors(verts[tri[2]], verts[tri[0]]));
    if (n.lengthSq() < 1e-18) continue;
    n.normalize();
    const f = faceN.length;
    faceN.push(n);
    for (let k = 0; k < 3; k++) {
      const a = tri[k];
      const b = tri[(k + 1) % 3];
      const key = a < b ? `${a}_${b}` : `${b}_${a}`;
      const e = edges.get(key);
      if (e) e.faces.push(f);
      else edges.set(key, { a, b, faces: [f] });
    }
  }
  const cos = Math.cos((CREASE_DEG * Math.PI) / 180);
  for (const { a, b, faces } of edges.values()) {
    const pa = verts[a];
    const pb = verts[b];
    const seg = [pa.x, pa.y, pa.z, pb.x, pb.y, pb.z];
    if (faces.length !== 2) {
      fixed.push(...seg);
      continue;
    }
    const n1 = faceN[faces[0]];
    // Neighbours wound the other way (double-sided shells) get their normal flipped to agree.
    const n2 = n1.dot(faceN[faces[1]]) < 0 ? faceN[faces[1]].clone().negate() : faceN[faces[1]];
    if (n1.dot(n2) < cos) fixed.push(...seg);
    else {
      cand.push(...seg);
      normals.push(n1.x, n1.y, n1.z, n2.x, n2.y, n2.z);
    }
  }
}

export function rigEdges(type: VehicleType): RigEdges {
  const root = buildRig(type);
  root.updateMatrixWorld(true);
  const fixed: number[] = [];
  const cand: number[] = [];
  const normals: number[] = [];
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && OUTLINED.test(m.name)) meshEdges(m, fixed, cand, normals);
  });
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    m.geometry?.dispose();
    for (const mat of Array.isArray(m.material) ? m.material : m.material ? [m.material] : []) mat.dispose();
  });
  return { fixed: new Float32Array(fixed), cand: new Float32Array(cand), normals: new Float32Array(normals) };
}

/** Below this |n·d| a face counts as edge-on. */
const EDGE_ON = 1e-6;
/** +1 facing the camera, -1 facing away, 0 edge-on (a flat roof in the side view). */
const facing = (s: number) => (s > EDGE_ON ? 1 : s < -EDGE_ON ? -1 : 0);

/**
 * World segments (xyz pairs) visible as outline from a camera: creases plus that view's
 * silhouettes, i.e. smooth edges whose two faces differ in facing (front/away/edge-on). The
 * edge-on case keeps the boundary of a flat face seen side-on, such as a flat roof top.
 */
export function viewSegments(e: RigEdges, cam: THREE.Camera): Float32Array {
  // Orthographic: one view direction. Perspective: the direction from the eye to each edge's midpoint.
  const persp = (cam as THREE.PerspectiveCamera).isPerspectiveCamera === true;
  const d = cam.getWorldDirection(new THREE.Vector3());
  const eye = cam.getWorldPosition(new THREE.Vector3());
  const keep: number[] = [];
  for (let k = 0; k < e.normals.length / 6; k++) {
    const n = e.normals;
    if (persp) {
      const c = e.cand;
      d.set((c[k * 6] + c[k * 6 + 3]) / 2 - eye.x, (c[k * 6 + 1] + c[k * 6 + 4]) / 2 - eye.y, (c[k * 6 + 2] + c[k * 6 + 5]) / 2 - eye.z);
    }
    const s1 = n[k * 6] * d.x + n[k * 6 + 1] * d.y + n[k * 6 + 2] * d.z;
    const s2 = n[k * 6 + 3] * d.x + n[k * 6 + 4] * d.y + n[k * 6 + 5] * d.z;
    if (facing(s1) !== facing(s2)) keep.push(k);
  }
  const out = new Float32Array(e.fixed.length + keep.length * 6);
  out.set(e.fixed);
  keep.forEach((k, i) => out.set(e.cand.subarray(k * 6, k * 6 + 6), e.fixed.length + i * 6));
  return out;
}

/** Segments projected to natural image pixels (pairs of points). */
export function projectSegments(segs: Float32Array, camera: ImageCamera): Px[] {
  const { image } = camera;
  const cam = camera.three();
  const out: Px[] = new Array(segs.length / 3);
  const v = new THREE.Vector3();
  for (let k = 0; k < out.length; k++) {
    v.set(segs[k * 3], segs[k * 3 + 1], segs[k * 3 + 2]).project(cam);
    out[k] = [((v.x + 1) / 2) * image.width, ((1 - v.y) / 2) * image.height];
  }
  return out;
}
