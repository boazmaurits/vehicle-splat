import { useCallback, useEffect, useMemo, useRef } from 'react';
import {
  detailReducer, newDetailDraft, photoCameras, skeletonKey,
  type DetailAction, type DetailPhoto, type SolveResult, type TypeDraft,
} from '@vs/type-editor-core';
import type { VehicleType } from '@vs/vehicle-type';
import { useDraft } from '../editor/useDraft';

const PLAN2_VIEWS = ['side', 'front', 'rear'] as const;

/**
 * The draft with a `detail` whose skeleton key matches `type`: a fresh `newDetailDraft` when it
 * has none, then `syncSkeleton` (a changed skeleton marks the stages as needing a check).
 * Returns `d` itself when nothing changes.
 */
export function ensureDetail(d: TypeDraft, type: VehicleType): TypeDraft {
  const detail = detailReducer(d.detail ?? newDetailDraft(type), { type: 'syncSkeleton', key: skeletonKey(type) });
  return detail === d.detail ? d : { ...d, detail };
}

/**
 * The draft as Detail shape sees it: the plan 2 images (side, front, and rear unless it is the
 * same as the front) come first in `detail.photos` as `plan2` photos, using their Type editor
 * calibrations and the stored real/Gemini choice (`plan2Sources`, default real). Never stored: the
 * stored draft keeps only the photos added in Detail shape. Returns `d` itself when it has no
 * detail or no plan 2 images.
 */
export function withPlan2Photos(d: TypeDraft): TypeDraft {
  if (!d.detail) return d;
  const sources = d.detail.plan2Sources ?? {};
  const plan2: DetailPhoto[] = PLAN2_VIEWS.flatMap((view) => {
    const image = view === 'rear' && d.rearSameAsFront ? undefined : d.images[view];
    return image ? [{ image, source: sources[view] ?? 'real', calib: { kind: 'plan2' as const, view } }] : [];
  });
  if (!plan2.length) return d;
  const keys = new Set(plan2.map((p) => p.image.key));
  return { ...d, detail: { ...d.detail, photos: [...plan2, ...d.detail.photos.filter((p) => !keys.has(p.image.key))] } };
}

/** What a 'pairs' camera depends on besides its own photo: the skeleton points (incl. frozen nose corners). */
const cameraBasis = (t: VehicleType) => `${skeletonKey(t)}|${JSON.stringify(t.detail?.silhouette ?? null)}`;

/**
 * Detail shape's draft: `useDraft` plus the detail state machine.
 * - `draft`: the stored draft (save and export this one).
 * - `view`: `withPlan2Photos(draft)`, for photos, cameras and solving; null until the draft has its detail.
 * - `type`: the derived type, only when it is `ok` (otherwise Detail shape cannot open the draft).
 * - `cameras`: `photoCameras(view, type)` by image key; a 'pairs' result is reused while its
 *   photo object and the skeleton stay the same, so dragging one photo's point does not re-solve the others.
 * On load, a draft whose type derives `ok` gets its `detail` via `ensureDetail`.
 */
export function useDetailDraft(id: string | null) {
  const { draft, dispatch: edit, derived, loading, saveError } = useDraft(id);
  const latest = useRef<TypeDraft | null>(draft);
  latest.current = draft;
  // Calibration and tracing edits re-derive the type without changing it: keep the same object so the
  // rig, its overlay edges and Live3D are not rebuilt on every pointer move.
  const stable = useRef<{ json: string; type: VehicleType } | null>(null);
  const type = useMemo(() => {
    const t = derived?.ok ? derived.type : undefined;
    if (!t) return undefined;
    const json = JSON.stringify(t);
    if (stable.current?.json !== json) stable.current = { json, type: t };
    return stable.current.type;
  }, [derived]);

  useEffect(() => {
    if (!draft || !type) return;
    const next = ensureDetail(draft, type);
    if (next === draft) return;
    latest.current = next;
    edit({ type: 'load', draft: next });
  }, [draft, type, edit]);

  const dispatch = useCallback(
    (a: DetailAction) => {
      const d = latest.current;
      if (!d?.detail) return;
      const detail = detailReducer(d.detail, a);
      if (detail === d.detail) return;
      const next = { ...d, detail };
      latest.current = next;
      edit({ type: 'load', draft: next });
    },
    [edit],
  );

  const view = useMemo(() => (draft?.detail ? withPlan2Photos(draft) : null), [draft]);
  const basis = type ? cameraBasis(type) : '';
  const cache = useMemo(() => new WeakMap<DetailPhoto, SolveResult>(), [basis]);
  const cameras = useMemo(() => {
    const out = new Map<string, SolveResult>();
    if (!view || !type) return out;
    for (const ph of view.detail!.photos) {
      let r = ph.calib.kind === 'pairs' ? cache.get(ph) : undefined;
      if (!r) {
        r = photoCameras({ ...view, detail: { ...view.detail!, photos: [ph] } }, type).get(ph.image.key)!;
        if (ph.calib.kind === 'pairs') cache.set(ph, r);
      }
      out.set(ph.image.key, r);
    }
    return out;
  }, [view, type, cache]);

  return { draft, view, dispatch, derived, type, cameras, loading, saveError };
}
