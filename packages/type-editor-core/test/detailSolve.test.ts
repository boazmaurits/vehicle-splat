import type * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { buildRig, silhouetteRingAt } from '@vs/rig-builder';
import { gvb15g, validateType, type DetailSilhouette, type Vec2, type Vec3, type VehicleDetail, type VehicleType } from '@vs/vehicle-type';
import { sideFrame } from '../src/calibrate';
import { draftToType } from '../src/derive';
import { detailReducer, newDetailDraft, skeletonKey, type StageId, type StageState } from '../src/detailDraft';
import { STAGE_CURVES, photoCameras, solveBumper, solveFrontPanel, solveSilhouette, stageParams } from '../src/detailSolve';
import { newDraft, type FrontCalib, type SideCalib, type TypeDraft } from '../src/draft';
import { draftFromType } from '../src/inverse';
import {
  CAMS, FOLD, HOOD_Y, PATH_Y, TRUTH, TRUTH_BUMPER, TRUTH_HOOD, TRUTH_PANEL, TRUTH_SIL, clicksFor, photos, rayD, shellOf, type Clicks,
} from './fixtures/synthetic-front';

const withDetail = (detail: VehicleDetail): VehicleType => ({ ...structuredClone(gvb15g), detail: structuredClone(detail) });

const SIDE: SideCalib = { front: [52, 966], rear: [2530, 966], rail: [[400, 966], [2100, 966]] };
const FRONT: FrontCalib = { left: [200, 1000], right: [1400, 1000], rail: [[200, 1000], [1400, 1000]] };
const IMAGES = { side: { key: 's', width: 2576, height: 1200, name: 'side.png' } };

const stage = (c: Clicks, extra: Partial<StageState> = {}): StageState => ({
  status: 'inProgress',
  needsCheck: false,
  curves: Object.fromEntries(c.curves.map((x) => [x.id, x])),
  params: c.params,
  ...extra,
});
const frozenSil = (sil: DetailSilhouette): StageState => ({ status: 'frozen', needsCheck: false, curves: {}, params: {}, frozen: { silhouette: sil } });
function draft(stages: Partial<Record<StageId, StageState>>): TypeDraft {
  const d = newDraft('gvb-15g', 'GVB 15G');
  d.detail = { ...newDetailDraft(gvb15g), photos: photos(), stages };
  return d;
}

/** Distance from p to the polyline. */
function distToPolyline(p: Vec3, line: Vec3[]): number {
  let best = Infinity;
  for (let k = 1; k < line.length; k++) {
    const a = line[k - 1], b = line[k];
    const ab = [0, 1, 2].map((i) => b[i] - a[i]);
    const ap = [0, 1, 2].map((i) => p[i] - a[i]);
    const l2 = ab.reduce((s, v) => s + v * v, 0);
    const t = l2 > 0 ? Math.min(1, Math.max(0, ab.reduce((s, v, i) => s + v * ap[i], 0) / l2)) : 0;
    best = Math.min(best, Math.hypot(...[0, 1, 2].map((i) => ap[i] - t * ab[i])));
  }
  return best;
}
const v3 = (pts: Vec2[]): Vec3[] => pts.map(([a, b]) => [a, b, 0]);

