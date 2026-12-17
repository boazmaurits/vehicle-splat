import { validateType, type VehicleType } from '@vs/vehicle-type';
import type { TypeDraft } from '@vs/type-editor-core';

const DB_NAME = 'vehicle-splat';
const DRAFT_FORMAT = 'vehicle-splat-draft';

/** Images are stored as plain bytes (not Blob) so structured clone works everywhere; Blob only at the API edge. */
interface ImageRecord { type: string; bytes: ArrayBuffer }

let dbPromise: Promise<IDBDatabase> | undefined;

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((res, rej) => {
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((res, rej) => {
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
    tx.onabort = () => rej(tx.error ?? new Error('transaction aborted'));
  });
}

function openDb(): Promise<IDBDatabase> {
  dbPromise ??= new Promise<IDBDatabase>((res, rej) => {
    const r = indexedDB.open(DB_NAME, 1);
    r.onupgradeneeded = () => {
      const db = r.result;
      db.createObjectStore('drafts', { keyPath: 'id' });
      db.createObjectStore('images');
      db.createObjectStore('types', { keyPath: 'id' });
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  dbPromise.catch(() => { dbPromise = undefined; });
  return dbPromise;
}

/** Close the connection (tests; lets deleteDatabase proceed). */
export function closeDb(): void {
  const p = dbPromise;
  dbPromise = undefined;
  p?.then((db) => db.close(), () => {});
}

async function put(store: string, value: unknown, key?: string): Promise<void> {
  const tx = (await openDb()).transaction(store, 'readwrite');
  tx.objectStore(store).put(value, key);
  await done(tx);
}

async function get<T>(store: string, key: string): Promise<T | undefined> {
  return req((await openDb()).transaction(store).objectStore(store).get(key));
}

async function all<T>(store: string): Promise<T[]> {
  return req((await openDb()).transaction(store).objectStore(store).getAll());
}

export const saveDraft = (d: TypeDraft): Promise<void> => put('drafts', d);
export const loadDraft = (id: string): Promise<TypeDraft | undefined> => get<TypeDraft>('drafts', id);

export async function listDrafts(): Promise<{ id: string; name: string; updated: number }[]> {
  return (await all<TypeDraft>('drafts')).map((d) => ({ id: d.id, name: d.name, updated: d.updated }));
}

function readBytes(b: Blob): Promise<ArrayBuffer> {
  if (typeof b.arrayBuffer === 'function') return b.arrayBuffer();
  return new Promise((res, rej) => {
    const fr = new FileReader();
    fr.onload = () => res(fr.result as ArrayBuffer);
    fr.onerror = () => rej(fr.error);
    fr.readAsArrayBuffer(b);
  });
}

async function readText(b: Blob): Promise<string> {
  return new TextDecoder().decode(await readBytes(b));
}

export async function putImage(key: string, blob: Blob): Promise<void> {
  const rec: ImageRecord = { type: blob.type, bytes: await readBytes(blob) };
  await put('images', rec, key);
}

export async function getImage(key: string): Promise<Blob | undefined> {
  const rec = await get<ImageRecord>('images', key);
  return rec && new Blob([rec.bytes], { type: rec.type });
}

export async function saveType(t: VehicleType): Promise<void> {
  const r = validateType(t);
  if (!r.ok) throw new Error(`Invalid vehicle type: ${r.issues.map((i) => `${i.path}: ${i.message}`).join('; ')}`);
  await put('types', r.type);
}

export const listTypes = (): Promise<VehicleType[]> => all<VehicleType>('types');

export async function deleteType(id: string): Promise<void> {
  const tx = (await openDb()).transaction('types', 'readwrite');
  tx.objectStore('types').delete(id);
  await done(tx);
}

function toDataUrl(rec: ImageRecord): string {
  const u8 = new Uint8Array(rec.bytes);
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
  return `data:${rec.type};base64,${btoa(s)}`;
}

function fromDataUrl(url: string): ImageRecord {
  const m = /^data:([^;,]*);base64,(.*)$/s.exec(url);
  if (!m) throw new Error('Invalid image data in draft file');
  const bin = atob(m[2]);
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return { type: m[1], bytes: u8.buffer };
}

/** Every stored image a draft refers to: the plan 2 images and the detail photos, each once. */
function draftImageKeys(d: TypeDraft): string[] {
  const refs = [...Object.values(d.images), ...(Array.isArray(d.detail?.photos) ? d.detail.photos.map((p) => p?.image) : [])];
  return [...new Set(refs.map((r) => r?.key).filter((k): k is string => typeof k === 'string'))];
}

export async function exportDraftFile(d: TypeDraft): Promise<Blob> {
  const images: Record<string, string> = {};
  const missing: string[] = [];
  for (const key of draftImageKeys(d)) {
    const rec = await get<ImageRecord>('images', key);
    if (rec) images[key] = toDataUrl(rec);
    else missing.push(key);
  }
  if (missing.length) throw new Error(`Cannot export draft: missing stored images: ${missing.join(', ')}`);
  return new Blob([JSON.stringify({ format: DRAFT_FORMAT, version: 1, draft: d, images })], { type: 'application/json' });
}

export async function importDraftFile(f: Blob): Promise<TypeDraft> {
  let parsed: { format?: unknown; version?: unknown; draft?: TypeDraft; images?: Record<string, string> };
  try {
    parsed = JSON.parse(await readText(f));
  } catch {
    throw new Error('Not a vehicle-splat draft file (invalid JSON)');
  }
  if (!parsed || parsed.format !== DRAFT_FORMAT || parsed.version !== 1 || !parsed.draft) {
    throw new Error(`Not a vehicle-splat draft file (expected format "${DRAFT_FORMAT}" version 1)`);
  }
  const draft = parsed.draft;
  if (typeof draft.id !== 'string' || !draft.id) throw new Error('Invalid draft file: draft.id must be a non-empty string');
  if (!draft.images || typeof draft.images !== 'object') throw new Error('Invalid draft file: draft.images must be an object');
  const files = parsed.images ?? {};
  if (typeof files !== 'object') throw new Error('Invalid draft file: images must be an object');
  // Decode everything before touching the database.
  const decoded = Object.entries(files).map(([key, url]) => [key, fromDataUrl(url)] as const);
  const refKeys = draftImageKeys(draft);

  const tx = (await openDb()).transaction('images', 'readwrite');
  const store = tx.objectStore('images');
  const finished = done(tx);
  finished.catch(() => {});
  try {
    const missing: string[] = [];
    for (const k of refKeys) {
      if (k in files) continue;
      if ((await req(store.count(k))) === 0) missing.push(k);
    }
    if (missing.length) throw new Error(`Invalid draft file: missing images: ${missing.join(', ')}`);
    for (const [key, rec] of decoded) store.put(rec, key);
  } catch (e) {
    try { tx.abort(); } catch { /* already finished */ }
    throw e;
  }
  await finished;
  return draft;
}

export function typeFileBlob(t: VehicleType): Blob {
  return new Blob([JSON.stringify(t, null, 2)], { type: 'application/json' });
}
