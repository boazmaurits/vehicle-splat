// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import { endRegionStart, gvb15g, type Vec3 } from '@vs/vehicle-type';
import {
  detailReducer, draftFromType, draftToType, endX, newDetailDraft, skeletonPoints,
  type DetailDraft, type DetailPhoto, type FrontCalib, type ImageRef, type Px, type SideCalib, type StageState, type TracedCurve, type TypeDraft,
} from '@vs/type-editor-core';
import { curveGuides, freezeGate, stageType, suggestStatus, SUGGEST_UNAVAILABLE } from '../src/detail/stageView';
import { useSegmenter } from '../src/detail/useSegmenter';

// ---- a synthetic pinhole photo (square pixels, principal point at the centre), as the solver models it ----
type V = Vec3;
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V): V => { const n = Math.hypot(...a); return [a[0] / n, a[1] / n, a[2] / n]; };
function lookAt(eye: V, target: V, f: number, image: ImageRef) {
  const zc = unit(sub(target, eye));
  const xc = unit(cross(zc, [0, 1, 0]));
  const yc = cross(zc, xc);
  return {
    image,
    project(p: V): Px {
      const q = sub(p, eye);
      const z = dot(zc, q);
      return [image.width / 2 + (f * dot(xc, q)) / z, image.height / 2 + (f * dot(yc, q)) / z];
    },
  };
}
const img = (key: string): ImageRef => ({ key, width: 2720, height: 1530, name: `${key}.png` });
const CAMS = {
  q34: lookAt([24, 2, 9], [8, 1.6, 0], 1800, img('q34')),
  front: lookAt([30, 8, 0.5], [5, 1.5, 0], 2400, img('front')),
};

// ---- a draft that derives (with a plan 2 side image), its type, and two calibrated photos ----
const SIDE: SideCalib = { front: [52, 966], rear: [2530, 966], rail: [[400, 966], [2100, 966]] };
const FRONT: FrontCalib = { left: [200, 1000], right: [1400, 1000], rail: [[200, 1000], [1400, 1000]] };
const BASE = draftFromType(gvb15g, SIDE, FRONT, { side: { key: 's', width: 2576, height: 1200, name: 'side.png' } });
const TYPE = draftToType(BASE).type;
const XF = endX(TYPE, 'front');
const START = endRegionStart(TYPE, 0)!;

const photos = (): DetailPhoto[] =>
  (Object.keys(CAMS) as (keyof typeof CAMS)[]).map((k) => ({
    image: CAMS[k].image,
    source: 'real',
    calib: { kind: 'pairs', pairs: skeletonPoints(TYPE, false).map((s) => ({ pointId: s.id, px: CAMS[k].project(s.p) })) },
  }));

/** World points of the silhouette curves of a plausible 15G nose (end-local d, y, z). */
const dyz = (d: number, y: number, z: number): V => [XF - d, y, z];
const WORLD: Record<string, V[]> = {
  sideTop: [[0, 3.2], [0.5, 3.42], [1.2, 3.55], [START, 3.6]].map(([d, y]) => dyz(d, y, 0)),
  sideBottom: [[0, 0.32], [0.9, 0.27], [START, 0.25]].map(([d, y]) => dyz(d, y, 0)),
  'plan@0': [[0, 0.7], [0.3, 0.95], [0.9, 1.13], [START, 1.2]].map(([d, z]) => dyz(d, 1.0, z)),
  endOutline: TYPE.crossSection.map(([z, y]) => dyz(0, y, z * 0.7)),
};

/** A curve clicked on the q34 photo only. */
const traced = (id: string): TracedCurve => ({
  id,
  constraint: id === 'plan@0' ? { kind: 'plane', normal: [0, 1, 0], offset: 1 } : id === 'endOutline' ? { kind: 'plane', normal: [1, 0, 0], offset: XF } : { kind: 'plane', normal: [0, 0, 1], offset: 0 },
  points: WORLD[id].map((p) => ({ obs: [{ photo: 'q34', px: CAMS.q34.project(p) }] })),
  sharp: [],
  closed: false,
});

function silStage(ids = Object.keys(WORLD)): StageState {
  return { status: 'inProgress', needsCheck: false, curves: Object.fromEntries(ids.map((id) => [id, traced(id)])), params: { planY_0: 1.0 } };
}
function draftWith(stages: DetailDraft['stages']): TypeDraft {
  return { ...structuredClone(BASE), detail: { ...newDetailDraft(TYPE), photos: photos(), stages } };
}

