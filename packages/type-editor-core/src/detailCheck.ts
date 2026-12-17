import * as THREE from 'three';
import type { DetailSilhouette, Vec3, VehicleType } from '@vs/vehicle-type';
import type { StageId, TracedCurve } from './detailDraft';
import { constraintFor, photoCameras, stageParams } from './detailSolve';
import type { TypeDraft } from './draft';
import { endX as endXOf, envelopeShell } from './envelope';
import { PHOTO_WEIGHT, solvePoint, type Constraint, type Observation } from './trace';

export interface CheckRow { curveId: string; pointIndex: number; distM: number; errPx: { photo: string; px: number }[] }
/** A traced point further than this (m) from the built stage is flagged. */
export const CHECK_WARN_M = 0.02;

type CheckedStage = 'silhouette' | 'bumper' | 'frontPanel';

/** World-space triangles with their bounding boxes, for a nearest-point search. */
class TriangleSet {
  private tris: { t: THREE.Triangle; box: THREE.Box3 }[] = [];
  add(mesh: THREE.Mesh, keep: (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => boolean = () => true) {
    const pos = mesh.geometry.getAttribute('position');
    const index = mesh.geometry.getIndex();
    const n = (index ? index.count : pos.count) / 3;
    const at = (k: number) => new THREE.Vector3().fromBufferAttribute(pos, index ? index.getX(k) : k).applyMatrix4(mesh.matrixWorld);
    for (let i = 0; i < n; i++) {
      const [a, b, c] = [at(3 * i), at(3 * i + 1), at(3 * i + 2)];
      if (!keep(a, b, c)) continue;
      this.tris.push({ t: new THREE.Triangle(a, b, c), box: new THREE.Box3().setFromPoints([a, b, c]) });
    }
  }
  get size() { return this.tris.length; }
  nearest(p: THREE.Vector3): { point: THREE.Vector3; dist: number } | undefined {
    let best: THREE.Vector3 | undefined;
    let bd = Infinity;
    const q = new THREE.Vector3();
    for (const { t, box } of this.tris) {
      if (box.distanceToPoint(p) >= bd) continue;
      t.closestPointToPoint(p, q);
      const d = q.distanceTo(p);
      if (d < bd) {
        bd = d;
        best = q.clone();
      }
    }
    return best && { point: best, dist: bd };
  }
}

function meshesOf(root: THREE.Object3D, name: string): THREE.Mesh[] {
  const obj = root.getObjectByName(name);
  const out: THREE.Mesh[] = [];
  obj?.traverse((o) => { if (o instanceof THREE.Mesh) out.push(o); });
  return out;
}

/** Triangles of the end region of an end's envelope: all vertices within `start` of the extreme. */
function endRegion(set: TriangleSet, type: VehicleType, sil: DetailSilhouette, end: 'front' | 'rear', start: number) {
  const xEnd = endXOf(type, end);
  const inside = (v: THREE.Vector3) => (end === 'front' ? v.x >= xEnd - start - 1e-6 : v.x <= xEnd + start + 1e-6);
  set.add(envelopeShell(type, sil, end), (a, b, c) => inside(a) && inside(b) && inside(c));
}

/**
 * The stage's built mesh triangles, in the vehicle frame. The silhouette is the envelope (the end shells without the
 * recess under frozen parts), as the photos show it.
 */
function stageTriangles(stage: CheckedStage, type: VehicleType, root: THREE.Object3D): TriangleSet {
  const set = new TriangleSet();
  if (stage === 'silhouette') {
    const sil = type.detail?.silhouette;
    if (sil) {
      endRegion(set, type, sil, 'front', sil.front.start);
      if (sil.rear) endRegion(set, type, sil, 'rear', sil.rear.start);
    }
  } else {
    for (const id of stage === 'bumper' ? ['bumper'] : ['frontPanel', 'hood']) for (const m of meshesOf(root, `part_${id}`)) set.add(m);
  }
  return set;
}

/**
 * Distance from each solved traced point of a stage to the built stage mesh (silhouette: the end regions of the
 * envelope, the end shells built without parts; bumper and front panel: their parts, the hood included), and per observing photo the pixel distance between
 * the click and the projection of the nearest mesh point. Points are re-solved the way the solver does; unresolved
 * points are skipped. `root` is the built rig, with `type` carrying the stage's frozen value.
 */
export function checkStage(stage: StageId, d: TypeDraft, type: VehicleType, root: THREE.Object3D): { rows: CheckRow[]; maxM: number; rmsM: number } {
  const empty = { rows: [], maxM: 0, rmsM: 0 };
  const st = d.detail?.stages[stage];
  if (!st || (stage !== 'silhouette' && stage !== 'bumper' && stage !== 'frontPanel')) return empty;
  root.updateMatrixWorld(true);
  const tris = stageTriangles(stage, type, root);
  if (tris.size === 0) return empty;

  const cams = photoCameras(d, type);
  const weights = new Map((d.detail?.photos ?? []).map((p) => [p.image.key, PHOTO_WEIGHT[p.source]]));
  const sil = type.detail?.silhouette ?? d.detail?.stages.silhouette?.frozen?.silhouette;
  let envelope: THREE.Mesh | undefined;
  const params = stageParams(stage, d, type, cams);
  const constraintOf = (c: TracedCurve): Constraint | undefined => {
    const k = constraintFor(c.id, params, type);
    return k ?? (c.id.startsWith('curve@') ? c.constraint : undefined);
  };

  const rows: CheckRow[] = [];
  for (const id of Object.keys(st.curves).sort()) {
    const curve = st.curves[id];
    const con = constraintOf(curve);
    if (!con) continue;
    let surface: THREE.Object3D | undefined;
    if (con.kind === 'surface') {
      if (!sil) continue;
      surface = envelope ??= envelopeShell(type, sil);
    }
    curve.points.forEach((pt, k) => {
      const obs: Observation[] = pt.obs.flatMap((o) => {
        const cam = cams.get(o.photo);
        return cam?.ok ? [{ camera: cam.camera, px: o.px, weight: weights.get(o.photo) ?? 0 }] : [];
      });
      const r = solvePoint(obs, con, surface);
      if (!r.ok) return;
      const hit = tris.nearest(new THREE.Vector3(...r.p));
      if (!hit) return;
      const near: Vec3 = [hit.point.x, hit.point.y, hit.point.z];
      const errPx = pt.obs.flatMap((o) => {
        const cam = cams.get(o.photo);
        if (!cam?.ok) return [];
        const q = cam.camera.project(near);
        return [{ photo: o.photo, px: Math.hypot(q[0] - o.px[0], q[1] - o.px[1]) }];
      });
      rows.push({ curveId: id, pointIndex: k, distM: hit.dist, errPx });
    });
  }
  const maxM = rows.reduce((m, r) => Math.max(m, r.distM), 0);
  const rmsM = rows.length ? Math.sqrt(rows.reduce((s, r) => s + r.distM * r.distM, 0) / rows.length) : 0;
  return { rows, maxM, rmsM };
}
