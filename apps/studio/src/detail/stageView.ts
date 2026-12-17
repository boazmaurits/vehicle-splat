import type * as THREE from 'three';
import {
  ENABLED_STAGES, PHOTO_WEIGHT, STAGE_CURVES, constraintFor, envelopeShell, photoCameras, solveBumper, solveFrontPanel, stageParams,
  solvePoint, solveSilhouette,
  type Constraint, type Observation, type Px, type SolveResult, type StageCurveDef, type StageId, type StageState,
  type TracedCurve, type TypeDraft,
} from '@vs/type-editor-core';
import type { DetailPartDef, VehicleType } from '@vs/vehicle-type';
import type { Guide } from '../editor/ImageCanvas';
import { contourSection } from './segment';
import { STAGE_LABELS } from './StageList';
import type { SegmenterState } from './useSegmenter';

/** The stages the solvers handle (the enabled ones). */
export type SolvedStage = keyof typeof STAGE_CURVES;
export const isSolved = (s: StageId): s is SolvedStage => s in STAGE_CURVES;

export type FrozenValue = NonNullable<StageState['frozen']>;
export type StageResult =
  | { ok: true; frozen: FrozenValue; warnings: string[]; unresolved: string[] }
  | { ok: false; errors: string[] };

/** Ids of the parts a stage builds; the stage's value replaces these in the type. */
const STAGE_PARTS: Record<SolvedStage, string[]> = { silhouette: [], bumper: ['bumper'], frontPanel: ['frontPanel', 'hood'] };

/** Solve a stage from its traced curves into the value `freeze` stores. Pass the view (plan 2 photos included). */
export function solveStage(stage: StageId, d: TypeDraft, type: VehicleType): StageResult {
  if (!isSolved(stage)) return { ok: false, errors: ['This stage comes later.'] };
  if (stage === 'silhouette') {
    const r = solveSilhouette(d, type);
    return r.ok ? { ok: true, frozen: { silhouette: r.value }, warnings: r.warnings, unresolved: r.unresolved } : r;
  }
  if (stage === 'bumper') {
    const r = solveBumper(d, type);
    return r.ok ? { ok: true, frozen: { parts: [r.value] }, warnings: r.warnings, unresolved: r.unresolved } : r;
  }
  const r = solveFrontPanel(d, type);
  if (!r.ok) return r;
  const parts: DetailPartDef[] = r.value.hood ? [r.value.panel, r.value.hood] : [r.value.panel];
  return { ok: true, frozen: { parts }, warnings: r.warnings, unresolved: r.unresolved };
}

/** `type` with a stage's value in place of its last frozen value (parts replaced by id, never added twice). */
export function typeWithStage(type: VehicleType, stage: SolvedStage, value: FrozenValue): VehicleType {
  const replaced = new Set(STAGE_PARTS[stage]);
  const silhouette = value.silhouette ?? type.detail?.silhouette;
  const parts = [...(type.detail?.parts ?? []).filter((p) => !replaced.has(p.id)), ...(value.parts ?? [])];
  return { ...type, detail: { ...(silhouette ? { silhouette } : {}), parts } };
}

/**
 * The derived type plus the stage being traced, for Live3D, the overlay and the check only: derive never sees a stage
 * in progress. A frozen stage, or one that does not solve, gives `type` itself.
 */
export function stageType(stage: StageId, d: TypeDraft, type: VehicleType, solved?: StageResult): VehicleType {
  if (!isSolved(stage) || d.detail?.stages[stage]?.status === 'frozen') return type;
  const r = solved ?? solveStage(stage, d, type);
  return r.ok ? typeWithStage(type, stage, r.frozen) : type;
}

/** A curve slot of a stage: its definition and the prefix (`rear:` for the rear silhouette). */
export interface CurveSlot { def: StageCurveDef; prefix: string }

/** The curve slots a stage expects, from STAGE_CURVES; the silhouette's again with `rear:` when the rear differs. */
export function curveSlots(stage: SolvedStage, st: StageState | undefined): CurveSlot[] {
  const defs = STAGE_CURVES[stage];
  const front = defs.map((def) => ({ def, prefix: '' }));
  if (stage !== 'silhouette' || st?.params.rearSameAsFront !== false) return front;
  return [...front, ...defs.map((def) => ({ def, prefix: 'rear:' }))];
}

/** Ids of the traced instances of a slot: `${prefix}${id}` itself, or the `@k` copies of a repeat slot, in key order. */
export function slotIds(slot: CurveSlot, st: StageState | undefined): string[] {
  const base = `${slot.prefix}${slot.def.id}`;
  const ids = Object.keys(st?.curves ?? {});
  if (!slot.def.repeat) return ids.includes(base) ? [base] : [];
  return ids.filter((id) => id.startsWith(`${base}@`)).sort((a, b) => keyOrder(a) - keyOrder(b) || (a < b ? -1 : 1));
}
const keyOrder = (id: string) => {
  const k = Number(id.split('@')[1]);
  return Number.isFinite(k) ? k : Infinity;
};

