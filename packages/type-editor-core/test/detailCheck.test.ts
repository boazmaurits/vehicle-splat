import { describe, expect, it } from 'vitest';
import { buildRig } from '@vs/rig-builder';
import type { DetailPartDef, DetailSilhouette, VehicleType } from '@vs/vehicle-type';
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

function setup(clicks: Partial<Record<'silhouette' | 'bumper' | 'frontPanel', Clicks>> = {}) {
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
  const type: VehicleType = { ...structuredClone(T), detail: structuredClone(TRUTH) };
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
  // The builder normalises the traced end outline and sections to the side and plan curves, and the fixture's outlines are
  // not consistent with them (the end outline is 0.4 m too tall), so those rows measure that mismatch, not mesh error.
  const shapeOnly = (id: string) => /^(endOutline|section@)/.test(id);

  it('zero distance on truth: silhouette side and plan curves', () => {
    const { d, type, root } = setup();
    const r = checkStage('silhouette', d, type, root);
    const rows = r.rows.filter((x) => !shapeOnly(x.curveId));
    expect(rows.length).toBeGreaterThan(20);
    // plan curves: the shell samples rings every 1/20 m, a chord of up to ~2.5 mm on the plan bulge
    for (const row of rows) expect(row.distM).toBeLessThan(row.curveId.startsWith('plan') ? 0.005 : 1e-3);
    for (const row of rows) for (const e of row.errPx) expect(e.px).toBeLessThan(3);
    expect(r.maxM).toBe(Math.max(...r.rows.map((x) => x.distM)));
    expect(r.rmsM).toBeGreaterThan(0);
    expect(r.rmsM).toBeLessThanOrEqual(r.maxM);
  });

  it('flags an end outline that disagrees with the side profile', () => {
    const { d, type, root } = setup();
    const r = checkStage('silhouette', d, type, root);
    expect(r.rows.some((x) => x.curveId === 'endOutline' && x.distM > CHECK_WARN_M)).toBe(true);
  });

  // The panel is a Catmull-Rom patch of curves resampled to 24 points: between them it is a chord, up to ~7 mm inside the
  // envelope the traced points lie on.
  it.each([['bumper', 1e-3], ['frontPanel', 0.01]] as const)('zero distance on truth: %s', (stage, tol) => {
    const { d, type, root } = setup();
    const r = checkStage(stage, d, type, root);
    expect(r.rows.length).toBeGreaterThan(20);
    expect(r.maxM).toBeLessThan(tol);
    expect(r.rmsM).toBeLessThanOrEqual(r.maxM);
    for (const row of r.rows) for (const e of row.errPx) expect(e.px).toBeLessThan(3);
  });

  it('reports every observing photo of a point', () => {
    const { d, type, root } = setup();
    const row = checkStage('bumper', d, type, root).rows.find((x) => x.curveId === 'path')!;
    expect(row.errPx.map((e) => e.photo).sort()).toEqual([CAMS.front.image.key, CAMS.q34.image.key].sort());
  });

  it('reports a moved point', () => {
    const k = 8;
    const { d, type, root } = setup({ silhouette: moved(clicksFor('silhouette'), 'sideTop', k) });
    const r = checkStage('silhouette', d, type, root);
    const row = r.rows.find((x) => x.curveId === 'sideTop' && x.pointIndex === k)!;
    expect(row.distM).toBeGreaterThan(CHECK_WARN_M);
    expect(row.errPx.some((e) => e.px > 5)).toBe(true);
    const was = checkStage('silhouette', setup().d, type, root).rows.find((x) => x.curveId === 'sideTop' && x.pointIndex === k)!;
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
