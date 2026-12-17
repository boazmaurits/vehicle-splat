import type * as THREE from 'three';
import { halfWidthAt } from '@vs/rig-builder';
import {
  DETAIL_TOL,
  endRegionStart,
  validateType,
  type DetailPartDef,
  type DetailSilhouette,
  type EndSilhouette,
  type PatchPartDef,
  type SweepPartDef,
  type Vec2,
  type Vec3,
  type VehicleType,
} from '@vs/vehicle-type';
import { endCamera, sideCamera, solvePinhole, type ImageCamera, type SolveResult } from './camera';
import type { StageId, StageState, TracedCurve } from './detailDraft';
import type { ImageRef, TypeDraft } from './draft';
import { endX, envelopeD, envelopeShell } from './envelope';
import { repinSilhouette } from './repin';
import { CENTRE_PLANE, PHOTO_WEIGHT, skeletonPoints, solvePoint, type Constraint, type Observation } from './trace';

type SolvedStage = 'silhouette' | 'bumper' | 'frontPanel';
export interface StageCurveDef {
  id: string;
  label: string;
  /** Nominal: plane offsets depend on the type and the stage params (see `constraintFor`). */
  constraint: Constraint;
  required: boolean;
  closed?: boolean;
  /** Traced as `${id}@${k}`, any number of times; k keys its params (planY_k, sectionD_k, sharp_k, order_k). */
  repeat?: boolean;
}

const PLANE_Y: Constraint = { kind: 'plane', normal: [0, 1, 0], offset: 0 };
const PLANE_X: Constraint = { kind: 'plane', normal: [1, 0, 0], offset: 0 };

/**
 * Curve ids each stage expects (the UI lists them; missing required ones block freezing). With the silhouette param
 * `rearSameAsFront` false, the silhouette curves are traced again for the rear with a `rear:` prefix (params too:
 * `rear:start`, `rear:planY_k`, `rear:sectionD_k`).
 */
export const STAGE_CURVES: Record<SolvedStage, StageCurveDef[]> = {
  silhouette: [
    { id: 'sideTop', label: 'Side profile, top', constraint: CENTRE_PLANE, required: true },
    { id: 'sideBottom', label: 'Side profile, bottom', constraint: CENTRE_PLANE, required: true },
    { id: 'plan', label: 'Plan outline at height planY', constraint: PLANE_Y, required: true, repeat: true },
    { id: 'endOutline', label: 'End outline (right half, bottom centre → roof centre)', constraint: PLANE_X, required: true },
    { id: 'section', label: 'Cross-section at depth sectionD (right half, bottom centre → roof centre)', constraint: PLANE_X, required: false, repeat: true },
  ],
  bumper: [
    { id: 'profile', label: 'Bumper cross profile', constraint: CENTRE_PLANE, required: true, closed: true },
    { id: 'path', label: 'Bumper plan path at height pathY', constraint: PLANE_Y, required: true },
  ],
  frontPanel: [
    { id: 'curve', label: 'Panel edge or fold, bottom to top', constraint: { kind: 'surface' }, required: true, repeat: true },
    // optional, both or neither: the hood is a sweep of its profile along its plan path
    { id: 'hoodProfile', label: 'Hood cross profile', constraint: CENTRE_PLANE, required: false, closed: true },
    { id: 'hoodPath', label: 'Hood plan path at height hoodY', constraint: PLANE_Y, required: false },
  ],
};

export type StageSolve<T> =
  | { ok: true; value: T; unresolved: string[]; warnings: string[] }
  | { ok: false; errors: string[] };

/** Default front panel thickness (m). */
export const PANEL_THICKNESS = 0.004;
/** A side or plan curve that stops further than this (m) short of start is extended; a nearer last point is moved. */
const EXTEND_M = 0.01;
const MIN_PANEL_CURVES = 3;
const cm = (m: number) => `${(m * 100).toFixed(1)} cm`;
const mm = (m: number) => `${(m * 1000).toFixed(1)} mm`;

/** Split `rear:plan@2` into its prefix, name and key. */
function parseId(id: string): { prefix: string; name: string; key?: string } {
  const prefix = id.startsWith('rear:') ? 'rear:' : '';
  const [name, key] = id.slice(prefix.length).split('@');
  return { prefix, name, key };
}
const num = (v: number | boolean | undefined) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

