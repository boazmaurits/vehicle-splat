import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { draftToType, sameForDerive, type TypeDraft, type Warning } from '@vs/type-editor-core';
import type { VehicleType } from '@vs/vehicle-type';
import { loadDraft, saveDraft } from '../storage';
import { editorReducer, type EditorAction } from './editorState';

export const AUTOSAVE_MS = 300;

export interface Derived { type?: VehicleType; warnings: Warning[]; ok: boolean }

/** `draftToType` that never throws: a failure becomes a check-step warning. */
export function deriveSafe(d: TypeDraft): Derived {
  try {
    return draftToType(d);
  } catch (e) {
    return { warnings: [{ code: 'validation', step: 'check', message: `Could not build the type: ${e instanceof Error ? e.message : String(e)}` }], ok: false };
  }
}

/**
 * `derive` memoised on what it reads (`sameForDerive`): the last result is returned again while only detail photos,
 * traced curves, params or stage status changed, so calibrating and tracing never re-derive the full rig.
 */
export function deriveCache(derive: (d: TypeDraft) => Derived = deriveSafe): (d: TypeDraft) => Derived {
  let last: { d: TypeDraft; out: Derived } | undefined;
  return (d) => {
    if (last && sameForDerive(last.d, d)) return last.out;
    last = { d, out: derive(d) };
    return last.out;
  };
}

/**
 * The draft with the given id, loaded from IndexedDB. Every change is autosaved after a 300 ms
 * debounce (and flushed when the id changes or the editor unmounts); `derived` is `draftToType`
 * of the current draft, memoised (`deriveCache`).
 */
export function useDraft(id: string | null) {
  const [draft, setDraft] = useState<TypeDraft | null>(null);
  const [loading, setLoading] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const loaded = useRef<TypeDraft | null>(null);
  const pending = useRef<TypeDraft | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const flush = useCallback(() => {
    clearTimeout(timer.current);
    const d = pending.current;
    pending.current = null;
    if (!d) return;
    saveDraft({ ...d, updated: Date.now() }).then(
      () => setSaveError(null),
      (e) => setSaveError(e instanceof Error ? e.message : String(e)),
    );
  }, []);

  useEffect(() => {
    setDraft(null);
    loaded.current = null;
    if (!id) return;
    let live = true;
    setLoading(true);
    loadDraft(id).then(
      (d) => {
        if (!live) return;
        loaded.current = d ?? null;
        setDraft(d ?? null);
        setLoading(false);
      },
      (e) => {
        if (!live) return;
        setSaveError(`Could not load the draft: ${e instanceof Error ? e.message : String(e)}`);
        setLoading(false);
      },
    );
    return () => {
      live = false;
      flush();
    };
  }, [id, flush]);

  useEffect(() => {
    if (!draft || draft === loaded.current) return;
    pending.current = draft;
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, AUTOSAVE_MS);
  }, [draft, flush]);

  // Save right away when the page is hidden or unloaded, so a closed tab keeps the last edit.
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', flush);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', flush);
    };
  }, [flush]);

  const dispatch = useCallback((a: EditorAction) => setDraft((d) => (d ? editorReducer(d, a) : d)), []);
  const derive = useMemo(() => deriveCache(), []);
  const derived = useMemo(() => (draft ? derive(draft) : null), [draft, derive]);
  return { draft, dispatch, derived, loading, saveError };
}
