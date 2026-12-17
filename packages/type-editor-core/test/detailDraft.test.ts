import { describe, expect, it } from 'vitest';
import type { VehicleType } from '@vs/vehicle-type';
import {
  detailReducer, newDetailDraft, skeletonKey, stageEditable, STAGE_TEMPLATE, STAGE_TEMPLATES, templateFor,
  type DetailAction, type DetailDraft, type StageId, type TracedCurve,
} from '../src/index';

const type = {
  specs: { length: 10, width: 2.4, height: 3 }, crossSection: [[0, 0], [1, 1]], jointGap: 0,
  sections: [{ length: 10, doors: [], runningGear: [] }],
} as unknown as VehicleType;
const curve = (id: string, photo = 'a'): TracedCurve => ({
  id, constraint: { kind: 'plane', normal: [0, 0, 1], offset: 0 },
  points: [{ obs: [{ photo, px: [1, 2] }] }, { obs: [{ photo: 'b', px: [3, 4] }] }], sharp: [], closed: false,
});
const fr = { parts: [] };
const all = (): DetailDraft => {
  let d = newDetailDraft(type);
  for (const s of ['silhouette', 'bumper', 'frontPanel'] as StageId[]) {
    d = detailReducer(d, { type: 'setCurve', stage: s, curve: curve('c') });
    d = detailReducer(d, { type: 'freeze', stage: s, frozen: fr });
  }
  return d;
};

describe('detail draft', () => {
  it('only enabled stages in order are editable', () => {
    let d = newDetailDraft(type);
    expect(stageEditable(d, 'silhouette')).toBe(true);
    expect(stageEditable(d, 'bumper')).toBe(false);
    d = detailReducer(d, { type: 'freeze', stage: 'silhouette', frozen: fr });
    expect(stageEditable(d, 'bumper')).toBe(true);
    expect(stageEditable(d, 'silhouette')).toBe(false);
    expect(stageEditable(d, 'headlamps')).toBe(false);
    d = all();
    expect(stageEditable(d, 'headlamps')).toBe(false);
  });
  it('edits to a frozen stage are ignored', () => {
    const d = all();
    expect(detailReducer(d, { type: 'setCurve', stage: 'silhouette', curve: curve('x') })).toEqual(d);
    expect(detailReducer(d, { type: 'setParam', stage: 'bumper', key: 'k', value: 1 })).toEqual(d);
  });
  it('unfreezing flags later frozen stages and keeps their data', () => {
    const d = all();
    const u = detailReducer(d, { type: 'unfreeze', stage: 'silhouette' });
    for (const s of ['bumper', 'frontPanel'] as StageId[]) {
      expect(u.stages[s]!.needsCheck).toBe(true);
      expect(u.stages[s]!.frozen).toEqual(d.stages[s]!.frozen);
      expect(u.stages[s]!.status).toBe('frozen');
    }
    expect(u.stages.silhouette!.status).toBe('inProgress');
  });
  it('acknowledge clears needsCheck', () => {
    const u = detailReducer(all(), { type: 'unfreeze', stage: 'silhouette' });
    expect(detailReducer(u, { type: 'acknowledge', stage: 'bumper' }).stages.bumper!.needsCheck).toBe(false);
  });
  it('a skeleton change flags every stage with state', () => {
    const d = all();
    const same = detailReducer(d, { type: 'syncSkeleton', key: d.skeletonKey });
    expect(same).toEqual(d);
    const c = detailReducer(d, { type: 'syncSkeleton', key: 'other' });
    expect(c.skeletonKey).toBe('other');
    for (const s of ['silhouette', 'bumper', 'frontPanel'] as StageId[]) expect(c.stages[s]!.needsCheck).toBe(true);
    expect(c.stages.headlamps).toBeUndefined();
  });
  it('removing a photo removes its observations', () => {
    let d = newDetailDraft(type);
    d = detailReducer(d, { type: 'addPhoto', photo: { image: { key: 'a', width: 1, height: 1, name: 'a' }, source: 'real', calib: { kind: 'pairs', pairs: [] } } });
    d = detailReducer(d, { type: 'setCurve', stage: 'silhouette', curve: curve('c') });
    d = detailReducer(d, { type: 'removePhoto', key: 'a' });
    expect(d.photos).toEqual([]);
    expect(d.stages.silhouette!.curves.c.points).toEqual([{ obs: [] }, { obs: [{ photo: 'b', px: [3, 4] }] }]);
  });
  it('skeletonKey is stable and sensitive', () => {
    expect(skeletonKey(type)).toBe(skeletonKey(JSON.parse(JSON.stringify(type))));
    expect(skeletonKey({ ...type, jointGap: 1 })).not.toBe(skeletonKey(type));
  });
  it('unfreeze keeps frozen data of a seeded stage', () => {
    const X = { parts: [{ id: 'p' } as never] };
    const d: DetailDraft = { photos: [], skeletonKey: 'k', stages: { silhouette: { status: 'frozen', needsCheck: false, curves: {}, params: {}, frozen: X } } };
    const u = detailReducer(d, { type: 'unfreeze', stage: 'silhouette' });
    expect(u.stages.silhouette!.frozen).toEqual(X);
    expect(u.stages.silhouette!.status).toBe('inProgress');
  });
  it('unfreeze leaves later curves unchanged', () => {
    const d = all();
    const u = detailReducer(d, { type: 'unfreeze', stage: 'silhouette' });
    expect(u.stages.bumper!.curves).toEqual(d.stages.bumper!.curves);
    expect(u.stages.frontPanel!.curves).toEqual(d.stages.frontPanel!.curves);
  });
  it('non-editable stages return the same reference', () => {
    const d = newDetailDraft(type);
    expect(detailReducer(d, { type: 'setCurve', stage: 'headlamps', curve: curve('x') })).toBe(d);
    expect(detailReducer(d, { type: 'setCurve', stage: 'bumper', curve: curve('x') })).toBe(d);
    expect(detailReducer(d, { type: 'freeze', stage: 'bumper', frozen: fr })).toBe(d);
    expect(detailReducer(d, { type: 'unfreeze', stage: 'silhouette' })).toBe(d);
  });
  it('first edit sets inProgress; removeCurve works', () => {
    let d = newDetailDraft(type);
    d = detailReducer(d, { type: 'setCurve', stage: 'silhouette', curve: curve('c') });
    expect(d.stages.silhouette!.status).toBe('inProgress');
    d = detailReducer(d, { type: 'removeCurve', stage: 'silhouette', id: 'c' });
    expect(d.stages.silhouette!.curves).toEqual({});
    const e = detailReducer(newDetailDraft(type), { type: 'setParam', stage: 'silhouette', key: 'k', value: true });
    expect(e.stages.silhouette!.status).toBe('inProgress');
    expect(e.stages.silhouette!.params).toEqual({ k: true });
  });
  it('photos: addPhoto replaces same key, setCalibPair sets and clears', () => {
    const img = { key: 'a', width: 1, height: 1, name: 'a' };
    let d = newDetailDraft(type);
    d = detailReducer(d, { type: 'addPhoto', photo: { image: img, source: 'real', calib: { kind: 'pairs', pairs: [] } } });
    d = detailReducer(d, { type: 'addPhoto', photo: { image: img, source: 'gemini', calib: { kind: 'pairs', pairs: [] } } });
    expect(d.photos.map((p) => p.source)).toEqual(['gemini']);
    d = detailReducer(d, { type: 'setCalibPair', key: 'a', pointId: 'p1', px: [5, 6] });
    expect(d.photos[0].calib).toEqual({ kind: 'pairs', pairs: [{ pointId: 'p1', px: [5, 6] }] });
    d = detailReducer(d, { type: 'setCalibPair', key: 'a', pointId: 'p1', px: null });
    expect(d.photos[0].calib).toEqual({ kind: 'pairs', pairs: [] });
  });
  it('never mutates its input', () => {
    const d = all();
    d.photos.push({ image: { key: 'a', width: 1, height: 1, name: 'a' }, source: 'real', calib: { kind: 'pairs', pairs: [] } });
    const before = structuredClone(d);
    const actions: DetailAction[] = [
      { type: 'removePhoto', key: 'a' }, { type: 'unfreeze', stage: 'silhouette' },
      { type: 'syncSkeleton', key: 'z' }, { type: 'setCalibPair', key: 'a', pointId: 'p', px: [1, 1] },
      { type: 'acknowledge', stage: 'bumper' },
    ];
    for (const a of actions) detailReducer(d, a);
    expect(d).toEqual(before);
  });
});