/**
 * The constraint a curve is solved under, from its id, its stage's params and the type; undefined when a param it
 * needs is missing, or for `curve@k`, whose traced constraint is used (`surface`, or `free` for a fold seen twice).
 */
export function constraintFor(id: string, params: StageState['params'], type: VehicleType): Constraint | undefined {
  const { prefix, name, key } = parseId(id);
  const end = prefix ? 'rear' : 'front';
  const sign = end === 'front' ? -1 : 1; // x = xEnd + sign·d
  const plane = (normal: Vec3, offset: number | undefined): Constraint | undefined =>
    offset === undefined ? undefined : { kind: 'plane', normal, offset };
  switch (name) {
    case 'sideTop': case 'sideBottom': case 'profile': case 'hoodProfile':
      return CENTRE_PLANE;
    case 'plan':
      return plane([0, 1, 0], num(params[`${prefix}planY_${key}`]));
    case 'path':
      return plane([0, 1, 0], num(params.pathY));
    case 'hoodPath':
      return plane([0, 1, 0], num(params.hoodY));
    case 'endOutline':
      return plane([1, 0, 0], endX(type, end));
    case 'section': {
      const dd = num(params[`${prefix}sectionD_${key}`]);
      return plane([1, 0, 0], dd === undefined ? undefined : endX(type, end) + sign * dd);
    }
    default:
      return undefined;
  }
}

/** A path height this far (m) from its profile's front-point height is reported. */
const PATH_HEIGHT_TOL = 0.005;
/** The plan path of a sweep stage lies at this height param, which defaults to its profile's front-point height. */
const PATH_HEIGHT: Partial<Record<StageId, { param: string; profile: string }>> = {
  bumper: { param: 'pathY', profile: 'profile' },
  frontPanel: { param: 'hoodY', profile: 'hoodProfile' },
};

/**
 * The params a stage is solved, checked and shown under: its own, plus a default for an unset path height (`pathY`,
 * `hoodY`): the height of the profile's most forward resolved point, where the sweep's front edge runs along the path.
 * The solver, the check and the overlays all use this, so they agree.
 */
export function stageParams(stage: StageId, d: TypeDraft, type: VehicleType, cams: Map<string, SolveResult> = photoCameras(d, type)): StageState['params'] {
  const st = d.detail?.stages[stage];
  if (!st) return {};
  const ph = PATH_HEIGHT[stage];
  const prof = ph && st.curves[ph.profile];
  if (!ph || !prof || num(st.params[ph.param]) !== undefined) return st.params;
  const weights = new Map((d.detail?.photos ?? []).map((p) => [p.image.key, PHOTO_WEIGHT[p.source]]));
  let front: Vec3 | undefined;
  for (const pt of prof.points) {
    const obs: Observation[] = pt.obs.flatMap((o) => {
      const cam = cams.get(o.photo);
      return cam?.ok ? [{ camera: cam.camera, px: o.px, weight: weights.get(o.photo) ?? 0 }] : [];
    });
    const r = solvePoint(obs, CENTRE_PLANE);
    if (r.ok && (!front || r.p[0] > front[0])) front = r.p; // front parts: the most forward point has the largest x
  }
  return front ? { ...st.params, [ph.param]: front[1] } : st.params;
}

/** Cameras by image key: 'pairs' photos solved from skeleton points, 'plan2' photos from the plan 2 calibrations. */
export function photoCameras(d: TypeDraft, type: VehicleType): Map<string, SolveResult> {
  const out = new Map<string, SolveResult>();
  // Nose corners count once a silhouette is frozen into the type.
  const known = new Map(skeletonPoints(type, !!type.detail?.silhouette).map((s) => [s.id, s.p]));
  for (const ph of d.detail?.photos ?? []) {
    if (ph.calib.kind === 'pairs') {
      const pairs = ph.calib.pairs.flatMap((q) => {
        const p = known.get(q.pointId);
        return p ? [{ pointId: q.pointId, p, px: q.px }] : [];
      });
      out.set(ph.image.key, solvePinhole(pairs, ph.image));
    } else {
      const cam = plan2Camera(d, type, ph.image, ph.calib.view);
      out.set(ph.image.key, cam ? { ok: true, camera: cam, rms: 0, perPoint: [] } : { ok: false, error: 'too-few-points' });
    }
  }
  return out;
}

