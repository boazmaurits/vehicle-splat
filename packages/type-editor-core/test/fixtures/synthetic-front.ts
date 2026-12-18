import * as THREE from 'three';
import { arcParams, buildBody, silhouetteRing, silhouetteRingAt } from '@vs/rig-builder';
import {
  gvb15g,
  type DetailSilhouette,
  type EndSilhouette,
  type PatchPartDef,
  type SweepPartDef,
  type Vec2,
  type Vec3,
  type VehicleDetail,
} from '@vs/vehicle-type';
import { constraintFor } from '../../src/detailSolve';
import type { DetailPhoto, StageState, TracedCurve } from '../../src/detailDraft';
import type { ImageRef } from '../../src/draft';
import { skeletonPoints, type Constraint } from '../../src/trace';
import { lookAtCamera, type SynthCamera } from '../helpers/cameras';

/**
 * A ground-truth detailed 15G front (silhouette, bumper, panel) and three synthetic perspective photos of it.
 * The bumper path and the panel curves lie on the envelope shell built from the truth silhouette (found by raycasting
 * that shell), so the truth is what a correct solve must reproduce.
 */
export const T = gvb15g;
/** Vehicle x of the front extreme. */
const XF = T.specs.length / 2;
const START = T.sections[0].nose!.length;

/**
 * The builder maps the ring at depth d onto [sideBottom(d), sideTop(d)] and scales it to the plan half widths, so the
 * outline keys are pre-normalised with it: the built shell then passes through the traced outlines.
 */
const RAW_SIL: EndSilhouette = {
  start: START,
  sideTop: [[0, 3.2], [0.5, 3.42], [1.2, 3.55], [START, 3.6]],
  sideBottom: [[0, 0.32], [0.9, 0.27], [START, 0.25]],
  plan: [
    { y: 1.0, half: [[0, 0.7], [0.3, 0.95], [0.9, 1.13], [START, 1.2]] },
    { y: 2.6, half: [[0, 0.6], [0.4, 0.9], [1.1, 1.12], [START, 1.2]] },
  ],
  endOutline: T.crossSection.map(([z, y]): Vec2 => [z * 0.7, y]),
  sections: [{ d: 0.8, outline: T.crossSection.map(([z, y]): Vec2 => [z * 0.9, y]) }],
};
const RING_N = 48;
/**
 * The key outline at depth d (the end outline at 0, else the section), `silhouetteRing` of the raw silhouette iterated
 * to the builder's fixed point. One pass is not enough: the plan scale is applied per vertex, so on a segment that
 * spans a plan height the scaled outline's half-width there is off by up to ~1 mm, and the builder would scale it again.
 */
function normalised(d: number): Vec2[] {
  const key = (o: Vec2[]): EndSilhouette => (d === 0 ? { ...RAW_SIL, endOutline: o } : { ...RAW_SIL, sections: [{ d, outline: o }] });
  let o = silhouetteRing(T.crossSection, RAW_SIL, d, RING_N);
  for (let k = 0; k < 200; k++) {
    const next = silhouetteRingAt(T.crossSection, key(o), d, arcParams(o));
    const moved = Math.max(...next.map((p, j) => Math.hypot(p[0] - o[j][0], p[1] - o[j][1])));
    o = next;
    if (moved < 1e-12) break;
  }
  return o;
}
export const TRUTH_SIL: EndSilhouette = {
  ...RAW_SIL,
  endOutline: normalised(0),
  sections: [{ d: 0.8, outline: normalised(0.8) }],
};
export const PLAN_Y = TRUTH_SIL.plan.map((p) => p.y);

const img = (key: string): ImageRef => ({ key, width: 2720, height: 1530, name: `${key}.png` });
export const CAMS: Record<'q34' | 'side' | 'front', SynthCamera> = {
  q34: lookAtCamera([24, 2, 9], [8, 1.6, 0], 1800, img('q34')),
  side: lookAtCamera([12, 1.8, 20], [12, 1.8, 0], 2400, img('side')),
  front: lookAtCamera([30, 8, 0.5], [5, 1.5, 0], 2400, img('front')),
};
type CamKey = keyof typeof CAMS;

