import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { presets, type VehicleType } from '@vs/vehicle-type';
import { newDetailDraft, newDraft, skeletonKey, type DetailPhoto, type TypeDraft } from '@vs/type-editor-core';
import { closeDb, exportDraftFile, getImage, importDraftFile, putImage } from '../src/storage';
import { ensureDetail, withPlan2Photos } from '../src/detail/useDetailDraft';
import { photoBadge } from '../src/detail/PhotoStrip';

afterEach(async () => {
  closeDb();
  await new Promise<void>((res, rej) => {
    const r = indexedDB.deleteDatabase('vehicle-splat');
    r.onsuccess = () => res();
    r.onerror = () => rej(r.error);
  });
});

const ref = (key: string) => ({ key, width: 4, height: 3, name: `${key}.png` });
const photo = (key: string, source: DetailPhoto['source'] = 'real'): DetailPhoto => ({ image: ref(key), source, calib: { kind: 'pairs', pairs: [] } });
const fileOf = (draft: TypeDraft, images: Record<string, string>) =>
  new Blob([JSON.stringify({ format: 'vehicle-splat-draft', version: 1, draft, images })]);

function withDetail(d: TypeDraft, photos: DetailPhoto[]): TypeDraft {
  return { ...d, detail: { ...newDetailDraft(presets[0]), photos } };
}

describe('detail draft files', () => {
  it('draft file round-trips detail photo images', async () => {
    const d = withDetail(newDraft('dd1', 'D'), [photo('ph-a'), photo('ph-b', 'gemini')]);
    d.images.side = ref('plan2-side');
    await putImage('plan2-side', new Blob([new Uint8Array([1])], { type: 'image/png' }));
    await putImage('ph-a', new Blob([new Uint8Array([2, 3])], { type: 'image/jpeg' }));
    await putImage('ph-b', new Blob([new Uint8Array([4])], { type: 'image/png' }));
    const file = await exportDraftFile(d);
    expect(Object.keys(JSON.parse(await file.text()).images).sort()).toEqual(['ph-a', 'ph-b', 'plan2-side']);

    closeDb();
    await new Promise<void>((res) => { const r = indexedDB.deleteDatabase('vehicle-splat'); r.onsuccess = () => res(); });
    expect(await importDraftFile(file)).toEqual(d);
    const a = await getImage('ph-a');
    expect(a!.type).toBe('image/jpeg');
    expect([...new Uint8Array(await a!.arrayBuffer())]).toEqual([2, 3]);
    expect(await getImage('ph-b')).toBeDefined();
  });

  it('export names a missing detail image', async () => {
    const d = withDetail(newDraft('dd2', 'D'), [photo('gone')]);
    await expect(exportDraftFile(d)).rejects.toThrow(/gone/);
  });

  it('import rejects a file missing a detail image', async () => {
    const d = withDetail(newDraft('dd3', 'D'), [photo('in-file'), photo('nowhere')]);
    await expect(importDraftFile(fileOf(d, { 'in-file': 'data:image/png;base64,AQID' }))).rejects.toThrow(/nowhere/);
    expect(await getImage('in-file')).toBeUndefined();
  });

  it('a plan 2 draft file without detail still imports', async () => {
    const d = newDraft('dd4', 'D');
    d.images.side = ref('s');
    expect(await importDraftFile(fileOf(d, { s: 'data:image/png;base64,AQID' }))).toEqual(d);
  });
});

describe('ensureDetail', () => {
  const t = presets[0];

  it('plan 2 draft without detail opens and gets a fresh detail', () => {
    const d = newDraft('p2', 'P2');
    const e = ensureDetail(d, t);
    expect(e.detail).toEqual(newDetailDraft(t));
    expect(d.detail).toBeUndefined();
    expect(ensureDetail(e, t)).toBe(e);
  });

  it('a changed skeleton marks every stage with state as needing a check', () => {
    const d = ensureDetail(newDraft('p2', 'P2'), t);
    d.detail!.stages.silhouette = { status: 'frozen', needsCheck: false, curves: {}, params: {} };
    const longer: VehicleType = { ...t, specs: { ...t.specs, length: t.specs.length + 1 } };
    const e = ensureDetail(d, longer);
    expect(e.detail!.skeletonKey).toBe(skeletonKey(longer));
    expect(e.detail!.stages.silhouette).toMatchObject({ status: 'frozen', needsCheck: true });
  });
});

describe('withPlan2Photos', () => {
  it('shows the plan 2 images as plan2 photos without storing them', () => {
    const d = withDetail(newDraft('w', 'W'), [photo('own')]);
    d.images = { side: ref('s'), front: ref('f') };
    const v = withPlan2Photos(d);
    expect(v.detail!.photos.map((p) => [p.image.key, p.calib.kind === 'plan2' ? p.calib.view : 'pairs'])).toEqual([
      ['s', 'side'], ['f', 'front'], ['own', 'pairs'],
    ]);
    expect(d.detail!.photos).toHaveLength(1);
  });

  it('returns the draft itself when there are no plan 2 images', () => {
    const d = withDetail(newDraft('w', 'W'), [photo('own')]);
    expect(withPlan2Photos(d)).toBe(d);
  });

  it('uses the stored real/Gemini choice of a plan 2 image', () => {
    const d = withDetail(newDraft('w', 'W'), []);
    d.images = { side: ref('s'), front: ref('f') };
    d.detail!.plan2Sources = { front: 'gemini' };
    expect(withPlan2Photos(d).detail!.photos.map((p) => p.source)).toEqual(['real', 'gemini']);
  });

  it('skips the rear image when the rear is the same as the front', () => {
    const d = withDetail(newDraft('w', 'W'), []);
    d.images = { side: ref('s'), front: ref('f'), rear: ref('r') };
    d.rearSameAsFront = true;
    expect(withPlan2Photos(d).detail!.photos.map((p) => p.image.key)).toEqual(['s', 'f']);
    d.rearSameAsFront = false;
    expect(withPlan2Photos(d).detail!.photos.map((p) => p.image.key)).toEqual(['s', 'f', 'r']);
  });
});

describe('photoBadge', () => {
  it('counts only placed points that are still skeleton points', () => {
    const ph: DetailPhoto = { image: ref('p'), source: 'real', calib: { kind: 'pairs', pairs: [
      { pointId: 'a', px: [1, 1] }, { pointId: 'gone', px: [2, 2] }, { pointId: 'b', px: [3, 3] },
    ] } };
    expect(photoBadge(ph, { ok: false, error: 'too-few-points' }, new Set(['a', 'b', 'c'])).text).toBe('2/6 points');
  });
});