function plan2Camera(d: TypeDraft, type: VehicleType, image: ImageRef, view: 'side' | 'front' | 'rear'): ImageCamera | undefined {
  if (view === 'side') return d.sideCalib && sideCamera(d.sideCalib, type.specs.length, image, d.side.shownSide);
  const calib = view === 'front' ? d.frontCalib : d.rearCalib;
  return calib && endCamera(calib, type.specs.width, image, view);
}

// ---------- shared solving ----------

interface Ctx {
  type: VehicleType;
  stage: StageState;
  cams: Map<string, SolveResult>;
  weights: Map<string, number>;
  unresolved: string[];
  warnings: string[];
  errors: string[];
}

function context(d: TypeDraft, type: VehicleType, stage: StageState): Ctx {
  const photos = d.detail?.photos ?? [];
  return {
    type,
    stage,
    cams: photoCameras(d, type),
    weights: new Map(photos.map((p) => [p.image.key, PHOTO_WEIGHT[p.source]])),
    unresolved: [],
    warnings: [],
    errors: [],
  };
}

const present = (st: StageState, id: string) => (st.curves[id]?.points.length ?? 0) > 0;
/** Keys k of the traced `${prefix}${name}@k` curves, in id order. */
const repeats = (st: StageState, prefix: string, name: string) =>
  Object.keys(st.curves).filter((id) => id.startsWith(`${prefix}${name}@`) && present(st, id)).sort()
    .map((id) => id.slice(`${prefix}${name}@`.length));

/**
 * The vehicle-frame points of a curve that resolve, with their traced index. Observations on photos without an ok
 * camera are skipped; a point that resolves from none of them goes to `unresolved` as `${curveId}#${index}`.
 */
function solveCurve(ctx: Ctx, curve: TracedCurve, c: Constraint, surface?: THREE.Object3D): { p: Vec3; k: number }[] {
  const out: { p: Vec3; k: number }[] = [];
  curve.points.forEach((pt, k) => {
    const obs: Observation[] = pt.obs.flatMap((o) => {
      const cam = ctx.cams.get(o.photo);
      return cam?.ok ? [{ camera: cam.camera, px: o.px, weight: ctx.weights.get(o.photo) ?? 0 }] : [];
    });
    const r = solvePoint(obs, c, surface);
    if (r.ok) out.push({ p: r.p, k });
    else ctx.unresolved.push(`${curve.id}#${k}`);
  });
  if (out.length < 2) ctx.errors.push(`Curve '${curve.id}' has ${out.length} resolved point(s); it needs at least 2.`);
  return out;
}

/** Solve a curve under its param constraint; error when a param is missing. */
function solveParamCurve(ctx: Ctx, id: string, surface?: THREE.Object3D): { p: Vec3; k: number }[] {
  const c = constraintFor(id, ctx.stage.params, ctx.type);
  if (!c) {
    ctx.errors.push(`Curve '${id}' needs its plane: set its height or depth param.`);
    return [];
  }
  return solveCurve(ctx, ctx.stage.curves[id], c, surface);
}

/** Every pin that moves a point further than DETAIL_TOL is reported (R2). */
function pinned(ctx: Ctx, what: string, from: readonly number[], to: readonly number[], why: string) {
  const m = Math.hypot(...from.map((v, i) => v - to[i]));
  if (m > DETAIL_TOL) ctx.warnings.push(`${what} was moved ${mm(m)} ${why}.`);
}

type Axis = 'd' | 'y' | 'z';
/**
 * Clamps every point of a curve, given as end-local coordinates along `axes`, into the box `validateType` enforces:
 * 0 ≤ d ≤ end section length, 0 ≤ y ≤ height, 0 ≤ z ≤ width / 2. Moves beyond DETAIL_TOL are reported (R2).
 */
function inBox<P extends number[]>(ctx: Ctx, id: string, end: 'front' | 'rear', axes: Axis[], pts: P[]): P[] {
  const { specs, sections } = ctx.type;
  const hi: Record<Axis, number> = {
    d: sections[end === 'front' ? 0 : sections.length - 1].length,
    y: specs.height,
    z: specs.width / 2,
  };
  return pts.map((p, k) => {
    const q = p.map((v, i) => Math.min(hi[axes[i]], Math.max(0, v))) as P;
    pinned(ctx, `Point ${k} of '${id}'`, p, q, 'into the vehicle size');
    return q;
  });
}

