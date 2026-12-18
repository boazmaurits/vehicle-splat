import type { DetailPartDef, DetailSilhouette, VehicleType } from '@vs/vehicle-type';
import type { ImageRef, Px } from './draft';
import type { Constraint } from './trace';

export const STAGE_TEMPLATE = [
  'silhouette', 'bumper', 'frontPanel', 'headlamps', 'windscreen', 'corners',
  'sidePanels', 'doors', 'roof', 'rear', 'interior',
] as const;
export type StageId = (typeof STAGE_TEMPLATE)[number];
export const ENABLED_STAGES: StageId[] = ['silhouette', 'bumper', 'frontPanel'];

/** Kinds of vehicle with their own stage template; buses, metros and ferries come later. */
export type VehicleKind = 'tram';
export const STAGE_TEMPLATES: Record<VehicleKind, readonly StageId[]> = { tram: STAGE_TEMPLATE };

/** The stage template of a type. Every type is a tram until the type carries a kind. */
export function templateFor(_type: VehicleType): readonly StageId[] {
  return STAGE_TEMPLATES.tram;
}

export interface DetailPhoto {
  image: ImageRef;
  source: 'real' | 'gemini';
  calib: { kind: 'pairs'; pairs: { pointId: string; px: Px }[] } | { kind: 'plan2'; view: 'side' | 'front' | 'rear' };
}
export interface TracedCurve {
  id: string;
  constraint: Constraint;
  points: { obs: { photo: string; px: Px }[] }[];
  sharp: number[];
  closed: boolean;
}
export interface StageState {
  status: 'open' | 'inProgress' | 'frozen';
  needsCheck: boolean;
  curves: Record<string, TracedCurve>;
  params: Record<string, number | boolean>;
  /** last frozen value; kept while the stage is being re-edited; derive uses it */
  frozen?: { silhouette?: DetailSilhouette; parts?: DetailPartDef[] };
}
export interface DetailDraft {
  photos: DetailPhoto[];
  stages: Partial<Record<StageId, StageState>>;
  skeletonKey: string;
  /** Real or Gemini for the plan 2 images (shown as `plan2` photos); 'real' when absent. */
  plan2Sources?: Partial<Record<'side' | 'front' | 'rear', DetailPhoto['source']>>;
}

function stableJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).sort().filter((k) => o[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${stableJson(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(v) ?? 'null';
}

/** Deterministic key of everything the read-only skeleton consists of. */
export function skeletonKey(type: VehicleType): string {
  return stableJson({
    specs: type.specs,
    crossSection: type.crossSection,
    jointGap: type.jointGap,
    sections: type.sections.map((s) => ({
      length: s.length, doors: s.doors, runningGear: s.runningGear, nose: s.nose,
    })),
  });
}

export function newDetailDraft(type: VehicleType): DetailDraft {
  return { photos: [], stages: {}, skeletonKey: skeletonKey(type) };
}

export function stageEditable(d: DetailDraft, s: StageId): boolean {
  const i = ENABLED_STAGES.indexOf(s);
  if (i < 0) return false;
  if (d.stages[s]?.status === 'frozen') return false;
  return ENABLED_STAGES.slice(0, i).every((e) => d.stages[e]?.status === 'frozen');
}

export type DetailAction =
  | { type: 'addPhoto'; photo: DetailPhoto } | { type: 'removePhoto'; key: string }
  | { type: 'setCalibPair'; key: string; pointId: string; px: Px | null }
  | { type: 'setCurve'; stage: StageId; curve: TracedCurve } | { type: 'removeCurve'; stage: StageId; id: string }
  | { type: 'setParam'; stage: StageId; key: string; value: number | boolean }
  | { type: 'clearParam'; stage: StageId; key: string }
  | { type: 'freeze'; stage: StageId; frozen: NonNullable<StageState['frozen']> }
  | { type: 'unfreeze'; stage: StageId } | { type: 'acknowledge'; stage: StageId }
  | { type: 'syncSkeleton'; key: string }
  | { type: 'setPlan2Source'; view: 'side' | 'front' | 'rear'; source: DetailPhoto['source'] };

const emptyStage = (): StageState => ({ status: 'open', needsCheck: false, curves: {}, params: {} });

function withStage(d: DetailDraft, s: StageId, f: (st: StageState) => StageState): DetailDraft {
  return { ...d, stages: { ...d.stages, [s]: f(d.stages[s] ?? emptyStage()) } };
}
const touch = (st: StageState): StageState => (st.status === 'open' ? { ...st, status: 'inProgress' } : st);

export function detailReducer(d: DetailDraft, a: DetailAction): DetailDraft {
  switch (a.type) {
    case 'addPhoto':
      return { ...d, photos: [...d.photos.filter((p) => p.image.key !== a.photo.image.key), a.photo] };
    case 'removePhoto': {
      const stages: DetailDraft['stages'] = {};
      for (const [id, st] of Object.entries(d.stages) as [StageId, StageState][]) {
        const curves: Record<string, TracedCurve> = {};
        for (const [cid, c] of Object.entries(st.curves)) {
          curves[cid] = { ...c, points: c.points.map((p) => ({ obs: p.obs.filter((o) => o.photo !== a.key) })) };
        }
        stages[id] = { ...st, curves };
      }
      return { ...d, photos: d.photos.filter((p) => p.image.key !== a.key), stages };
    }
    case 'setCalibPair':
      return {
        ...d,
        photos: d.photos.map((p) => {
          if (p.image.key !== a.key || p.calib.kind !== 'pairs') return p;
          const rest = p.calib.pairs.filter((q) => q.pointId !== a.pointId);
          return { ...p, calib: { kind: 'pairs', pairs: a.px ? [...rest, { pointId: a.pointId, px: a.px }] : rest } };
        }),
      };
    case 'setCurve':
      if (!stageEditable(d, a.stage)) return d;
      return withStage(d, a.stage, (st) => touch({ ...st, curves: { ...st.curves, [a.curve.id]: a.curve } }));
    case 'removeCurve':
      if (!stageEditable(d, a.stage)) return d;
      return withStage(d, a.stage, (st) => {
        const curves = { ...st.curves };
        delete curves[a.id];
        return touch({ ...st, curves });
      });
    case 'setParam':
      if (!stageEditable(d, a.stage)) return d;
      return withStage(d, a.stage, (st) => touch({ ...st, params: { ...st.params, [a.key]: a.value } }));
    case 'clearParam': {
      // Removing the key lets the solver's default apply again.
      if (!stageEditable(d, a.stage) || !(a.key in (d.stages[a.stage]?.params ?? {}))) return d;
      return withStage(d, a.stage, (st) => {
        const params = { ...st.params };
        delete params[a.key];
        return touch({ ...st, params });
      });
    }
    case 'freeze':
      if (!stageEditable(d, a.stage)) return d;
      return withStage(d, a.stage, (st) => ({ ...st, status: 'frozen', needsCheck: false, frozen: a.frozen }));
    case 'unfreeze': {
      if (d.stages[a.stage]?.status !== 'frozen') return d;
      const stages: DetailDraft['stages'] = { ...d.stages };
      stages[a.stage] = { ...d.stages[a.stage]!, status: 'inProgress', needsCheck: false };
      for (const later of STAGE_TEMPLATE.slice(STAGE_TEMPLATE.indexOf(a.stage) + 1)) {
        const st = stages[later];
        if (st?.status === 'frozen') stages[later] = { ...st, needsCheck: true };
      }
      return { ...d, stages };
    }
    case 'acknowledge': {
      const st = d.stages[a.stage];
      if (!st || !st.needsCheck) return d;
      return withStage(d, a.stage, (s) => ({ ...s, needsCheck: false }));
    }
    case 'setPlan2Source':
      if ((d.plan2Sources?.[a.view] ?? 'real') === a.source) return d;
      return { ...d, plan2Sources: { ...d.plan2Sources, [a.view]: a.source } };
    case 'syncSkeleton': {
      if (a.key === d.skeletonKey) return d;
      const stages: DetailDraft['stages'] = {};
      for (const [id, st] of Object.entries(d.stages) as [StageId, StageState][]) stages[id] = { ...st, needsCheck: true };
      return { ...d, skeletonKey: a.key, stages };
    }
  }
}
