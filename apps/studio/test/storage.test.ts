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
    await expect(saveType(bad)).rejects.toThrow();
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