/** The id for a new copy of a repeat slot: the next free numeric key. */
export function nextRepeatId(slot: CurveSlot, st: StageState | undefined): string {
  const keys = slotIds(slot, st).map(keyOrder).filter(Number.isFinite);
  return `${slot.prefix}${slot.def.id}@${keys.length ? Math.max(...keys) + 1 : 0}`;
}

const traced = (st: StageState | undefined, id: string) => (st?.curves[id]?.points.length ?? 0) > 0;

/**
 * Whether the stage can be frozen now: it is enabled and not frozen, every earlier enabled stage is frozen, every
 * required curve is traced, and the solve is ok. The reason names what is missing.
 */
export function freezeGate(stage: StageId, d: TypeDraft, type: VehicleType, solved?: StageResult): { enabled: boolean; reason?: string } {
  if (!isSolved(stage) || !ENABLED_STAGES.includes(stage)) return { enabled: false, reason: 'This stage comes later.' };
  const stages = d.detail?.stages ?? {};
  const st = stages[stage];
  if (st?.status === 'frozen') return { enabled: false, reason: 'This stage is frozen.' };
  const earlier = ENABLED_STAGES.slice(0, ENABLED_STAGES.indexOf(stage)).find((s) => stages[s]?.status !== 'frozen');
  if (earlier) return { enabled: false, reason: `Freeze the ${STAGE_LABELS[earlier]} first.` };
  for (const slot of curveSlots(stage, st)) {
    if (!slot.def.required) continue;
    if (!slotIds(slot, st).some((id) => traced(st, id))) {
      const id = `${slot.prefix}${slot.def.id}${slot.def.repeat ? '@0' : ''}`;
      return { enabled: false, reason: `Trace '${slot.def.label}' (${id}).` };
    }
  }
  const r = solved ?? solveStage(stage, d, type);
  return r.ok ? { enabled: true } : { enabled: false, reason: r.errors[0] };
}

/** A guide of one traced curve on one photo; `indices[v]` is the curve point of guide vertex v. */
export type CurveGuide = Guide & { curveId: string; indices: number[] };

/** The constraint a curve is solved under: its param plane, or for `curve@k` its traced constraint. */
export function curveConstraint(c: TracedCurve, params: StageState['params'], type: VehicleType): Constraint | undefined {
  return constraintFor(c.id, params, type) ?? (c.id.startsWith('curve@') ? c.constraint : undefined);
}

/**
 * The stage's traced points as seen on one photo, per curve: the points clicked on this photo as a solid polyline,
 * and the points clicked only on other photos, solved and projected with this photo's camera, as a dashed one.
 * Points that do not resolve (or a photo without a camera) give no dashed vertex. Pass the view: its photos carry
 * the cameras and weights. `cams` and `surface` (the frozen silhouette's envelope) may be passed to reuse them;
 * `reproject: false` gives the own clicks only (no solving).
 */
export function curveGuides(
  stage: StageId,
  d: TypeDraft,
  photoKey: string,
  type: VehicleType,
  opts: { cams?: Map<string, SolveResult>; surface?: THREE.Object3D; reproject?: boolean } = {},
): CurveGuide[] {
  const st = d.detail?.stages[stage];
  if (!st) return [];
  const cams = opts.cams ?? photoCameras(d, type);
  const here = cams.get(photoKey);
  const weights = new Map((d.detail?.photos ?? []).map((p) => [p.image.key, PHOTO_WEIGHT[p.source]]));
  let surface = opts.surface;
  const envelope = () => {
    const sil = d.detail?.stages.silhouette?.frozen?.silhouette;
    return (surface ??= sil ? envelopeShell(type, sil) : undefined);
  };

  const params = opts.reproject !== false ? stageParams(stage, d, type, cams) : st.params;
  const out: CurveGuide[] = [];
  for (const id of Object.keys(st.curves).sort()) {
    const c = st.curves[id];
    const own: { px: Px; k: number }[] = [];
    const other: { px: Px; k: number }[] = [];
    const con = here?.ok && opts.reproject !== false ? curveConstraint(c, params, type) : undefined;
    c.points.forEach((pt, k) => {
      const mine = pt.obs.find((o) => o.photo === photoKey);
      if (mine) {
        own.push({ px: mine.px, k });
        return;
      }
      if (!con || !here?.ok) return;
      const obs: Observation[] = pt.obs.flatMap((o) => {
        const cam = cams.get(o.photo);
        return cam?.ok ? [{ camera: cam.camera, px: o.px, weight: weights.get(o.photo) ?? 0 }] : [];
      });
      const r = solvePoint(obs, con, con.kind === 'surface' ? envelope() : undefined);
      if (r.ok) other.push({ px: here.camera.project(r.p), k });
    });
    const guide = (pts: { px: Px; k: number }[], dashed: boolean): CurveGuide => ({
      id: `${dashed ? 'other' : 'own'}:${id}`,
      kind: 'polyline',
      points: pts.map((p) => p.px),
      dashed,
      curveId: id,
      indices: pts.map((p) => p.k),
    });
    if (own.length) out.push(guide(own, false));
    if (other.length) out.push(guide(other, true));
  }
  return out;
}

