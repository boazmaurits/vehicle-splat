import * as THREE from 'three';
import { arcParams, halfWidthAt, silhouetteRingAt } from '@vs/rig-builder';
import { sectionOffsets, type Vec2, type Vec3, type VehicleType } from '@vs/vehicle-type';
import type { ImageCamera } from './camera';
import type { Px } from './draft';

export type Constraint =
  | { kind: 'plane'; normal: Vec3; offset: number } // n·p = offset, vehicle frame
  | { kind: 'surface' } // first hit on the supplied surface mesh
  | { kind: 'free' }; // weighted closest point to >= 2 rays
/** The vehicle's centre plane, z = 0. */
export const CENTRE_PLANE: Constraint = { kind: 'plane', normal: [0, 0, 1], offset: 0 };
export const PHOTO_WEIGHT = { real: 1, gemini: 0.25 } as const;
export interface Observation { camera: ImageCamera; px: Px; weight: number }
export type PointSolve =
  | { ok: true; p: Vec3; residualM: number }
  | { ok: false; reason: 'no-observation' | 'parallel' | 'miss' | 'need-two-views' };

/** A ray this close to parallel with a plane (|n·dir|) does not hit it. */
const PARALLEL_EPS = 1e-9;
/** Rays of a `free` point must differ by at least this much (degrees). */
const MIN_RAY_ANGLE_DEG = 2;

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const at = (o: Vec3, d: Vec3, t: number): Vec3 => [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t];

/** Weighted mean of hits and the weighted RMS distance of the hits from it. */
function weightedMean(hits: { p: Vec3; w: number }[]): { p: Vec3; residualM: number } {
  const wsum = hits.reduce((s, h) => s + h.w, 0);
  const p: Vec3 = [0, 1, 2].map((k) => hits.reduce((s, h) => s + h.w * h.p[k], 0) / wsumOr1(wsum)) as Vec3;
  const r2 = hits.reduce((s, h) => s + h.w * dot(sub(h.p, p), sub(h.p, p)), 0) / wsumOr1(wsum);
  return { p, residualM: Math.sqrt(r2) };
}
const wsumOr1 = (w: number) => (w > 0 ? w : 1);

/** First hit of the ray on any mesh under `surface`, whatever the side culling of its material. */
function firstHit(surface: THREE.Object3D, origin: Vec3, dir: Vec3): Vec3 | undefined {
  const probeMaterial = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  const probes: THREE.Mesh[] = [];
  surface.updateWorldMatrix(true, true);
  surface.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const probe = new THREE.Mesh(m.geometry, probeMaterial);
    probe.matrixWorld.copy(m.matrixWorld);
    probe.matrixAutoUpdate = false;
    probes.push(probe);
  });
  const ray = new THREE.Raycaster(new THREE.Vector3(...origin), new THREE.Vector3(...dir).normalize());
  const hit = ray.intersectObjects(probes, false)[0];
  probeMaterial.dispose();
  return hit ? [hit.point.x, hit.point.y, hit.point.z] : undefined;
}

/** Weighted least-squares point closest to all rays (lines), or undefined when the rays are (nearly) parallel. */
function closestToRays(rays: { o: Vec3; d: Vec3; w: number }[]): { p: Vec3; residualM: number } | undefined {
  // Minimise sum w |(I - d dᵀ)(p - o)|²  =>  (sum w (I - d dᵀ)) p = sum w (I - d dᵀ) o
  const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  const b: Vec3 = [0, 0, 0];
  for (const { o, d, w } of rays) {
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        const m = w * ((i === j ? 1 : 0) - d[i] * d[j]);
        A[i][j] += m;
        b[i] += m * o[j];
      }
    }
  }
  const p = solve3(A, b);
  if (!p || !p.every(Number.isFinite)) return undefined;
  const wsum = rays.reduce((s, r) => s + r.w, 0);
  let r2 = 0;
  for (const { o, d, w } of rays) {
    const v = sub(p, o);
    const along = dot(v, d);
    r2 += w * Math.max(0, dot(v, v) - along * along);
  }
  return { p, residualM: Math.sqrt(r2 / wsumOr1(wsum)) };
}