describe('stage solvers on a synthetic 15G front', () => {
  it('calibrates the three photos from skeleton points', () => {
    const cams = photoCameras(draft({}), gvb15g);
    expect([...cams.keys()].sort()).toEqual(['front', 'q34', 'side']);
    for (const r of cams.values()) expect(r.ok && r.rms < 0.01).toBe(true);
  });

  it('silhouette from synthetic clicks matches truth', () => {
    const r = solveSilhouette(draft({ silhouette: stage(clicksFor('silhouette')) }), gvb15g);
    if (!r.ok) throw new Error(r.errors.join('; '));
    expect(r.unresolved).toEqual([]);
    expect(r.warnings).toEqual([]);
    const s = r.value.front;
    expect(r.value.rear).toBeUndefined();
    expect(s.start).toBe(TRUTH_SIL.start); // defaults to the nose length
    expect(s.sections.map((x) => x.d)).toEqual([0.8]);
    expect(s.plan.map((x) => x.y)).toEqual([1.0, 2.6]);
    // the built rings at every station
    const us = Array.from({ length: 40 }, (_, k) => k / 39);
    for (let k = 0; k <= 44; k++) {
      const dd = (TRUTH_SIL.start * k) / 44;
      const want = silhouetteRingAt(gvb15g.crossSection, TRUTH_SIL, dd, us);
      const got = silhouetteRingAt(gvb15g.crossSection, s, dd, us);
      got.forEach((p, j) => expect(Math.hypot(p[0] - want[j][0], p[1] - want[j][1])).toBeLessThan(0.002));
    }
    // and the traced curves themselves
    for (const [a, b] of [[s.sideTop, TRUTH_SIL.sideTop], [s.sideBottom, TRUTH_SIL.sideBottom], [s.endOutline, TRUTH_SIL.endOutline]]) {
      for (const p of v3(a)) expect(distToPolyline(p, v3(b))).toBeLessThan(0.002);
    }
    expect(validateType(withDetail({ silhouette: r.value, parts: [] })).ok).toBe(true);
  });

  it('bumper from synthetic clicks matches truth and touches the envelope', () => {
    const sil = solveSilhouette(draft({ silhouette: stage(clicksFor('silhouette')) }), gvb15g);
    if (!sil.ok) throw new Error(sil.errors.join('; '));
    const r = solveBumper(draft({ silhouette: frozenSil(sil.value), bumper: stage(clicksFor('bumper')) }), gvb15g);
    if (!r.ok) throw new Error(r.errors.join('; '));
    expect(r.unresolved).toEqual([]);
    const b = r.value;
    expect(b).toMatchObject({ id: 'bumper', kind: 'bumper', end: 'front', rearCopy: true });
    expect(b.profile.sharp).toEqual(TRUTH_BUMPER.profile.sharp);
    expect(b.profile.pts.length).toBe(TRUTH_BUMPER.profile.pts.length);
    b.profile.pts.forEach((p, k) => expect(Math.hypot(p[0] - TRUTH_BUMPER.profile.pts[k][0], p[1] - TRUTH_BUMPER.profile.pts[k][1])).toBeLessThan(0.002));
    expect(b.path.length).toBe(TRUTH_BUMPER.path.length);
    b.path.forEach((p, k) => expect(Math.hypot(p[0] - TRUTH_BUMPER.path[k][0], p[1] - TRUTH_BUMPER.path[k][1])).toBeLessThan(0.002));
    expect(b.path[0][1]).toBe(0);
    // the bumper's front line (its min-d profile point swept along the path) lies on the frozen envelope
    const shell = shellOf(sil.value);
    for (const [dd, z] of b.path) expect(Math.abs(dd - rayD(shell, PATH_Y, z))).toBeLessThan(0.002);
    expect(validateType(withDetail({ silhouette: sil.value, parts: [b] })).ok).toBe(true);
  });

  it('bumper snap ignores the traced depth and warns about a bend tighter than the profile', () => {
    const c = clicksFor('bumper');
    // trace the path 5 cm inside the bumper: the snap still puts it on the envelope
    const path = c.curves.find((x) => x.id === 'path')!;
    path.points = TRUTH_BUMPER.path.map(([dd, z]) => ({
      obs: (['front', 'q34'] as const).map((k) => ({ photo: CAMS[k].image.key, px: CAMS[k].project([15 - dd - 0.05, PATH_Y, z]) })),
    }));
    const r = solveBumper(draft({ silhouette: frozenSil({ front: TRUTH_SIL }), bumper: stage(c) }), gvb15g);
    if (!r.ok) throw new Error(r.errors.join('; '));
    r.value.path.forEach((p, k) => expect(Math.abs(p[0] - TRUTH_BUMPER.path[k][0])).toBeLessThan(0.002));
    // the flat front turns into the curved side within a few cm: tighter than the 24 cm deep profile
    expect(r.warnings.some((w) => w.includes('bend'))).toBe(true);
  });

  it('front panel passes through traced folds', () => {
    const r = solveFrontPanel(draft({ silhouette: frozenSil({ front: TRUTH_SIL }), frontPanel: stage(clicksFor('frontPanel')) }), gvb15g);
    if (!r.ok) throw new Error(r.errors.join('; '));
    expect(r.unresolved).toEqual([]);
    const p = r.value.panel;
    expect(p).toMatchObject({ id: 'frontPanel', kind: 'frontPanel', end: 'front', rearCopy: true, thickness: 0.004 });
    expect(p.curves.map((c) => c.sharp)).toEqual([false, true, false]); // the crease at the fold is kept
    p.curves.forEach((c, k) => {
      expect(c.pts.length).toBe(TRUTH_PANEL.curves[k].pts.length);
      expect(c.pts[0][2]).toBe(0);
      c.pts.forEach((q, j) => expect(Math.hypot(...[0, 1, 2].map((i) => q[i] - TRUTH_PANEL.curves[k].pts[j][i]))).toBeLessThan(0.002));
    });
    // the fold, triangulated from two photos, also lies on the envelope
    for (const q of p.curves[FOLD].pts) expect(distToPolyline(q, TRUTH_PANEL.curves[FOLD].pts)).toBeLessThan(0.002);
    expect(validateType(withDetail({ silhouette: { front: TRUTH_SIL }, parts: [p] })).ok).toBe(true);
  });

  it('hood from synthetic clicks matches truth, not snapped (R13)', () => {
    const r = solveFrontPanel(draft({ silhouette: frozenSil({ front: TRUTH_SIL }), frontPanel: stage(clicksFor('frontPanel')) }), gvb15g);
    if (!r.ok) throw new Error(r.errors.join('; '));
    const h = r.value.hood!;
    expect(h).toMatchObject({ id: 'hood', kind: 'hood', end: 'front', rearCopy: true, profile: { sharp: TRUTH_HOOD.profile.sharp } });
    expect(h.profile.pts.length).toBe(TRUTH_HOOD.profile.pts.length);
    h.profile.pts.forEach((q, k) => expect(Math.hypot(q[0] - TRUTH_HOOD.profile.pts[k][0], q[1] - TRUTH_HOOD.profile.pts[k][1])).toBeLessThan(0.002));
    expect(h.path.length).toBe(TRUTH_HOOD.path.length);
    h.path.forEach((q, k) => expect(Math.hypot(q[0] - TRUTH_HOOD.path[k][0], q[1] - TRUTH_HOOD.path[k][1])).toBeLessThan(0.002));
    // both hood curves or neither
    const f = clicksFor('frontPanel');
    const r2 = solveFrontPanel(draft({ silhouette: frozenSil({ front: TRUTH_SIL }), frontPanel: stage({ curves: f.curves.filter((c) => c.id !== 'hoodPath'), params: f.params }) }), gvb15g);
    expect(r2.ok).toBe(false);
    if (!r2.ok) expect(r2.errors.some((e) => e.includes('hoodPath'))).toBe(true);
    const r3 = solveFrontPanel(draft({ silhouette: frozenSil({ front: TRUTH_SIL }), frontPanel: stage({ curves: f.curves.filter((c) => !c.id.startsWith('hood')), params: f.params }) }), gvb15g);
    expect(r3.ok && r3.value.hood).toBe(undefined);
  });

  it('missing required curves block solving', () => {
    const sil = clicksFor('silhouette');
    const r = solveSilhouette(draft({ silhouette: stage({ curves: sil.curves.filter((c) => c.id === 'sideTop'), params: sil.params }) }), gvb15g);
    expect(r.ok).toBe(false);
    if (!r.ok) for (const id of ['sideBottom', 'plan@0', 'endOutline']) expect(r.errors.some((e) => e.includes(id))).toBe(true);

    const b = clicksFor('bumper');
    const rb = solveBumper(draft({ silhouette: frozenSil({ front: TRUTH_SIL }), bumper: stage({ curves: b.curves.filter((c) => c.id !== 'path'), params: b.params }) }), gvb15g);
    expect(rb.ok).toBe(false);
    if (!rb.ok) expect(rb.errors.some((e) => e.includes('path'))).toBe(true);
    // the bumper needs a frozen silhouette
    const rn = solveBumper(draft({ bumper: stage(b) }), gvb15g);
    expect(rn.ok).toBe(false);
    if (!rn.ok) expect(rn.errors.some((e) => e.includes('silhouette'))).toBe(true);

    const f = clicksFor('frontPanel');
    const rf = solveFrontPanel(draft({ silhouette: frozenSil({ front: TRUTH_SIL }), frontPanel: stage({ curves: f.curves.slice(0, 2), params: f.params }) }), gvb15g);
    expect(rf.ok).toBe(false);
    if (!rf.ok) expect(rf.errors.some((e) => e.includes('curve@'))).toBe(true);
  });

  it('unresolved points are listed, not dropped', () => {
    const f = clicksFor('frontPanel');
    const fold = f.curves[FOLD];
    fold.points[3] = { obs: fold.points[3].obs.slice(0, 1) }; // a free point seen in one photo only
    const r = solveFrontPanel(draft({ silhouette: frozenSil({ front: TRUTH_SIL }), frontPanel: stage(f) }), gvb15g);
    if (!r.ok) throw new Error(r.errors.join('; '));
    expect(r.unresolved).toEqual([`curve@${FOLD}#3`]);
    expect(r.value.panel.curves[FOLD].pts.length).toBe(fold.points.length - 1);
    expect(r.value.panel.curves[FOLD].pts.flat().every(Number.isFinite)).toBe(true);
  });

  it('observations on an uncalibrated photo are skipped', () => {
    const d = draft({ silhouette: stage(clicksFor('silhouette')) });
    d.detail!.photos = d.detail!.photos.filter((p) => p.image.key !== 'side'); // sideTop / sideBottom keep only q34
    const r = solveSilhouette(d, gvb15g);
    expect(r.ok).toBe(true);
    d.detail!.photos = d.detail!.photos.filter((p) => p.image.key === 'front'); // now nothing sees sideTop
    const r2 = solveSilhouette(d, gvb15g);
    expect(r2.ok).toBe(false);
    if (!r2.ok) expect(r2.errors.some((e) => e.includes('sideTop'))).toBe(true);
  });
});