/**
 * Maps a dragged guide vertex to its curve point, once per press: the first move of a press decides the point and
 * later moves reuse it. Without this, a dashed point that gains this photo's click moves to the solid guide and the
 * same (id, vertex) would name the next dashed point. Call `reset` when a new press starts.
 */
export function pressResolver() {
  let hit: { curveId: string; k: number } | undefined;
  return {
    reset() {
      hit = undefined;
    },
    resolve(guides: CurveGuide[], id: string, vertex: number): { curveId: string; k: number } | undefined {
      if (hit) return hit;
      const g = guides.find((x) => x.id === id);
      const k = g?.indices[vertex];
      if (g && k !== undefined) hit = { curveId: g.curveId, k };
      return hit;
    },
  };
}

// ---------- editing a traced curve (pure) ----------

/** A new, empty curve for a slot id, with its nominal constraint. */
export function newCurve(id: string, def: StageCurveDef): TracedCurve {
  return { id, constraint: def.constraint, points: [], sharp: [], closed: !!def.closed };
}

/** The curve with point k's click on `photo` set to px (added when the point has none there). */
export function setObs(c: TracedCurve, k: number, photo: string, px: Px): TracedCurve {
  return {
    ...c,
    points: c.points.map((p, i) => (i !== k ? p : { obs: [...p.obs.filter((o) => o.photo !== photo), { photo, px }] })),
  };
}

/** A panel curve as a 3D fold (`free`: each point clicked on two photos) or on the frozen envelope (`surface`). */
export function setFold(c: TracedCurve, on: boolean): TracedCurve {
  return { ...c, constraint: on ? { kind: 'free' } : { kind: 'surface' } };
}

/** Points of a `free` curve clicked on fewer than two photos: they cannot be triangulated yet. */
export function needsSecondPhoto(c: TracedCurve): number[] {
  if (c.constraint.kind !== 'free') return [];
  return c.points.flatMap((p, k) => (new Set(p.obs.map((o) => o.photo)).size < 2 ? [k] : []));
}

/**
 * A click on a photo while adding points: on a `free` curve it completes the first point that has no click on this
 * photo and is seen on fewer than two photos; otherwise it adds a new point at the end.
 */
export function placeClick(c: TracedCurve, photo: string, px: Px): TracedCurve {
  const k = needsSecondPhoto(c).find((i) => !c.points[i].obs.some((o) => o.photo === photo));
  return k === undefined ? addPoint(c, photo, px) : setObs(c, k, photo, px);
}

export const addPoint = (c: TracedCurve, photo: string, px: Px): TracedCurve => ({ ...c, points: [...c.points, { obs: [{ photo, px }] }] });

/** The curve without point k; sharp indices after it shift down. */
export function removePoint(c: TracedCurve, k: number): TracedCurve {
  return {
    ...c,
    points: c.points.filter((_, i) => i !== k),
    sharp: c.sharp.filter((i) => i !== k).map((i) => (i > k ? i - 1 : i)),
  };
}

export function toggleSharp(c: TracedCurve, k: number): TracedCurve {
  return { ...c, sharp: c.sharp.includes(k) ? c.sharp.filter((i) => i !== k) : [...c.sharp, k].sort((a, b) => a - b) };
}

/**
 * "Use" a suggested outline: the points between the curve's first and last point clicked on this photo are replaced
 * by the contour section between those two clicks (the shorter arc, or the longer with `longArc`). The two end points
 * keep their clicks; sharp flags inside the replaced span are dropped. Undefined while the curve has fewer than two
 * points on this photo.
 */
export function applySuggestion(c: TracedCurve, photo: string, contour: Px[], longArc: boolean): TracedCurve | undefined {
  const own = c.points.flatMap((p, k) => (p.obs.some((o) => o.photo === photo) ? [k] : []));
  if (own.length < 2 || contour.length < 3) return undefined;
  const [first, last] = [own[0], own[own.length - 1]];
  const px = (k: number) => c.points[k].obs.find((o) => o.photo === photo)!.px;
  const inner = contourSection(contour, px(first), px(last), longArc).slice(1, -1).map((q) => ({ obs: [{ photo, px: q }] }));
  const shift = inner.length - (last - first - 1);
  return {
    ...c,
    points: [...c.points.slice(0, first + 1), ...inner, ...c.points.slice(last)],
    sharp: c.sharp.filter((i) => i <= first || i >= last).map((i) => (i >= last ? i + shift : i)),
  };
}

// ---------- suggestions ----------

export const SUGGEST_UNAVAILABLE = 'Suggestions unavailable — trace by hand';

/** What the Suggest outline button shows for the segmenter state. Loading shows progress (0..100). */
export function suggestStatus(s: SegmenterState): { enabled: boolean; message?: string; progress?: number } {
  if (s.status === 'error') return { enabled: false, message: SUGGEST_UNAVAILABLE };
  if (s.status === 'loading') return { enabled: false, message: 'Loading the suggestion model…', progress: s.progress ?? 0 };
  return { enabled: true };
}