function solve3(a: number[][], b: Vec3): Vec3 | undefined {
  const m = a.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < 3; c++) {
    let piv = c;
    for (let r = c + 1; r < 3; r++) if (Math.abs(m[r][c]) > Math.abs(m[piv][c])) piv = r;
    if (Math.abs(m[piv][c]) < 1e-12) return undefined;
    [m[c], m[piv]] = [m[piv], m[c]];
    for (let r = c + 1; r < 3; r++) {
      const k = m[r][c] / m[c][c];
      for (let j = c; j < 4; j++) m[r][j] -= k * m[c][j];
    }
  }
  const x: Vec3 = [0, 0, 0];
  for (let r = 2; r >= 0; r--) {
    let s = m[r][3];
    for (let j = r + 1; j < 3; j++) s -= m[r][j] * x[j];
    x[r] = s / m[r][r];
  }
  return x;
}

/**
 * Where the clicks in `obs` put one point, under constraint `c`. Never returns NaN: an observation that cannot be
 * resolved is dropped, and when none can the reason is reported.
 */
export function solvePoint(obs: Observation[], c: Constraint, surface?: THREE.Object3D): PointSolve {
  const live = obs.filter((o) => o.weight > 0);
  if (live.length === 0) return { ok: false, reason: 'no-observation' };
  const rays = live.map((o) => ({ ...o.camera.ray(o.px), w: o.weight }));

  if (c.kind === 'plane') {
    const hits: { p: Vec3; w: number }[] = [];
    for (const { origin, dir, w } of rays) {
      const nd = dot(c.normal, dir);
      if (!(Math.abs(nd) >= PARALLEL_EPS)) continue;
      const t = (c.offset - dot(c.normal, origin)) / nd;
      if (!Number.isFinite(t) || t < 0) continue; // behind the camera
      hits.push({ p: at(origin, dir, t), w });
    }
    return hits.length ? { ok: true, ...weightedMean(hits) } : { ok: false, reason: 'parallel' };
  }

  if (c.kind === 'surface') {
    if (!surface) return { ok: false, reason: 'miss' };
    const hits: { p: Vec3; w: number }[] = [];
    for (const { origin, dir, w } of rays) {
      const p = firstHit(surface, origin, dir);
      if (p) hits.push({ p, w });
    }
    return hits.length ? { ok: true, ...weightedMean(hits) } : { ok: false, reason: 'miss' };
  }

  // free
  if (rays.length < 2) return { ok: false, reason: 'need-two-views' };
  const cosMax = Math.cos((MIN_RAY_ANGLE_DEG * Math.PI) / 180);
  let apart = false;
  for (let i = 0; i < rays.length && !apart; i++) {
    for (let j = i + 1; j < rays.length; j++) {
      if (Math.abs(dot(rays[i].dir, rays[j].dir)) <= cosMax) {
        apart = true;
        break;
      }
    }
  }
  if (!apart) return { ok: false, reason: 'need-two-views' };
  const r = closestToRays(rays.map((x) => ({ o: x.origin, d: x.dir, w: x.w })));
  return r ? { ok: true, ...r } : { ok: false, reason: 'need-two-views' };
}

// ---------- skeleton points ----------

export interface SkeletonPoint { id: string; label: string; p: Vec3 }

/** Half the track gauge (1435 mm): the inner edge of each rail head, where the gauge is measured. */
const RAIL_HALF_GAUGE = 0.7175;

/** The side wall's top and bottom: the first and last outline vertices at the greatest half-width. */
function wallEdges(outline: Vec2[]): { top: Vec2; bottom: Vec2 } {
  const zMax = Math.max(...outline.map((p) => p[0]));
  const wall = outline.filter((p) => p[0] >= zMax - 1e-9);
  return { top: wall[wall.length - 1], bottom: wall[0] };
}

const both = (z: number): ['R' | 'L', number][] => [['R', z], ['L', -z]];

