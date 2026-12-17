import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { presets } from '@vs/vehicle-type';
import { newDraft } from '@vs/type-editor-core';
import {
  closeDb, deleteType, exportDraftFile, getImage, importDraftFile, listDrafts, listTypes,
  loadDraft, putImage, saveDraft, saveType, typeFileBlob,
} from '../src/storage';

afterEach(async () => {
  closeDb();
  await new Promise<void>((res, rej) => {
    const r = indexedDB.deleteDatabase('vehicle-splat');
    r.onsuccess = () => res();
    r.onerror = () => rej(r.error);
  });
});

async function bytesOf(b: Blob): Promise<Uint8Array> {
  return new Uint8Array(await b.arrayBuffer());
}

describe('storage', () => {
  it('exportDraftFile throws naming missing images', async () => {
    const d = newDraft('m1', 'M');
    d.images.side = { key: 'gone-side', width: 1, height: 1, name: 's' };
    d.images.front = { key: 'gone-front', width: 1, height: 1, name: 'f' };
    await expect(exportDraftFile(d)).rejects.toThrow(/gone-side.*gone-front/);
  });

  it('importDraftFile rejects missing images and writes nothing', async () => {
    const d = newDraft('m2', 'M');
    d.images.side = { key: 'in-file', width: 1, height: 1, name: 's' };
    d.images.front = { key: 'nowhere', width: 1, height: 1, name: 'f' };
    const file = new Blob([JSON.stringify({ format: 'vehicle-splat-draft', version: 1, draft: d, images: { 'in-file': 'data:image/png;base64,AQID' } })]);
    await expect(importDraftFile(file)).rejects.toThrow(/nowhere/);
    expect(await getImage('in-file')).toBeUndefined();
  });

  it('importDraftFile accepts keys already stored', async () => {
    await putImage('have', new Blob([new Uint8Array([7])], { type: 'image/png' }));
    const d = newDraft('m3', 'M');
    d.images.side = { key: 'have', width: 1, height: 1, name: 's' };
    const file = new Blob([JSON.stringify({ format: 'vehicle-splat-draft', version: 1, draft: d, images: {} })]);
    expect(await importDraftFile(file)).toEqual(d);
  });

  it('importDraftFile is atomic: a malformed data URL leaves the db untouched', async () => {
    const d = newDraft('m4', 'M');
    const file = new Blob([JSON.stringify({ format: 'vehicle-splat-draft', version: 1, draft: d, images: { good: 'data:image/png;base64,AQID', bad: 'nonsense' } })]);
    await expect(importDraftFile(file)).rejects.toThrow(/image data/);
    expect(await getImage('good')).toBeUndefined();
  });

  it('importDraftFile validates draft id and images', async () => {
    const mk = (draft: unknown) => new Blob([JSON.stringify({ format: 'vehicle-splat-draft', version: 1, draft, images: {} })]);
    await expect(importDraftFile(mk({ ...newDraft('', 'x') }))).rejects.toThrow(/draft\.id/);
    await expect(importDraftFile(mk({ id: 'a' }))).rejects.toThrow(/draft\.images/);
  });

  it('draft and images survive save/load', async () => {
    const d = newDraft('d1', 'Draft one');
    d.images.side = { key: 'k-side', width: 10, height: 5, name: 'side.png' };
    await saveDraft(d);
    await putImage('k-side', new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }));
    expect(await loadDraft('d1')).toEqual(d);
    expect(await loadDraft('nope')).toBeUndefined();
    const img = await getImage('k-side');
    expect(img!.type).toBe('image/png');
    expect([...(await bytesOf(img!))]).toEqual([1, 2, 3]);
    expect(await getImage('missing')).toBeUndefined();
    expect(await listDrafts()).toEqual([{ id: 'd1', name: 'Draft one', updated: d.updated }]);
  });

  it('export/import draft file round-trips images byte-exact', async () => {
    const big = new Uint8Array(3 * 1024 * 1024);
    for (let i = 0; i < big.length; i += 65536) crypto.getRandomValues(big.subarray(i, i + 65536));
    const d = newDraft('d2', 'Two');
    d.images.side = { key: 'big', width: 1, height: 1, name: 'big.png' };
    await putImage('big', new Blob([big], { type: 'image/png' }));
    await putImage('unrelated', new Blob([new Uint8Array([9])], { type: 'image/png' }));
    const file = await exportDraftFile(d);
    const parsed = JSON.parse(await file.text());
    expect(parsed.format).toBe('vehicle-splat-draft');
    expect(parsed.version).toBe(1);
    expect(Object.keys(parsed.images)).toEqual(['big']);

    closeDb();
    await new Promise<void>((res) => { const r = indexedDB.deleteDatabase('vehicle-splat'); r.onsuccess = () => res(); });
    const back = await importDraftFile(file);
    expect(back).toEqual(d);
    const img = await getImage('big');
    expect(img!.type).toBe('image/png');
    expect(Buffer.compare(await bytesOf(img!), big)).toBe(0);
  });

  it('importDraftFile rejects other formats', async () => {
    await expect(importDraftFile(new Blob([JSON.stringify({ format: 'x' })]))).rejects.toThrow(/vehicle-splat-draft/);
    await expect(importDraftFile(new Blob(['not json']))).rejects.toThrow();
  });

  it('saveType rejects invalid type', async () => {
    const bad = { ...presets[0], sections: [] } as typeof presets[0];
    await expect(saveType(bad)).rejects.toThrow(/Invalid vehicle type: .*sections/);
    expect(await listTypes()).toEqual([]);
  });

  it('listTypes returns saved types', async () => {
    const a = { ...presets[0], id: 'custom-a', name: 'A' };
    await saveType(a);
    const b = { ...presets[0], id: 'custom-b', name: 'B' };
    await saveType(b);
    const ids = (await listTypes()).map((t) => t.id).sort();
    expect(ids).toEqual(['custom-a', 'custom-b']);
    await deleteType('custom-a');
    expect((await listTypes()).map((t) => t.id)).toEqual(['custom-b']);
  });

  it('typeFileBlob is the type JSON', async () => {
    expect(JSON.parse(await typeFileBlob(presets[0]).text())).toEqual(presets[0]);
  });
});