/** The three photos, each calibrated by the projections of the skeleton points (no nose corners). */
export function photos(): DetailPhoto[] {
  const sk = skeletonPoints(T, false);
  return (Object.keys(CAMS) as CamKey[]).map((k) => ({
    image: CAMS[k].image,
    source: 'real',
    calib: { kind: 'pairs', pairs: sk.map((s) => ({ pointId: s.id, px: CAMS[k].project(s.p) })) },
  }));
}

/** The envelope shell (body 0, front end) built from a silhouette only. */
export function shellOf(sil: DetailSilhouette): THREE.Mesh {
  const body = buildBody({ ...T, detail: { silhouette: sil, parts: [] } }, 0);
  body.updateMatrixWorld(true);
  return body.getObjectByName('shell_0') as THREE.Mesh;
}
/** End-local d where a −x ray at (y, z) meets the shell. */
export function rayD(shell: THREE.Mesh, y: number, z: number): number {
  const ray = new THREE.Raycaster(new THREE.Vector3(XF + 1, y, Math.max(z, 1e-4)), new THREE.Vector3(-1, 0, 0));
  const hit = ray.intersectObject(shell, false)[0];
  if (!hit) throw new Error(`no envelope at y=${y} z=${z}`);
  return XF - hit.point.x;
}

const truthShell = shellOf({ front: TRUTH_SIL });
const zs = (to: number, step = 0.05) => Array.from({ length: Math.round(to / step) + 1 }, (_, k) => k * step);

export const PATH_Y = 0.55;
export const TRUTH_BUMPER: SweepPartDef = (() => {
  const path = zs(1.1).map((z): Vec2 => [rayD(truthShell, PATH_Y, z), z]);
  const d0 = path[0][0];
  return {
    id: 'bumper',
    kind: 'bumper',
    end: 'front',
    rearCopy: true,
    // min-d vertex first, at y = PATH_Y; sharp bottom/top back corners
    profile: { pts: [[d0, PATH_Y], [d0 + 0.04, 0.72], [d0 + 0.24, 0.74], [d0 + 0.24, 0.38], [d0 + 0.05, 0.38]], sharp: [2, 3] },
    path,
  };
})();

/** Panel curves (bottom edge, sharp fold, top edge) at these heights, on the envelope. */
export const PANEL_Y = [1.25, 1.7, 2.25];
export const FOLD = 1;
export const TRUTH_PANEL: PatchPartDef = {
  id: 'frontPanel',
  kind: 'frontPanel',
  end: 'front',
  rearCopy: true,
  curves: PANEL_Y.map((y, k) => ({ pts: zs(0.9).map((z): Vec3 => [rayD(truthShell, y, z), y, z]), sharp: k === FOLD })),
  thickness: 0.004,
};

/** The hood: a sweep overhanging the windscreen, its front line at y = HOOD_Y (not on the envelope). */
export const HOOD_Y = 3.0;
export const TRUTH_HOOD: SweepPartDef = {
  id: 'hood',
  kind: 'hood',
  end: 'front',
  rearCopy: true,
  profile: { pts: [[0.05, HOOD_Y], [0.1, 3.06], [0.35, 3.06], [0.35, 2.98], [0.12, 2.96]], sharp: [2, 3] },
  path: zs(0.8, 0.1).map((z): Vec2 => [0.05 + 0.3 * (z / 0.8) ** 2, z]),
};

export const TRUTH: VehicleDetail = { silhouette: { front: TRUTH_SIL }, parts: [TRUTH_BUMPER, TRUTH_PANEL, TRUTH_HOOD] };

/** End-local (d, y, z) -> vehicle frame (the rear extreme is at −XF for the 15G). */
const veh = ([d, y, z]: Vec3, end: 'front' | 'rear' = 'front'): Vec3 => [end === 'front' ? XF - d : -XF + d, y, z];