/** Points further apart than DETAIL_TOL from the one before (and, closed, the last from the first). */
function distinctCount(pts: readonly (readonly number[])[], closed = false): number {
  const far = (a: readonly number[], b: readonly number[]) => Math.hypot(...a.map((v, i) => v - b[i])) > DETAIL_TOL;
  const kept: (readonly number[])[] = [];
  for (const p of pts) if (!kept.length || far(p, kept[kept.length - 1])) kept.push(p);
  if (closed && kept.length > 1 && !far(kept[0], kept[kept.length - 1])) kept.pop();
  return kept.length;
}

/**
 * Validate a solved stage value as derive would attach it: `type.detail` from this value and the last frozen value of
 * every other stage (R11). Each issue becomes an error, so a value that would not validate is never `ok`.
 */
function checkCandidate(ctx: Ctx, d: TypeDraft, stage: SolvedStage, value: { silhouette?: DetailSilhouette; parts?: DetailPartDef[] }, what: string) {
  const others = Object.entries(d.detail?.stages ?? {}).filter(([id]) => id !== stage).map(([, st]) => st?.frozen);
  const frozenSil = others.find((f) => f?.silhouette)?.silhouette;
  const silhouette = value.silhouette ?? (frozenSil && repinSilhouette(frozenSil, ctx.type.crossSection));
  const parts = [...others.flatMap((f) => f?.parts ?? []), ...(value.parts ?? [])];
  const r = validateType({ ...ctx.type, detail: { ...(silhouette ? { silhouette } : {}), parts } });
  if (!r.ok) for (const i of r.issues) ctx.errors.push(`The solved ${what} does not validate: ${i.path}: ${i.message}.`);
}

/**
 * A (d, v) curve over d = 0..start: sorted by d, cut at start, its first point pinned to d = 0 and its value at start
 * pinned to `endV` (the cross-section). A curve that stops short of start is extended to (start, endV).
 */
function spanCurve(ctx: Ctx, id: string, raw: Vec2[], start: number, endV: number): Vec2[] {
  if (raw.length < 2) return []; // already reported
  const sorted = raw.slice().sort((a, b) => a[0] - b[0]);
  const first = sorted[0]; // before the clamp, so a point traced past the extreme is reported
  let pts = sorted.map(([dd, v]): Vec2 => [Math.max(0, dd), v]);
  const cut = pts.findIndex((p) => p[0] >= start);
  if (cut === 0) {
    ctx.errors.push(`Curve '${id}' lies beyond the end region start (d = ${start}).`);
    return pts;
  }
  if (cut > 0) {
    const [a, b] = [pts[cut - 1], pts[cut]];
    const v = b[0] - a[0] > 0 ? a[1] + ((b[1] - a[1]) * (start - a[0])) / (b[0] - a[0]) : b[1];
    pts = [...pts.slice(0, cut), [start, v]];
  }
  pts[0] = [0, first[1]];
  pinned(ctx, `The first point of '${id}'`, first, pts[0], 'to the vehicle end (d = 0)');
  const last = pts[pts.length - 1];
  if (start - last[0] > EXTEND_M) {
    pts.push([start, endV]);
    ctx.warnings.push(`'${id}' stops ${cm(start - last[0])} short of the end region start; it was extended to meet the cross-section.`);
  } else {
    pts[pts.length - 1] = [start, endV];
    pinned(ctx, `The last point of '${id}'`, last, pts[pts.length - 1], 'to meet the cross-section');
  }
  return pts;
}

/** A point this close (m) to the centre plane is on it: its sign is not a crossing. */
const CENTRE_TOL = 0.01;

/**
 * The half of a traced (z, y) outline that is a half outline: when the points cross the centre plane (some clearly
 * right of it, some clearly left), the longest run with z ≥ −CENTRE_TOL is kept, with a warning; otherwise all points
 * (a left-half tracing is mirrored by the caller). Folding a full outline with |z| would double it back on itself.
 */