describe('stage view', () => {
  it('freeze gate names the missing curve', () => {
    const all = draftWith({ silhouette: silStage() });
    expect(freezeGate('silhouette', all, TYPE)).toEqual({ enabled: true });
    const g = freezeGate('silhouette', draftWith({ silhouette: silStage(['sideBottom', 'plan@0', 'endOutline']) }), TYPE);
    expect(g.enabled).toBe(false);
    expect(g.reason).toContain('sideTop');
  });

  it('freeze gate is closed while an earlier stage is unfrozen', () => {
    const bumper: StageState = { status: 'inProgress', needsCheck: false, curves: {}, params: {} };
    const g = freezeGate('bumper', draftWith({ silhouette: silStage(), bumper }), TYPE);
    expect(g.enabled).toBe(false);
    expect(g.reason).toBe('Freeze the Silhouette first.');
    // and a frozen stage cannot be frozen again
    const frozen = { ...silStage(), status: 'frozen' as const };
    expect(freezeGate('silhouette', draftWith({ silhouette: frozen }), TYPE).enabled).toBe(false);
  });

  it("curve guides show other photos' points reprojected", () => {
    const d = draftWith({ silhouette: silStage(['sideTop']) });
    // on the photo it was clicked on: the clicks, solid
    const own = curveGuides('silhouette', d, 'q34', TYPE);
    expect(own).toHaveLength(1);
    expect(own[0]).toMatchObject({ curveId: 'sideTop', dashed: false, indices: [0, 1, 2, 3] });
    expect(own[0].points).toEqual(d.detail!.stages.silhouette!.curves.sideTop.points.map((p) => p.obs[0].px));
    // on another photo: the solved points projected with that photo's camera, dashed
    const other = curveGuides('silhouette', d, 'front', TYPE);
    expect(other).toHaveLength(1);
    expect(other[0]).toMatchObject({ curveId: 'sideTop', dashed: true, indices: [0, 1, 2, 3] });
    other[0].points.forEach((px, k) => {
      const want = CAMS.front.project(WORLD.sideTop[k]);
      expect(Math.hypot(px[0] - want[0], px[1] - want[1])).toBeLessThan(0.5);
    });
    // a photo without a camera shows only its own clicks (none here)
    expect(curveGuides('silhouette', d, 'nope', TYPE)).toEqual([]);
  });

  it('stageType includes the in-progress stage but derive does not', () => {
    const d = draftWith({ silhouette: silStage() });
    expect(draftToType(d).type.detail).toBeUndefined();
    const t = stageType('silhouette', d, TYPE);
    expect(t.detail?.silhouette?.front.start).toBeCloseTo(START, 9);
    expect(t.detail?.parts).toEqual([]);
    // the input type is not touched, and a stage that does not solve leaves the type as it is
    expect(TYPE.detail).toBeUndefined();
    expect(stageType('silhouette', draftWith({ silhouette: silStage(['sideTop']) }), TYPE)).toBe(TYPE);
  });

  it('suggest failure leaves tracing usable', async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    let api!: ReturnType<typeof useSegmenter>;
    function C() {
      api = useSegmenter({ createWorker: () => { throw new Error('offline'); } });
      return null;
    }
    const root = createRoot(document.createElement('div'));
    await act(async () => root.render(createElement(C)));
    let r: Px[] | null | undefined;
    await act(async () => { r = await api.suggest(new Blob(['x']), [5, 5]); });
    expect(r).toBeNull();
    expect(api.state.status).toBe('error');
    expect(suggestStatus(api.state)).toEqual({ enabled: false, message: SUGGEST_UNAVAILABLE });
    expect(SUGGEST_UNAVAILABLE).toBe('Suggestions unavailable — trace by hand');
    // the reducer still takes traced points
    const detail = draftWith({}).detail!;
    const next = detailReducer(detail, { type: 'setCurve', stage: 'silhouette', curve: traced('sideTop') });
    expect(next.stages.silhouette?.curves.sideTop.points).toHaveLength(4);
    expect(next.stages.silhouette?.status).toBe('inProgress');
    act(() => root.unmount());
  });
});