/** Points every `step` m along a polyline, its vertices included. */
function dense(pts: Vec3[], step = 0.05): Vec3[] {
  const out: Vec3[] = [pts[0]];
  for (let k = 1; k < pts.length; k++) {
    const a = pts[k - 1], b = pts[k];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const n = Math.max(1, Math.ceil(len / step));
    for (let s = 1; s <= n; s++) out.push([0, 1, 2].map((i) => a[i] + ((b[i] - a[i]) * s) / n) as Vec3);
  }
  return out;
}

function traced(id: string, constraint: Constraint, pts: Vec3[], cams: CamKey[], extra: Partial<TracedCurve> = {}, end: 'front' | 'rear' = 'front'): TracedCurve {
  return {
    id,
    constraint,
    points: pts.map((p) => ({ obs: cams.map((c) => ({ photo: CAMS[c].image.key, px: CAMS[c].project(veh(p, end)) })) })),
    sharp: [],
    closed: false,
    ...extra,
  };
}

export interface Clicks { curves: TracedCurve[]; params: StageState['params'] }

/**
 * Synthetic clicks for a stage: truth points projected into the photos that view their plane at a good angle.
 * `end: 'rear'` traces the truth silhouette at the rear end, with `rear:` ids and params.
 */
export function clicksFor(stage: 'silhouette' | 'bumper' | 'frontPanel', end: 'front' | 'rear' = 'front'): Clicks {
  const params: StageState['params'] = {};
  const c = (id: string) => {
    const k = constraintFor(id, params, T);
    if (!k) throw new Error(`no constraint for ${id}`);
    return k;
  };
  if (stage === 'silhouette') {
    const r = end === 'rear' ? 'rear:' : '';
    PLAN_Y.forEach((y, k) => (params[`${r}planY_${k}`] = y));
    params[`${r}sectionD_0`] = TRUTH_SIL.sections[0].d;
    const side = (pts: Vec2[]) => dense(pts.map(([d, y]): Vec3 => [d, y, 0]));
    const outline = (d: number, pts: Vec2[]) => dense(pts.map(([z, y]): Vec3 => [d, y, z]));
    const tr = (id: string, pts: Vec3[], cams: CamKey[]) => traced(r + id, c(r + id), pts, cams, {}, end);
    return {
      params,
      curves: [
        tr('sideTop', side(TRUTH_SIL.sideTop), ['side', 'q34']),
        tr('sideBottom', side(TRUTH_SIL.sideBottom), ['side', 'q34']),
        ...TRUTH_SIL.plan.map((pl, k) => tr(`plan@${k}`, dense(pl.half.map(([d, z]): Vec3 => [d, pl.y, z])), ['front', 'q34'])),
        tr('endOutline', outline(0, TRUTH_SIL.endOutline), ['front', 'q34']),
        tr('section@0', outline(TRUTH_SIL.sections[0].d, TRUTH_SIL.sections[0].outline), ['front', 'q34']),
      ],
    };
  }
  if (stage === 'bumper') {
    params.pathY = PATH_Y;
    const prof = TRUTH_BUMPER.profile;
    return {
      params,
      curves: [
        traced('profile', c('profile'), prof.pts.map(([d, y]): Vec3 => [d, y, 0]), ['side', 'q34'], { sharp: prof.sharp, closed: true }),
        traced('path', c('path'), TRUTH_BUMPER.path.map(([d, z]): Vec3 => [d, PATH_Y, z]), ['front', 'q34']),
      ],
    };
  }
  params[`sharp_${FOLD}`] = true;
  params.hoodY = HOOD_Y;
  const hood = TRUTH_HOOD.profile;
  return {
    params,
    curves: [
      ...TRUTH_PANEL.curves.map((cv, k) =>
        // the fold is traced in two photos and triangulated; the edges are traced on the frozen surface
        traced(`curve@${k}`, k === FOLD ? { kind: 'free' } : { kind: 'surface' }, cv.pts, ['front', 'q34'])),
      traced('hoodProfile', c('hoodProfile'), hood.pts.map(([d, y]): Vec3 => [d, y, 0]), ['side', 'q34'], { sharp: hood.sharp, closed: true }),
      traced('hoodPath', c('hoodPath'), TRUTH_HOOD.path.map(([d, z]): Vec3 => [d, HOOD_Y, z]), ['front', 'q34']),
    ],
  };
}