describe('stage templates', () => {
  it('templateFor returns the tram template, the existing STAGE_TEMPLATE order', () => {
    expect(STAGE_TEMPLATES.tram).toBe(STAGE_TEMPLATE);
    expect(templateFor(type)).toEqual([
      'silhouette', 'bumper', 'frontPanel', 'headlamps', 'windscreen', 'corners',
      'sidePanels', 'doors', 'roof', 'rear', 'interior',
    ]);
  });
});

describe('plan 2 photo sources', () => {
  it('setPlan2Source stores the source; real is the default', () => {
    const d = newDetailDraft(type);
    expect(detailReducer(d, { type: 'setPlan2Source', view: 'side', source: 'real' })).toBe(d);
    const g = detailReducer(d, { type: 'setPlan2Source', view: 'side', source: 'gemini' });
    expect(g.plan2Sources).toEqual({ side: 'gemini' });
    expect(d.plan2Sources).toBeUndefined();
    expect(detailReducer(g, { type: 'setPlan2Source', view: 'front', source: 'gemini' }).plan2Sources).toEqual({ side: 'gemini', front: 'gemini' });
    expect(detailReducer(g, { type: 'setPlan2Source', view: 'side', source: 'real' }).plan2Sources).toEqual({ side: 'real' });
  });
});

describe('clearing a param', () => {
  it('clearParam removes the key so the default applies again; absent or not editable returns the same reference', () => {
    const d = detailReducer(newDetailDraft(type), { type: 'setParam', stage: 'silhouette', key: 'start', value: 1.2 });
    const e = detailReducer(d, { type: 'clearParam', stage: 'silhouette', key: 'start' });
    expect(e.stages.silhouette?.params).toEqual({});
    expect('start' in e.stages.silhouette!.params).toBe(false);
    expect(d.stages.silhouette?.params).toEqual({ start: 1.2 });
    expect(detailReducer(e, { type: 'clearParam', stage: 'silhouette', key: 'start' })).toBe(e);
    const f = all();
    expect(detailReducer(f, { type: 'clearParam', stage: 'bumper', key: 'k' })).toBe(f);
  });
});
