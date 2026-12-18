import { describe, expect, it } from 'vitest';
import { buildRig } from '@vs/rig-builder';
import type { DetailPartDef, DetailSilhouette, VehicleDetail, VehicleType } from '@vs/vehicle-type';
import { CHECK_WARN_M, checkStage } from '../src/detailCheck';
import { newDetailDraft, type StageId, type StageState } from '../src/detailDraft';
import { newDraft, type TypeDraft } from '../src/draft';
import { CAMS, T, TRUTH, TRUTH_BUMPER, TRUTH_HOOD, TRUTH_PANEL, TRUTH_SIL, clicksFor, photos, type Clicks } from './fixtures/synthetic-front';

const stageOf = (c: Clicks, frozen?: StageState['frozen']): StageState => ({
  status: 'frozen',
  needsCheck: false,
  curves: Object.fromEntries(c.curves.map((x) => [x.id, x])),
  params: c.params,
  frozen,
});
const sil = (s: DetailSilhouette) => ({ silhouette: s });
const parts = (p: DetailPartDef[]) => ({ parts: p });

/** The rig of a stage as it is built while that stage is checked: the frozen stages up to and including it (parts recess the shell). */
const BUILT: Record<'silhouette' | 'bumper' | 'frontPanel', VehicleDetail> = {
  silhouette: { silhouette: TRUTH.silhouette, parts: [] },
  bumper: { silhouette: TRUTH.silhouette, parts: [TRUTH_BUMPER] },
  frontPanel: TRUTH,
};

function setup(clicks: Partial<Record<'silhouette' | 'bumper' | 'frontPanel', Clicks>> = {}, stage: keyof typeof BUILT = 'frontPanel', detail: VehicleDetail = BUILT[stage]) {
  const d: TypeDraft = newDraft('gvb-15g', 'GVB 15G');
  d.detail = {
    ...newDetailDraft(T),
    photos: photos(),
    stages: {
      silhouette: stageOf(clicks.silhouette ?? clicksFor('silhouette'), sil({ front: TRUTH_SIL })),
      bumper: stageOf(clicks.bumper ?? clicksFor('bumper'), parts([TRUTH_BUMPER])),
      frontPanel: stageOf(clicks.frontPanel ?? clicksFor('frontPanel'), parts([TRUTH_PANEL, TRUTH_HOOD])),
    },
  };
  const type: VehicleType = { ...structuredClone(T), detail: structuredClone(detail) };
  return { d, type, root: buildRig(type) };
}

/** Moves the first observation of a point by 20 px in the photo (v). */
function moved(c: Clicks, curveId: string, k: number): Clicks {
  const shift = (p: Clicks['curves'][number]['points'][number]) => ({
    obs: p.obs.map((o, j) => (j === 0 ? { ...o, px: [o.px[0], o.px[1] + 20] as [number, number] } : o)),
  });
  return {
    ...c,
    curves: c.curves.map((cv) => (cv.id !== curveId ? cv : { ...cv, points: cv.points.map((p, i) => (i === k ? shift(p) : p)) })),
  };
}