function rightHalf(ctx: Ctx, id: string, pts: { p: Vec3; k: number }[]): { p: Vec3; k: number }[] {
  if (!pts.some(({ p }) => p[2] > CENTRE_TOL) || !pts.some(({ p }) => p[2] < -CENTRE_TOL)) return pts;
  let best: { p: Vec3; k: number }[] = [], run: { p: Vec3; k: number }[] = [];
  for (const q of pts) {
    run = q.p[2] >= -CENTRE_TOL ? [...run, q] : [];
    if (run.length > best.length) best = run;
  }
  ctx.warnings.push(`'${id}' crosses the centre plane; only its right half (${best.length} of ${pts.length} points) is kept. Trace the right half only, from the bottom centre to the roof centre.`);
  return best;
}

/** A (z, y) half outline in traced order, bottom first, both ends pinned to the centre plane. */
function centredOutline(ctx: Ctx, id: string, raw: Vec2[]): Vec2[] {
  const pts = raw.map(([z, y]): Vec2 => [Math.abs(z), y]);
  if (pts.length && pts[0][1] > pts[pts.length - 1][1]) pts.reverse();
  for (const k of pts.length ? [0, pts.length - 1] : []) {
    const was = pts[k];
    pts[k] = [0, was[1]];
    pinned(ctx, `An end point of '${id}'`, was, pts[k], 'to the centre plane');
  }
  return pts;
}

// ---------- silhouette ----------

function solveEnd(ctx: Ctx, end: 'front' | 'rear'): EndSilhouette | undefined {
  const { type, stage: st } = ctx;
  const prefix = end === 'rear' ? 'rear:' : '';
  const n0 = ctx.errors.length;
  for (const id of ['sideTop', 'sideBottom', 'endOutline']) {
    if (!present(st, prefix + id)) ctx.errors.push(`Trace the curve '${prefix}${id}'.`);
  }
  const planKeys = repeats(st, prefix, 'plan');
  if (planKeys.length === 0) ctx.errors.push(`Trace at least one plan curve ('${prefix}plan@0').`);
  if (ctx.errors.length > n0) return undefined;

  const i = end === 'front' ? 0 : type.sections.length - 1;
  const start = num(st.params[`${prefix}start`]) ?? endRegionStart(type, i, end);
  if (start === undefined || !(start > 0)) {
    ctx.errors.push(`Set the ${end} end region start ('${prefix}start').`);
    return undefined;
  }
  const xEnd = endX(type, end);
  const toD = (x: number) => (end === 'front' ? xEnd - x : x - xEnd);
  const ys = type.crossSection.map((p) => p[1]);

  const side = (id: string, endV: number) =>
    spanCurve(ctx, prefix + id, inBox(ctx, prefix + id, end, ['d', 'y'], solveParamCurve(ctx, prefix + id).map(({ p }): Vec2 => [toD(p[0]), p[1]])), start, endV);
  const sideTop = side('sideTop', Math.max(...ys));
  const sideBottom = side('sideBottom', Math.min(...ys));

  const plan = planKeys.map((k) => {
    const id = `${prefix}plan@${k}`;
    const y = num(st.params[`${prefix}planY_${k}`]) ?? NaN;
    const hw = halfWidthAt(type.crossSection, y);
    if (hw === undefined) {
      ctx.errors.push(`Curve '${id}': its height ${prefix}planY_${k} = ${y} is not on the cross-section.`);
      return { y, half: [] };
    }
    const half = inBox(ctx, id, end, ['d', 'z'], solveParamCurve(ctx, id).map(({ p }): Vec2 => [toD(p[0]), Math.abs(p[2])]));
    return { y, half: spanCurve(ctx, id, half, start, hw) };
  }).sort((a, b) => a.y - b.y);

  const outline = (id: string) =>
    centredOutline(ctx, id, inBox(ctx, id, end, ['z', 'y'], rightHalf(ctx, id, solveParamCurve(ctx, id)).map(({ p }): Vec2 => [Math.abs(p[2]), p[1]])));
  const endOutline = outline(`${prefix}endOutline`);
  const sections = repeats(st, prefix, 'section').map((k) => {
    const id = `${prefix}section@${k}`;
    const dd = num(st.params[`${prefix}sectionD_${k}`]) ?? NaN;
    if (!(dd > 0 && dd < start)) ctx.errors.push(`Curve '${id}': its depth ${prefix}sectionD_${k} must lie between 0 and start ${start}.`);
    return { d: dd, outline: outline(id) };
  }).sort((a, b) => a.d - b.d);

  return ctx.errors.length > n0 ? undefined : { start, sideTop, sideBottom, plan, endOutline, sections };
}