describe('pins and the rear', () => {
  /** sideTop clicks from these (d, y) points, seen by the side and 3/4 photos. */
  const sideTopFrom = (pts: Vec2[]) => {
    const c = clicksFor('silhouette');
    const top = c.curves.find((x) => x.id === 'sideTop')!;
    top.points = pts.map(([dd, y]) => ({
      obs: (['side', 'q34'] as const).map((k) => ({ photo: CAMS[k].image.key, px: CAMS[k].project([15 - dd, y, 0]) })),
    }));
    return c;
  };

  it('pins the silhouette to the cross-section and reports the pins', () => {
    // ends 3 cm under the roof, and starts 2 cm past the extreme
    const r = solveSilhouette(draft({ silhouette: stage(sideTopFrom([[-0.02, 3.2], [0.5, 3.42], [1.2, 3.55], [2.2, 3.57]])) }), gvb15g);
    if (!r.ok) throw new Error(r.errors.join('; '));
    const top = r.value.front.sideTop;
    expect(top[0]).toEqual([0, expect.closeTo(3.2, 6)]);
    expect(top[top.length - 1]).toEqual([2.2, 3.6]);
    expect(r.warnings).toHaveLength(2);
    expect(r.warnings.every((w) => w.includes("'sideTop'"))).toBe(true);
    expect(validateType(withDetail({ silhouette: r.value, parts: [] })).ok).toBe(true);
  });

  it('reports a pin of a few mm (over DETAIL_TOL)', () => {
    // the last point 3 mm under the roof: pinned to it, and reported
    const r = solveSilhouette(draft({ silhouette: stage(sideTopFrom([[0, 3.2], [0.5, 3.42], [1.2, 3.55], [2.2, 3.597]])) }), gvb15g);
    if (!r.ok) throw new Error(r.errors.join('; '));
    expect(r.value.front.sideTop.at(-1)).toEqual([2.2, 3.6]);
    expect(r.warnings).toEqual([expect.stringMatching(/^The last point of 'sideTop' was moved 3\.\d mm/)]);
  });

  it('extends a curve that stops short of start', () => {
    const r = solveSilhouette(draft({ silhouette: stage(sideTopFrom([[0, 3.2], [0.5, 3.42], [1.2, 3.55]])) }), gvb15g);
    if (!r.ok) throw new Error(r.errors.join('; '));
    expect(r.value.front.sideTop.slice(-2)).toEqual([[expect.closeTo(1.2, 6), expect.closeTo(3.55, 6)], [2.2, 3.6]]);
    expect(r.warnings.some((w) => w.includes('short'))).toBe(true);
  });

  it('solves a rear traced on its own', () => {
    const f = clicksFor('silhouette'), b = clicksFor('silhouette', 'rear');
    const st = stage({ curves: [...f.curves, ...b.curves], params: { ...f.params, ...b.params, rearSameAsFront: false } });
    const r = solveSilhouette(draft({ silhouette: st }), gvb15g);
    if (!r.ok) throw new Error(r.errors.join('; '));
    const rear = r.value.rear!;
    expect(rear.start).toBe(TRUTH_SIL.start);
    expect(rear.sections.map((x) => x.d)).toEqual([0.8]);
    const us = Array.from({ length: 40 }, (_, k) => k / 39);
    for (let k = 0; k <= 22; k++) {
      const dd = (TRUTH_SIL.start * k) / 22;
      const want = silhouetteRingAt(gvb15g.crossSection, TRUTH_SIL, dd, us);
      silhouetteRingAt(gvb15g.crossSection, rear, dd, us).forEach((p, j) => expect(Math.hypot(p[0] - want[j][0], p[1] - want[j][1])).toBeLessThan(0.002));
    }
    // without its rear curves, the rear is required
    const r2 = solveSilhouette(draft({ silhouette: stage({ curves: f.curves, params: { ...f.params, rearSameAsFront: false } }) }), gvb15g);
    expect(r2.ok).toBe(false);
    if (!r2.ok) expect(r2.errors.some((e) => e.includes('rear:sideTop'))).toBe(true);
  });
});