/** Points the silhouette cannot move; nose corners only when `silhouetteFrozen`. */
export function skeletonPoints(type: VehicleType, silhouetteFrozen: boolean): SkeletonPoint[] {
  const out: SkeletonPoint[] = [];
  const offs = sectionOffsets(type);
  const { floorHeight } = type.specs;
  const cs = type.crossSection;
  const edges = wallEdges(cs);

  type.sections.forEach((section, i) => {
    const cx = offs[i];
    for (const d of section.doors) {
      const side = d.side;
      for (const [vert, y] of [['bottom', floorHeight], ['top', floorHeight + d.height]] as const) {
        const z = (side === 'R' ? 1 : -1) * (halfWidthAt(cs, y) ?? Math.max(...cs.map((q) => q[0])));
        for (const [horiz, x] of [['front', cx + d.x + d.width / 2], ['rear', cx + d.x - d.width / 2]] as const) {
          out.push({ id: `door-${d.id}-${vert}-${horiz}`, label: `Door ${d.id}, ${vert} ${horiz} corner`, p: [x, y, z] });
        }
      }
    }
    // The ends that face a bellows: the one place a roof-edge point can be located along x in a photo.
    const n = type.sections.length;
    const ends: ['front' | 'rear', number][] = [];
    if (i > 0) ends.push(['front', cx + section.length / 2]);
    if (i < n - 1) ends.push(['rear', cx - section.length / 2]);
    for (const [end, x] of ends) {
      for (const [s, z] of both(edges.top[0])) {
        out.push({ id: `roof-edge-${i}-${end}-${s}`, label: `Section ${i + 1}, ${end} roof edge ${s}`, p: [x, edges.top[1], z] });
      }
    }
    section.runningGear.forEach((g, k) => {
      for (const [s, z] of both(RAIL_HALF_GAUGE)) {
        out.push({ id: `bogie-${i}-${k}-rail-${s}`, label: `Section ${i + 1}, bogie ${k + 1}, rail ${s}, inner edge of rail head`, p: [cx + g.x, 0, z] });
      }
    });
  });

  // Bellows between section j and j+1: its roof and floor edge, at the joint's middle (the bellows shrinks the outline).
  const BELLOWS_SCALE = 0.95;
  const ys = cs.map((p) => p[1]);
  const yc = (Math.min(...ys) + Math.max(...ys)) / 2;
  for (let j = 0; j + 1 < type.sections.length; j++) {
    const x = offs[j] - type.sections[j].length / 2 - type.jointGap / 2;
    for (const [part, e] of [['roof', edges.top], ['floor', edges.bottom]] as const) {
      const y = yc + (e[1] - yc) * BELLOWS_SCALE;
      for (const [s, z] of both(e[0] * BELLOWS_SCALE)) {
        out.push({ id: `bellows-${j}-${part}-${s}`, label: `Bellows ${j + 1}, ${part} edge ${s}`, p: [x, y, z] });
      }
    }
  }

  const sil = type.detail?.silhouette;
  if (silhouetteFrozen && sil) {
    const ends = [
      { end: 'front', sil: sil.front, x: type.specs.length / 2 },
      { end: 'rear', sil: sil.rear ?? sil.front, x: -type.specs.length / 2 },
    ] as const;
    for (const e of ends) {
      // The built ring at d = 0 (y and z are remapped by sideBottom/sideTop and plan), sampled at the end outline's vertices.
      const ring = silhouetteRingAt(type.crossSection, e.sil, 0, arcParams(e.sil.endOutline));
      let low = ring[0];
      for (const q of ring) if (q[1] < low[1] - 1e-12 || (Math.abs(q[1] - low[1]) <= 1e-12 && q[0] > low[0])) low = q;
      for (const [s, z] of both(low[0])) {
        out.push({ id: `nose-${e.end}-bottom-${s}`, label: `${e.end === 'front' ? 'Front' : 'Rear'} bottom corner ${s}`, p: [e.x, low[1], z] });
      }
    }
  }
  return out;
}