export function solveSilhouette(d: TypeDraft, type: VehicleType): StageSolve<DetailSilhouette> {
  const st = d.detail?.stages.silhouette;
  if (!st) return { ok: false, errors: ['Trace the silhouette curves first.'] };
  const ctx = context(d, type, st);
  const front = solveEnd(ctx, 'front');
  const rear = st.params.rearSameAsFront === false ? solveEnd(ctx, 'rear') : undefined;
  if (ctx.errors.length || !front) return { ok: false, errors: ctx.errors };
  const value: DetailSilhouette = rear ? { front, rear } : { front };
  checkCandidate(ctx, d, 'silhouette', { silhouette: value }, 'silhouette');
  if (ctx.errors.length) return { ok: false, errors: ctx.errors };
  return { ok: true, value, unresolved: ctx.unresolved, warnings: ctx.warnings };
}

// ---------- parts ----------

/** The stage, the frozen silhouette and its envelope; or the errors that block a part stage. */
function partContext(d: TypeDraft, type: VehicleType, stage: 'bumper' | 'frontPanel'): { ctx: Ctx; shell: THREE.Mesh; sil: DetailSilhouette } | { errors: string[] } {
  // the frozen silhouette on the current skeleton, as derive puts it into the type
  const frozen = d.detail?.stages.silhouette?.frozen?.silhouette;
  const sil = frozen && repinSilhouette(frozen, type.crossSection);
  const st = d.detail?.stages[stage];
  const errors: string[] = [];
  if (!sil) errors.push('Freeze the silhouette first: parts snap to it.');
  if (!st) errors.push(`Trace the ${stage} curves first.`);
  if (!sil || !st) return { errors };
  const ctx = context(d, type, st);
  ctx.stage = { ...st, params: stageParams(stage, d, type, ctx.cams) };
  return { ctx, shell: envelopeShell(type, sil), sil };
}

/**
 * Rear copies follow the stage param `rearSameAsFront`; without it, the frozen silhouette's (a copy only when its rear
 * mirrors the front). A copy forced onto a rear with its own silhouette is reported: it was shaped for the front.
 */
function rearCopy(ctx: Ctx, sil: DetailSilhouette, what: string): boolean {
  const p = ctx.stage.params.rearSameAsFront;
  const copy = typeof p === 'boolean' ? p : !sil.rear;
  if (copy && sil.rear) ctx.warnings.push(`The ${what} is copied onto the rear, whose silhouette differs from the front; the copy may not fit it.`);
  return copy;
}

/** Radius of the circle through three (d, z) points; Infinity when they are collinear. */
function circumradius(a: Vec2, b: Vec2, c: Vec2): number {
  const ab = Math.hypot(b[0] - a[0], b[1] - a[1]), bc = Math.hypot(c[0] - b[0], c[1] - b[1]), ca = Math.hypot(a[0] - c[0], a[1] - c[1]);
  const area2 = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
  return area2 > 1e-12 ? (ab * bc * ca) / (2 * area2) : Infinity;
}

/**
 * A sweep part from a closed centre-plane profile and a plan path, both in the stage's curves. The path runs from z = 0
 * outward in trace order (reversed only when traced strictly inward, so a path that runs back along the side keeps its
 * order). `snap` replaces a path point's d (the bumper); the profile is then shifted so its most forward point sits on
 * the path's first point, as the sweep builds it. Undefined, with errors in ctx, when it cannot be built.
 */