describe('panel order, centre crossings and rear copies', () => {
  const panelDraft = (c: Clicks, sil: DetailSilhouette = { front: TRUTH_SIL }) =>
    draft({ silhouette: frozenSil(sil), frontPanel: stage(c) });
  /** The panel clicks with curve@0 and curve@2 swapped: traced top first. */
  const topFirst = (): Clicks => {
    const c = clicksFor('frontPanel');
    const rename: Record<string, string> = { 'curve@0': 'curve@2', 'curve@2': 'curve@0' };
    return { ...c, curves: c.curves.map((x) => ({ ...x, id: rename[x.id] ?? x.id })) };
  };
  const meanY = (pts: Vec3[]) => pts.reduce((a, p) => a + p[1], 0) / pts.length;

  it('panel curves traced top first still build bottom to top (I5)', () => {
    const r = solveFrontPanel(panelDraft(topFirst()), gvb15g);
    if (!r.ok) throw new Error(r.errors.join('; '));
    const ys = r.value.panel.curves.map((c) => meanY(c.pts));
    expect(ys).toEqual([...ys].sort((a, b) => a - b));
    expect(r.value.panel.curves.map((c) => c.sharp)).toEqual([false, true, false]);
  });

  it('order_k overrides the height order (I5)', () => {
    const c = topFirst();
    // curve@0 is now the top curve: put it first
    c.params = { ...c.params, order_0: 0, order_1: 1, order_2: 2 };
    const r = solveFrontPanel(panelDraft(c), gvb15g);
    if (!r.ok) throw new Error(r.errors.join('; '));
    const ys = r.value.panel.curves.map((x) => meanY(x.pts));
    expect(ys[0]).toBeGreaterThan(ys[2]);
  });

  it('an end outline traced across both halves keeps its right half and warns (I6)', () => {
    const c = clicksFor('silhouette');
    const end = c.curves.find((x) => x.id === 'endOutline')!;
    const left = TRUTH_SIL.endOutline.slice(0, -1).reverse().map(([z, y]) => ({
      obs: (['front', 'q34'] as const).map((k) => ({ photo: CAMS[k].image.key, px: CAMS[k].project([15, y, -z]) })),
    }));
    end.points = [...end.points, ...left];
    const r = solveSilhouette(draft({ silhouette: stage(c) }), gvb15g);
    if (!r.ok) throw new Error(r.errors.join('; '));
    expect(r.warnings.some((w) => w.includes("'endOutline'") && w.includes('centre plane') && w.includes('right half'))).toBe(true);
    const got = r.value.front.endOutline;
    // bottom centre to roof centre, no fold back down
    expect(got[0][1]).toBeLessThan(got[got.length - 1][1]);
    expect(got.length).toBe(end.points.length - left.length);
    expect(STAGE_CURVES.silhouette.find((x) => x.id === 'endOutline')!.label).toMatch(/right half, bottom centre → roof centre/);
    expect(STAGE_CURVES.silhouette.find((x) => x.id === 'section')!.label).toMatch(/right half, bottom centre → roof centre/);
  });

  it('rear copies default to the silhouette: off when the rear differs, with a warning when forced (I7)', () => {
    const both: DetailSilhouette = { front: TRUTH_SIL, rear: TRUTH_SIL };
    const b = solveBumper(draft({ silhouette: frozenSil(both), bumper: stage(clicksFor('bumper')) }), gvb15g);
    if (!b.ok) throw new Error(b.errors.join('; '));
    expect(b.value.rearCopy).toBe(false);
    expect(b.warnings.some((w) => w.includes('rear'))).toBe(false);
    const forced = clicksFor('bumper');
    forced.params = { ...forced.params, rearSameAsFront: true };
    const f = solveBumper(draft({ silhouette: frozenSil(both), bumper: stage(forced) }), gvb15g);
    if (!f.ok) throw new Error(f.errors.join('; '));
    expect(f.value.rearCopy).toBe(true);
    expect(f.warnings.some((w) => w.includes('rear') && w.includes('differs'))).toBe(true);
    const p = solveFrontPanel(panelDraft(clicksFor('frontPanel'), both), gvb15g);
    if (!p.ok) throw new Error(p.errors.join('; '));
    expect([p.value.panel.rearCopy, p.value.hood!.rearCopy]).toEqual([false, false]);
    // a mirrored rear keeps copying by default
    const same = solveBumper(draft({ silhouette: frozenSil({ front: TRUTH_SIL }), bumper: stage(clicksFor('bumper')) }), gvb15g);
    if (!same.ok) throw new Error(same.errors.join('; '));
    expect(same.value.rearCopy).toBe(true);
  });
});