describe('detail check metrics', () => {
  it('zero distance on truth: silhouette', () => {
    const { d, type, root } = setup({}, 'silhouette');
    const r = checkStage('silhouette', d, type, root);
    expect(r.rows.length).toBeGreaterThan(100);
    for (const row of r.rows) {
      // the rings keep every outline vertex and stand at every traced depth, so every traced point is on the mesh
      expect(row.distM, `${row.curveId}#${row.pointIndex}`).toBeLessThan(1e-3);
      for (const e of row.errPx) expect(e.px).toBeLessThan(3);
    }
    expect(r.maxM).toBe(Math.max(...r.rows.map((x) => x.distM)));
    expect(r.rmsM).toBeGreaterThan(0);
    expect(r.rmsM).toBeLessThanOrEqual(r.maxM);
  });

  it('the silhouette is checked against the envelope, not the shell recessed under frozen parts (I3)', () => {
    const { d, type, root } = setup({}, 'frontPanel');
    const r = checkStage('silhouette', d, type, root);
    expect(r.rows.length).toBeGreaterThan(100);
    for (const row of r.rows) expect(row.distM, `${row.curveId}#${row.pointIndex}`).toBeLessThan(1e-3);
  });

  it('a rear silhouette is checked against the rear envelope (I3)', () => {
    const rear = { ...clicksFor('silhouette'), curves: [...clicksFor('silhouette').curves, ...clicksFor('silhouette', 'rear').curves] };
    rear.params = { ...rear.params, ...clicksFor('silhouette', 'rear').params, rearSameAsFront: false };
    const both: VehicleDetail = { ...TRUTH, silhouette: { front: TRUTH_SIL, rear: TRUTH_SIL } };
    const { d, type, root } = setup({ silhouette: rear }, 'frontPanel', both);
    const r = checkStage('silhouette', d, type, root);
    expect(r.rows.filter((x) => x.curveId.startsWith('rear:')).length).toBeGreaterThan(100);
    for (const row of r.rows) expect(row.distM, `${row.curveId}#${row.pointIndex}`).toBeLessThan(1e-3);
  });

  it('flags an end outline that disagrees with the traced one', () => {
    // a dent in the built end outline between the plan heights, which the builder's normalisation cannot undo
    const dented = structuredClone(TRUTH_SIL);
    dented.endOutline = dented.endOutline.map(([z, y]): [number, number] => (y > 1.5 && y < 2.2 ? [z - 0.3, y] : [z, y]));
    const { d, type, root } = setup({}, 'silhouette', { silhouette: { front: dented }, parts: [] });
    const r = checkStage('silhouette', d, type, root);
    expect(r.rows.filter((x) => x.distM > CHECK_WARN_M).every((x) => x.curveId === 'endOutline' || x.curveId.startsWith('section@'))).toBe(true);
    expect(r.rows.some((x) => x.curveId === 'endOutline' && x.distM > CHECK_WARN_M)).toBe(true);
  });

  it('zero distance on truth: bumper', () => {
    const { d, type, root } = setup({}, 'bumper');
    const r = checkStage('bumper', d, type, root);
    expect(r.rows.length).toBe(28);
    expect(r.maxM).toBeLessThan(1e-3);
    for (const row of r.rows) for (const e of row.errPx) expect(e.px).toBeLessThan(3);
  });

  it('zero distance on truth: front panel and hood', () => {
    const { d, type, root } = setup();
    const r = checkStage('frontPanel', d, type, root);
    for (const row of r.rows) {
      // the hood is a sweep and the patch keeps every traced vertex, so every traced point is on the mesh
      expect(row.distM, `${row.curveId}#${row.pointIndex}`).toBeLessThan(1e-3);
      for (const e of row.errPx) expect(e.px).toBeLessThan(3);
    }
    expect(r.rows.filter((x) => x.curveId.startsWith('hood')).length).toBe(14);
  });

  it('reports every observing photo of a point', () => {
    const { d, type, root } = setup({}, 'bumper');
    const row = checkStage('bumper', d, type, root).rows.find((x) => x.curveId === 'path')!;
    expect(row.errPx.map((e) => e.photo).sort()).toEqual([CAMS.front.image.key, CAMS.q34.image.key].sort());
  });

  it('reports a moved point', () => {
    const k = 8;
    const { d, type, root } = setup({ silhouette: moved(clicksFor('silhouette'), 'sideTop', k) }, 'silhouette');
    const r = checkStage('silhouette', d, type, root);
    const row = r.rows.find((x) => x.curveId === 'sideTop' && x.pointIndex === k)!;
    expect(row.distM).toBeGreaterThan(CHECK_WARN_M);
    expect(row.errPx.some((e) => e.px > 5)).toBe(true);
    const was = checkStage('silhouette', setup({}, 'silhouette').d, type, root).rows.find((x) => x.curveId === 'sideTop' && x.pointIndex === k)!;
    expect(was.distM).toBeLessThan(1e-3);
  });

  it('skips unresolved points', () => {
    const c = clicksFor('bumper');
    c.curves[1].points[2] = { obs: [] };
    const { d, type, root } = setup({ bumper: c });
    const r = checkStage('bumper', d, type, root);
    expect(r.rows.some((x) => x.curveId === 'path' && x.pointIndex === 2)).toBe(false);
    expect(r.rows.length).toBeGreaterThan(10);
  });

  it('a stage that was never traced has no rows', () => {
    const { d, type, root } = setup();
    delete d.detail!.stages.bumper;
    expect(checkStage('bumper' as StageId, d, type, root)).toEqual({ rows: [], maxM: 0, rmsM: 0 });
  });
});