function solveSweep(
  ctx: Ctx,
  ids: { profile: string; path: string; height: string },
  snap?: (dd: number, z: number, k: number, yFront: number) => number,
): { profile: { pts: Vec2[]; sharp: number[] }; path: Vec2[] } | undefined {
  const st = ctx.stage;
  const xEnd = endX(ctx.type, 'front');
  const prof = solveParamCurve(ctx, ids.profile);
  const rawPath = solveParamCurve(ctx, ids.path).map(({ p }): Vec2 => [xEnd - p[0], Math.abs(p[2])]);
  if (ctx.errors.length) return undefined;

  // profile in (d, y); sharp indices follow the points that resolved
  let pts = inBox(ctx, ids.profile, 'front', ['d', 'y'], prof.map(({ p }): Vec2 => [xEnd - p[0], p[1]]));
  const sharp = st.curves[ids.profile].sharp.map((k) => prof.findIndex((q) => q.k === k)).filter((j) => j >= 0);
  const nProf = distinctCount(pts, true);
  if (nProf < 3) ctx.errors.push(`Curve '${ids.profile}' needs at least 3 distinct resolved points (has ${nProf}).`);
  if (rawPath.every((p, k) => k === 0 || p[1] < rawPath[k - 1][1])) rawPath.reverse();
  const nPath = distinctCount(rawPath);
  if (nPath < 2) ctx.errors.push(`Curve '${ids.path}' needs at least 2 distinct resolved points (has ${nPath}).`);
  if (ctx.errors.length) return undefined;
  const z0 = rawPath[0];
  rawPath[0] = [z0[0], 0];
  pinned(ctx, `The first point of '${ids.path}'`, z0, rawPath[0], 'to the centre plane');

  let minK = 0;
  pts.forEach((p, k) => (p[0] < pts[minK][0] ? (minK = k) : 0));
  const yFront = pts[minK][1];
  const pathY = num(st.params[ids.height]);
  if (pathY !== undefined && Math.abs(pathY - yFront) > PATH_HEIGHT_TOL) {
    ctx.warnings.push(`The path height ${ids.height} (${pathY.toFixed(3)} m) is ${mm(Math.abs(pathY - yFront))} from the height of '${ids.profile}' at its front point (${yFront.toFixed(3)} m); the part's front edge does not run along its path. Clear ${ids.height} to use the profile's height.`);
  }
  const path = inBox(ctx, ids.path, 'front', ['d', 'z'], snap ? rawPath.map(([dd, z], k): Vec2 => [snap(dd, z, k, yFront), z]) : rawPath);
  const shift = path[0][0] - pts[minK][0];
  pts = inBox(ctx, ids.profile, 'front', ['d', 'y'], pts.map(([dd, y]): Vec2 => [dd + shift, y]));

  // A profile deeper than the path's tightest bend folds the swept surface over itself.
  const depth = Math.max(...pts.map((p) => p[0])) - pts[minK][0];
  const full: Vec2[] = [...path.slice(1).reverse().map(([dd, z]): Vec2 => [dd, -z]), ...path];
  let minR = Infinity;
  for (let k = 1; k + 1 < full.length; k++) minR = Math.min(minR, circumradius(full[k - 1], full[k], full[k + 1]));
  if (depth > minR) {
    ctx.warnings.push(`'${ids.path}' bends tighter (radius ${cm(minR)}) than '${ids.profile}' is deep (${cm(depth)}); the part may fold over itself there.`);
  }
  return ctx.errors.length ? undefined : { profile: { pts, sharp }, path };
}

export function solveBumper(d: TypeDraft, type: VehicleType): StageSolve<SweepPartDef> {
  const pc = partContext(d, type, 'bumper');
  if ('errors' in pc) return { ok: false, errors: pc.errors };
  const { ctx, shell, sil } = pc;
  const st = ctx.stage;
  for (const id of ['profile', 'path']) if (!present(st, id)) ctx.errors.push(`Trace the curve '${id}'.`);
  if (ctx.errors.length) return { ok: false, errors: ctx.errors };

  // Snap: the profile's most forward point rides on the envelope at its own height.
  const sweep = solveSweep(ctx, { profile: 'profile', path: 'path', height: 'pathY' }, (dd, z, k, yFront) => {
    const e = envelopeD(shell, type, yFront, z);
    if (e !== undefined) return e;
    ctx.errors.push(`Path point ${k} (z = ${z.toFixed(3)} m) misses the frozen silhouette at the bumper's height (y = ${yFront.toFixed(3)} m), so it cannot be snapped; trace the path inside the silhouette.`);
    return dd;
  });
  if (!sweep) return { ok: false, errors: ctx.errors };
  const value: SweepPartDef = { id: 'bumper', kind: 'bumper', end: 'front', rearCopy: rearCopy(ctx, sil, 'bumper'), ...sweep };
  checkCandidate(ctx, d, 'bumper', { parts: [value] }, 'bumper');
  if (ctx.errors.length) return { ok: false, errors: ctx.errors };
  return { ok: true, value, unresolved: ctx.unresolved, warnings: ctx.warnings };
}