describe('path heights default to the profile front point', () => {
  it('without pathY or hoodY the paths lie at the profiles\' front-point heights; a differing param warns', () => {
    const b = clicksFor('bumper');
    delete b.params.pathY;
    const sil = frozenSil({ front: TRUTH_SIL });
    const r = solveBumper(draft({ silhouette: sil, bumper: stage(b) }), gvb15g);
    if (!r.ok) throw new Error(r.errors.join('; '));
    expect(r.value.path.length).toBe(TRUTH_BUMPER.path.length);
    expect(stageParams('bumper', draft({ silhouette: sil, bumper: stage(b) }), gvb15g).pathY).toBeCloseTo(PATH_Y, 6);
    expect(r.warnings.some((w) => w.includes('pathY'))).toBe(false);
    // the check measures the path too
    const f = clicksFor('frontPanel');
    delete f.params.hoodY;
    const d = draft({ silhouette: sil, frontPanel: stage(f) });
    expect(stageParams('frontPanel', d, gvb15g).hoodY).toBeCloseTo(HOOD_Y, 6);
    const p = solveFrontPanel(d, gvb15g);
    if (!p.ok) throw new Error(p.errors.join('; '));
    // a pathY 1 cm off the profile's front point is reported
    const off = clicksFor('bumper');
    off.params = { ...off.params, pathY: PATH_Y + 0.01 };
    const w = solveBumper(draft({ silhouette: sil, bumper: stage(off) }), gvb15g);
    expect(w.ok && w.warnings.some((x) => x.includes('pathY') && x.includes('10.0 mm'))).toBe(true);
  });
});

describe('solvers refuse output that would not validate or build', () => {
  /** Bumper clicks with the path traced through these (d, z) points, seen by the front and 3/4 photos. */
  const bumperWithPath = (pts: Vec2[]) => {
    const c = clicksFor('bumper');
    c.curves.find((x) => x.id === 'path')!.points = pts.map(([dd, z]) => ({
      obs: (['front', 'q34'] as const).map((k) => ({ photo: CAMS[k].image.key, px: CAMS[k].project([15 - dd, PATH_Y, z]) })),
    }));
    return c;
  };
  const solveB = (c: Clicks) => solveBumper(draft({ silhouette: frozenSil({ front: TRUTH_SIL }), bumper: stage(c) }), gvb15g);
  const errorsOf = (r: { ok: boolean; errors?: string[] }) => {
    expect(r.ok).toBe(false);
    return r.errors ?? [];
  };

  it('silhouette: a start beyond the end section is refused', () => {
    const c = clicksFor('silhouette');
    c.params.start = 7.5; // the 15G cab is 7.07 m long
    const errors = errorsOf(solveSilhouette(draft({ silhouette: stage(c) }), gvb15g));
    expect(errors.some((e) => e.includes('start 7.5 exceeds the end section length 7.07'))).toBe(true);
  });

  it('silhouette: an interior point above the roof is clamped and the result validates (I1)', () => {
    const c = clicksFor('silhouette');
    const top = c.curves.find((x) => x.id === 'sideTop')!;
    top.points = ([[0, 3.2], [0.5, 3.42], [1.2, 3.603], [2.2, 3.6]] as Vec2[]).map(([dd, y]) => ({
      obs: (['side', 'q34'] as const).map((k) => ({ photo: CAMS[k].image.key, px: CAMS[k].project([15 - dd, y, 0]) })),
    }));
    const r = solveSilhouette(draft({ silhouette: stage(c) }), gvb15g);
    if (!r.ok) throw new Error(r.errors.join('; '));
    expect(r.value.front.sideTop[2]).toEqual([expect.closeTo(1.2, 6), 3.6]);
    expect(r.warnings.some((w) => w.includes("Point 2 of 'sideTop'") && w.includes('3.0 mm'))).toBe(true);
    expect(validateType(withDetail({ silhouette: r.value, parts: [] })).ok).toBe(true);
  });

  it('bumper: a path point that misses the silhouette is refused, not left at its traced depth', () => {
    const errors = errorsOf(solveB(bumperWithPath([...TRUTH_BUMPER.path, [1.0, 1.3]]))); // z = 1.3 is past W/2 = 1.2
    expect(errors.some((e) => e.includes('misses the frozen silhouette') && e.includes('z = 1.300'))).toBe(true);
  });

  it('bumper: a profile with fewer than 3 distinct points is refused', () => {
    const c = clicksFor('bumper');
    const prof = c.curves.find((x) => x.id === 'profile')!;
    prof.points = [prof.points[0], prof.points[1], prof.points[1]];
    prof.sharp = [];
    const errors = errorsOf(solveB(c));
    expect(errors.some((e) => e.includes("'profile' needs at least 3 distinct"))).toBe(true);
  });

  it('bumper: a path with fewer than 2 distinct points is refused', () => {
    const p = TRUTH_BUMPER.path[0];
    const errors = errorsOf(solveB(bumperWithPath([p, p])));
    expect(errors.some((e) => e.includes("'path' needs at least 2 distinct"))).toBe(true);
  });

  it('bumper: a path traced inward is reversed', () => {
    const r = solveB(bumperWithPath([...TRUTH_BUMPER.path].reverse()));
    if (!r.ok) throw new Error(r.errors.join('; '));
    r.value.path.forEach((p, k) => expect(Math.hypot(p[0] - TRUTH_BUMPER.path[k][0], p[1] - TRUTH_BUMPER.path[k][1])).toBeLessThan(0.002));
  });

  it('bumper: a path that runs back along the side keeps its trace order (R16)', () => {
    const last = TRUTH_BUMPER.path[TRUTH_BUMPER.path.length - 1];
    const traced: Vec2[] = [...TRUTH_BUMPER.path, [last[0] + 0.1, last[1]], [last[0] + 0.2, last[1] - 0.02]];
    const r = solveB(bumperWithPath(traced));
    if (!r.ok) throw new Error(r.errors.join('; '));
    expect(r.value.path.map((p) => p[1])).toEqual(traced.map((p) => expect.closeTo(p[1], 6)));
  });

  it('front panel: a curve with fewer than 2 distinct points is refused', () => {
    const f = clicksFor('frontPanel');
    const fold = f.curves[FOLD];
    fold.points = [fold.points[0], fold.points[0], fold.points[0]];
    const errors = errorsOf(solveFrontPanel(draft({ silhouette: frozenSil({ front: TRUTH_SIL }), frontPanel: stage(f) }), gvb15g));
    expect(errors.some((e) => e.includes(`'curve@${FOLD}' needs at least 2 distinct`))).toBe(true);
  });

  it('front panel: a triangulated point above the roof is clamped and the result validates (I1)', () => {
    const f = clicksFor('frontPanel');
    const fold = f.curves[FOLD]; // free, triangulated from two photos
    fold.points[2] = { obs: (['front', 'q34'] as const).map((k) => ({ photo: CAMS[k].image.key, px: CAMS[k].project([15 - 0.3, 3.65, 0.1]) })) };
    const r = solveFrontPanel(draft({ silhouette: frozenSil({ front: TRUTH_SIL }), frontPanel: stage(f) }), gvb15g);
    if (!r.ok) throw new Error(r.errors.join('; '));
    expect(r.value.panel.curves[FOLD].pts[2][1]).toBe(3.6);
    expect(r.warnings.some((w) => w.includes(`Point 2 of 'curve@${FOLD}'`))).toBe(true);
    expect(validateType(withDetail({ silhouette: { front: TRUTH_SIL }, parts: [r.value.panel] })).ok).toBe(true);
  });

  it('validates against the other stages\' frozen values (R11)', () => {
    // a frozen bumper with the same part id as the panel: the panel solve sees the duplicate
    const f = clicksFor('frontPanel');
    const clash: StageState = { status: 'frozen', needsCheck: false, curves: {}, params: {}, frozen: { parts: [{ ...TRUTH_BUMPER, id: 'frontPanel' }] } };
    const errors = errorsOf(solveFrontPanel(draft({ silhouette: frozenSil({ front: TRUTH_SIL }), bumper: clash, frontPanel: stage(f) }), gvb15g));
    expect(errors.some((e) => e.includes("duplicate part id 'frontPanel'"))).toBe(true);
  });
});

