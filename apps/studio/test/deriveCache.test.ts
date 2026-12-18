import { describe, expect, it, vi } from 'vitest';
import { gvb15g } from '@vs/vehicle-type';
import { detailReducer, draftFromType, newDetailDraft, sameForDerive, type FrontCalib, type SideCalib, type TypeDraft } from '@vs/type-editor-core';
import { deriveCache, deriveSafe } from '../src/editor/useDraft';

const SIDE: SideCalib = { front: [52, 966], rear: [2530, 966], rail: [[400, 966], [2100, 966]] };
const FRONT: FrontCalib = { left: [200, 1000], right: [1400, 1000], rail: [[200, 1000], [1400, 1000]] };
const photo = { image: { key: 'p', width: 100, height: 100, name: 'p.png' }, source: 'real' as const, calib: { kind: 'pairs' as const, pairs: [] } };
const curve = { id: 'sideTop', constraint: { kind: 'plane' as const, normal: [0, 0, 1] as [number, number, number], offset: 0 }, points: [{ obs: [{ photo: 'p', px: [1, 2] as [number, number] }] }], sharp: [], closed: false };

const act = (d: TypeDraft, a: Parameters<typeof detailReducer>[1]): TypeDraft => ({ ...d, detail: detailReducer(d.detail!, a) });
/** A draft with a photo and a silhouette stage in progress (a stage's presence does reach derive). */
function draft(): TypeDraft {
  const d = draftFromType(gvb15g, SIDE, FRONT, {});
  return act({ ...d, detail: { ...newDetailDraft(gvb15g), photos: [photo] } }, { type: 'setCurve', stage: 'silhouette', curve });
}

describe('derive memo (I2)', () => {
  it('photo calibration and traced clicks do not reach derive; frozen data, flags and the skeleton do', () => {
    const d0 = draft();
    const calib = act(d0, { type: 'setCalibPair', key: 'p', pointId: 'rail-0', px: [5, 6] });
    const traced = act(calib, { type: 'setCurve', stage: 'silhouette', curve: { ...curve, points: [...curve.points, ...curve.points] } });
    const param = act(traced, { type: 'setParam', stage: 'silhouette', key: 'start', value: 2 });
    for (const d of [calib, traced, param]) expect(sameForDerive(d0, d)).toBe(true);
    const frozen = act(param, { type: 'freeze', stage: 'silhouette', frozen: { silhouette: undefined } });
    expect(sameForDerive(param, frozen)).toBe(false);
    expect(sameForDerive(frozen, act(frozen, { type: 'syncSkeleton', key: 'other' }))).toBe(false);
    expect(sameForDerive(d0, { ...d0, rearSameAsFront: !d0.rearSameAsFront })).toBe(false);
    expect(sameForDerive(d0, { ...d0, detail: undefined })).toBe(false);
    // the first stage to appear replaces a passed-through base detail
    expect(sameForDerive(d0, { ...d0, detail: { ...d0.detail!, stages: {} } })).toBe(false);
  });

  it('deriveCache re-runs derive only when its input changes', () => {
    const spy = vi.fn(deriveSafe);
    const derive = deriveCache(spy);
    const d0 = draft();
    const first = derive(d0);
    const calib = act(d0, { type: 'setCalibPair', key: 'p', pointId: 'rail-0', px: [5, 6] });
    expect(derive(calib)).toBe(first);
    expect(derive(act(calib, { type: 'setCurve', stage: 'silhouette', curve: { ...curve, id: 'sideBottom' } }))).toBe(first);
    expect(spy).toHaveBeenCalledTimes(1);
    derive({ ...d0, name: 'renamed' });
    expect(spy).toHaveBeenCalledTimes(2);
  });
});