/**
 * Panel curves bottom to top: ranked by mean solved height, then a curve with an `order_k` param takes that rank
 * (0 = bottom); ties keep the height order.
 */
function byHeight<C extends { pts: Vec3[] }>(st: StageState, keys: string[], curves: C[]): C[] {
  const meanY = (c: C) => c.pts.reduce((a, p) => a + p[1], 0) / Math.max(1, c.pts.length);
  const ranked = curves.map((c, j) => ({ c, k: keys[j], y: meanY(c) })).sort((a, b) => a.y - b.y);
  const rank = ranked.map((x, r) => num(st.params[`order_${x.k}`]) ?? r);
  return ranked.map((x, r) => ({ x, r: rank[r] })).sort((a, b) => a.r - b.r || a.x.y - b.x.y).map(({ x }) => x.c);
}

/** The front panel and, when its curves are traced, the hood (a sweep over the panel, not snapped: it overhangs). */
export interface FrontPanelParts { panel: PatchPartDef; hood?: SweepPartDef }

export function solveFrontPanel(d: TypeDraft, type: VehicleType): StageSolve<FrontPanelParts> {
  const pc = partContext(d, type, 'frontPanel');
  if ('errors' in pc) return { ok: false, errors: pc.errors };
  const { ctx, shell, sil } = pc;
  const st = ctx.stage;
  const keys = repeats(st, '', 'curve');
  if (keys.length < MIN_PANEL_CURVES) {
    const want = Array.from({ length: MIN_PANEL_CURVES }, (_, k) => `'curve@${k}'`).join(', ');
    return { ok: false, errors: [`Trace at least ${MIN_PANEL_CURVES} panel curves (${want}); ${keys.length} traced.`] };
  }
  const hasHood = [present(st, 'hoodProfile'), present(st, 'hoodPath')];
  if (hasHood[0] !== hasHood[1]) return { ok: false, errors: ["Trace both hood curves ('hoodProfile' and 'hoodPath') or neither."] };

  const xEnd = endX(type, 'front');
  const solved = keys.map((k) => {
    const id = `curve@${k}`;
    const c = st.curves[id];
    const pts = inBox(ctx, id, 'front', ['d', 'y', 'z'], solveCurve(ctx, c, c.constraint, shell).map(({ p }): Vec3 => [xEnd - p[0], p[1], Math.abs(p[2])]));
    if (pts.length >= 2 && distinctCount(pts) < 2) ctx.errors.push(`Curve '${id}' needs at least 2 distinct resolved points.`);
    if (pts.length && pts[0][2] > pts[pts.length - 1][2]) pts.reverse();
    if (pts.length) {
      const was = pts[0];
      pts[0] = [was[0], was[1], 0];
      pinned(ctx, `The first point of '${id}'`, [was[2], 0], [0, 0], 'to the centre plane');
    }
    return { pts, sharp: st.params[`sharp_${k}`] === true };
  });
  if (ctx.errors.length) return { ok: false, errors: ctx.errors };
  const curves = byHeight(st, keys, solved);
  const thickness = num(st.params.thickness) ?? PANEL_THICKNESS;
  const copy = rearCopy(ctx, sil, 'front panel');
  const panel: PatchPartDef = { id: 'frontPanel', kind: 'frontPanel', end: 'front', rearCopy: copy, curves, thickness };
  let hood: SweepPartDef | undefined;
  if (hasHood[0]) {
    const sweep = solveSweep(ctx, { profile: 'hoodProfile', path: 'hoodPath', height: 'hoodY' });
    if (!sweep) return { ok: false, errors: ctx.errors };
    hood = { id: 'hood', kind: 'hood', end: 'front', rearCopy: copy, ...sweep };
  }
  const value: FrontPanelParts = hood ? { panel, hood } : { panel };
  checkCandidate(ctx, d, 'frontPanel', { parts: hood ? [panel, hood] : [panel] }, 'front panel');
  if (ctx.errors.length) return { ok: false, errors: ctx.errors };
  return {
    ok: true,
    value,
    unresolved: ctx.unresolved,
    warnings: ctx.warnings,
  };
}