describe('end to end', () => {
  it('solved and frozen stages derive a valid type that builds', () => {
    const d = draftFromType(gvb15g, SIDE, FRONT, IMAGES);
    d.detail = { ...newDetailDraft(gvb15g), photos: photos() };
    const trace = (s: StageId, c: Clicks) => {
      for (const curve of c.curves) d.detail = detailReducer(d.detail!, { type: 'setCurve', stage: s, curve });
      for (const [key, value] of Object.entries(c.params)) d.detail = detailReducer(d.detail!, { type: 'setParam', stage: s, key, value });
    };
    trace('silhouette', clicksFor('silhouette'));
    const sil = solveSilhouette(d, draftToType(d).type);
    if (!sil.ok) throw new Error(sil.errors.join('; '));
    d.detail = detailReducer(d.detail!, { type: 'freeze', stage: 'silhouette', frozen: { silhouette: sil.value } });
    trace('bumper', clicksFor('bumper'));
    const bumper = solveBumper(d, draftToType(d).type);
    if (!bumper.ok) throw new Error(bumper.errors.join('; '));
    d.detail = detailReducer(d.detail!, { type: 'freeze', stage: 'bumper', frozen: { parts: [bumper.value] } });
    trace('frontPanel', clicksFor('frontPanel'));
    const panel = solveFrontPanel(d, draftToType(d).type);
    if (!panel.ok) throw new Error(panel.errors.join('; '));
    d.detail = detailReducer(d.detail!, { type: 'freeze', stage: 'frontPanel', frozen: { parts: [panel.value.panel, panel.value.hood!] } });

    const r = draftToType(d);
    expect(r.ok).toBe(true);
    expect(r.warnings.filter((w) => w.code === 'validation' || w.code === 'rig' || w.code.startsWith('detail-'))).toEqual([]);
    expect(r.type.detail).toEqual({ silhouette: sil.value, parts: [bumper.value, panel.value.panel, panel.value.hood] });
    // the hood is built as its own part, mirrored to the rear
    const root = buildRig(r.type);
    expect(root.getObjectByName('body_0')!.getObjectByName('part_hood')).toBeDefined();
    expect(root.getObjectByName('body_4')!.getObjectByName('part_hood_rear')).toBeDefined();
  });
});

describe('detail derive', () => {
  const base = () => draftFromType(gvb15g, SIDE, FRONT, IMAGES);

  it('derived type carries frozen stages only', () => {
    const d = base();
    d.detail = {
      ...newDetailDraft(gvb15g),
      stages: { silhouette: frozenSil({ front: TRUTH_SIL }), bumper: stage(clicksFor('bumper')) },
    };
    const { type, ok } = draftToType(d);
    expect(ok).toBe(true);
    expect(type.detail).toEqual({ silhouette: { front: TRUTH_SIL }, parts: [] });
    // an unfrozen stage keeps its last frozen value in the type
    d.detail.stages.bumper = stage(clicksFor('bumper'), { frozen: { parts: [TRUTH_BUMPER] } });
    expect(draftToType(d).type.detail).toEqual({ silhouette: { front: TRUTH_SIL }, parts: [TRUTH_BUMPER] });
    // nothing frozen: no detail
    d.detail.stages = { silhouette: stage(clicksFor('silhouette')) };
    expect(draftToType(d).type.detail).toBeUndefined();
  });

  it('unedited re-save of a type with detail is a no-op', () => {
    const t = withDetail(TRUTH);
    const d = draftFromType(t, SIDE, FRONT, IMAGES);
    expect(d.detail?.skeletonKey).toBe(skeletonKey(t));
    for (const s of ['silhouette', 'bumper', 'frontPanel'] as const) {
      expect(d.detail?.stages[s]).toMatchObject({ status: 'frozen', needsCheck: false, curves: {} });
    }
    const r = draftToType(d);
    expect(r.ok).toBe(true);
    expect(r.type).toEqual(t);
    expect(r.warnings.filter((w) => w.code.startsWith('detail-'))).toEqual([]);
    // the part order of the base is kept
    const swapped = withDetail({ ...TRUTH, parts: [TRUTH_PANEL, TRUTH_BUMPER] });
    expect(draftToType(draftFromType(swapped, SIDE, FRONT, IMAGES)).type).toEqual(swapped);
  });

  it('a draft without detail stages passes base.detail through', () => {
    const t = withDetail(TRUTH);
    const d = draftFromType(t, SIDE, FRONT, IMAGES);
    delete d.detail;
    expect(draftToType(d).type).toEqual(t);
    expect(draftFromType(gvb15g, SIDE, FRONT, IMAGES).detail).toBeUndefined();
  });

  it('frozen bumper unchanged after silhouette unfreeze', () => {
    const d = draftFromType(withDetail(TRUTH), SIDE, FRONT, IMAGES);
    const before = draftToType(d);
    d.detail = detailReducer(d.detail!, { type: 'unfreeze', stage: 'silhouette' });
    const after = draftToType(d);
    expect(after.type.detail?.parts).toEqual(before.type.detail?.parts);
    expect(after.type.detail).toEqual(before.type.detail);
    const checks = after.warnings.filter((w) => w.code === 'detail-needs-check');
    expect(checks.map((w) => w.step)).toEqual(['check', 'check']);
    expect(checks.map((w) => w.message).join(' ')).toMatch(/bumper.*frontPanel/);
  
    // re-freeze the silhouette with a changed value: the frozen bumper and its built geometry stay exactly as they were
    const changed: DetailSilhouette = { front: { ...TRUTH_SIL, sideTop: TRUTH_SIL.sideTop.map(([dd, y], k): Vec2 => [dd, k === 1 ? y - 0.04 : y]) } };
    d.detail = detailReducer(d.detail!, { type: 'freeze', stage: 'silhouette', frozen: { silhouette: changed } });
    const refrozen = draftToType(d);
    expect(refrozen.ok).toBe(true);
    expect(refrozen.type.detail?.silhouette).toEqual(changed);
    expect(refrozen.type.detail?.parts).toEqual(before.type.detail?.parts);
    expect(refrozen.warnings.filter((w) => w.code === 'detail-needs-check')).toHaveLength(2);
    const positions = (t: VehicleType, body: string, name: string) => {
      const m = buildRig(t).getObjectByName(body)!.getObjectByName(name) as THREE.Mesh;
      return Array.from(m.geometry.getAttribute('position').array);
    };
    expect(positions(refrozen.type, 'body_0', 'shell_0')).not.toEqual(positions(before.type, 'body_0', 'shell_0')); // the change is real
    for (const [body, name] of [['body_0', 'part_bumper'], ['body_4', 'part_bumper_rear']]) {
      const was = positions(before.type, body, name);
      expect(was.length).toBeGreaterThan(0);
      expect(positions(refrozen.type, body, name)).toEqual(was);
    }
  });

  it('opening a type seeds the stage params, so re-solving keeps its settings (R14)', () => {
    const t = withDetail({
      silhouette: { front: TRUTH_SIL, rear: TRUTH_SIL },
      parts: [{ ...TRUTH_BUMPER, rearCopy: false }, { ...TRUTH_PANEL, rearCopy: false, thickness: 0.006 }],
    });
    let d = draftFromType(t, SIDE, FRONT, IMAGES);
    expect(d.detail!.stages.silhouette!.params).toMatchObject({ rearSameAsFront: false, start: 2.2, planY_0: 1.0, planY_1: 2.6, sectionD_0: 0.8, 'rear:start': 2.2 });
    expect(d.detail!.stages.bumper!.params).toEqual({ rearSameAsFront: false, pathY: PATH_Y });
    expect(d.detail!.stages.frontPanel!.params).toMatchObject({ rearSameAsFront: false, thickness: 0.006, [`sharp_${FOLD}`]: true });
    d = { ...d, detail: { ...d.detail!, photos: photos() } };
    const retrace = (s: StageId, c: Clicks) => {
      d.detail = detailReducer(d.detail!, { type: 'unfreeze', stage: s });
      for (const curve of c.curves) d.detail = detailReducer(d.detail!, { type: 'setCurve', stage: s, curve }); // the clicks only, no params
    };
    retrace('silhouette', { curves: [...clicksFor('silhouette').curves, ...clicksFor('silhouette', 'rear').curves], params: {} });
    const sil = solveSilhouette(d, draftToType(d).type);
    if (!sil.ok) throw new Error(sil.errors.join('; '));
    expect(sil.value.rear).toBeDefined();
    d.detail = detailReducer(d.detail!, { type: 'freeze', stage: 'silhouette', frozen: { silhouette: sil.value } });
    retrace('bumper', clicksFor('bumper'));
    const b = solveBumper(d, draftToType(d).type);
    if (!b.ok) throw new Error(b.errors.join('; '));
    expect(b.value.rearCopy).toBe(false);
    d.detail = detailReducer(d.detail!, { type: 'freeze', stage: 'bumper', frozen: { parts: [b.value] } });
    retrace('frontPanel', { curves: clicksFor('frontPanel').curves.filter((c) => !c.id.startsWith('hood')), params: {} });
    const p = solveFrontPanel(d, draftToType(d).type);
    if (!p.ok) throw new Error(p.errors.join('; '));
    expect(p.value.panel).toMatchObject({ rearCopy: false, thickness: 0.006 });
    expect(p.value.panel.curves.map((c) => c.sharp)).toEqual([false, true, false]);
  });

  it('a changed skeleton is reported', () => {
    const d = draftFromType(withDetail(TRUTH), SIDE, FRONT, IMAGES);
    d.detail!.skeletonKey = 'old';
    expect(draftToType(d).warnings.some((w) => w.code === 'detail-skeleton-changed' && w.step === 'check')).toBe(true);
  });

  /** The draft of `t` with its roof line moved to `height` (a skeleton change in the type editor). */
  const withRoof = (t: VehicleType, height: number) => {
    const d = draftFromType(t, SIDE, FRONT, IMAGES);
    d.side.roofV = sideFrame(SIDE, t.specs.length).toPx(0, height)[1];
    return d;
  };

  it('a raised roof re-pins the frozen silhouette to the new cross-section and keeps the draft (C2)', () => {
    const t = withDetail(TRUTH);
    const d = withRoof(t, t.specs.height + 0.05);
    const kept = structuredClone(d.detail);
    const r = draftToType(d);
    expect(r.ok).toBe(true);
    expect(d.detail).toEqual(kept);
    expect(r.warnings.some((w) => w.code === 'detail-skeleton-changed')).toBe(true);
    expect(r.warnings.filter((w) => w.code === 'validation' || w.code === 'rig')).toEqual([]);
    const front = r.type.detail!.silhouette!.front;
    expect(front.sideTop.at(-1)![1]).toBeCloseTo(Math.max(...r.type.crossSection.map((p) => p[1])), 9);
    // only the end values move
    expect(front.sideTop.slice(0, -1)).toEqual(TRUTH_SIL.sideTop.slice(0, -1));
    expect(r.type.detail!.parts).toEqual(TRUTH.parts);
    expect(validateType(r.type).ok).toBe(true);
  });

  it('a lowered roof that the detail no longer fits leaves the detail out of the type, not the draft (C2)', () => {
    const t = withDetail(TRUTH);
    const d = withRoof(t, t.specs.height - 0.4);
    const kept = structuredClone(d.detail);
    const r = draftToType(d);
    expect(r.ok).toBe(true);
    expect(r.type.detail).toBeUndefined();
    expect(d.detail).toEqual(kept);
    expect(r.warnings.filter((w) => w.code === 'validation')).toEqual([]);
    expect(r.warnings.some((w) => w.code === 'detail-skeleton-changed' && /left out/.test(w.message))).toBe(true);
  });

  it('after a skeleton change the part stages solve against the re-pinned silhouette, without refreezing it (R20)', () => {
    const t = withDetail(TRUTH);
    const d = withRoof(t, t.specs.height + 0.05);
    d.detail = { ...d.detail!, photos: photos() };
    d.detail = detailReducer(d.detail, { type: 'unfreeze', stage: 'bumper' });
    for (const curve of clicksFor('bumper').curves) d.detail = detailReducer(d.detail, { type: 'setCurve', stage: 'bumper', curve });
    const type = draftToType(d).type;
    const b = solveBumper(d, type);
    if (!b.ok) throw new Error(b.errors.join('; '));
    expect(d.detail.stages.silhouette!.frozen!.silhouette).toEqual(TRUTH.silhouette);
    d.detail = detailReducer(d.detail, { type: 'freeze', stage: 'bumper', frozen: { parts: [b.value] } });
    d.detail = detailReducer(d.detail, { type: 'unfreeze', stage: 'frontPanel' });
    for (const curve of clicksFor('frontPanel').curves) d.detail = detailReducer(d.detail, { type: 'setCurve', stage: 'frontPanel', curve });
    const p = solveFrontPanel(d, draftToType(d).type);
    if (!p.ok) throw new Error(p.errors.join('; '));
  });

  it('plan 2 photos use the plan 2 calibrations', () => {
    const d = base();
    d.images.front = { key: 'f', width: 1600, height: 1200, name: 'front.png' };
    d.detail = {
      ...newDetailDraft(gvb15g),
      photos: [
        { image: IMAGES.side, source: 'real', calib: { kind: 'plan2', view: 'side' } },
        { image: d.images.front, source: 'gemini', calib: { kind: 'plan2', view: 'front' } },
        { image: { key: 'r', width: 10, height: 10, name: 'r.png' }, source: 'real', calib: { kind: 'plan2', view: 'rear' } },
      ],
    };
    const cams = photoCameras(d, gvb15g);
    const side = cams.get('s'), front = cams.get('f');
    if (!side?.ok || !front?.ok) throw new Error('plan 2 cameras');
    expect(side.camera.kind).toBe('ortho');
    // a point on the centre plane projects to the side calibration's front corner at rail height
    expect(side.camera.project([15, 0, 0])[0]).toBeCloseTo(SIDE.front[0], 6);
    expect(front.camera.kind).toBe('ortho');
    expect(cams.get('r')?.ok).toBe(false); // no rear calibration
  });
});
