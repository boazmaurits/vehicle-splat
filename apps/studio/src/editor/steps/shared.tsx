import { useEffect, useState, type ReactNode } from 'react';
import { draftFromType, type FrontCalib, type SideCalib, type TypeDraft } from '@vs/type-editor-core';
import type { EditorAction, ImageView } from '../editorState';
import { storeImageFile } from '../images';
import type { StepId } from '../StepList';
import type { Derived } from '../useDraft';

export interface StepProps {
  draft: TypeDraft;
  dispatch: (a: EditorAction) => void;
  derived: Derived;
  goto: (s: StepId) => void;
  /** Way B: an opened type waiting for its calibration clicks. */
  calibOnly: boolean;
}

/** Metres with 2 decimals. */
export const m2 = (v: number) => `${v.toFixed(2)} m`;

/** The left-column controls and the middle work area of a step (grid areas of the editor). */
export function StepLayout({ controls, children }: { controls: ReactNode; children: ReactNode }) {
  return (
    <>
      <div className="ed-controls">{controls}</div>
      <div className="ed-work">{children}</div>
    </>
  );
}

export function ImageUpload({ view, draft, dispatch, onLoaded }: { view: ImageView; draft: TypeDraft; dispatch: (a: EditorAction) => void; onLoaded?: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ref = draft.images[view];
  return (
    <div className="ed-field">
      <label className="ed-file">
        <span>{ref ? 'Replace image' : `Load ${view} image`}</span>
        <input
          type="file"
          accept="image/*"
          data-testid={`upload-${view}`}
          disabled={busy}
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            setBusy(true);
            setError(null);
            try {
              dispatch({ type: 'setImage', view, image: await storeImageFile(f) });
              onLoaded?.();
            } catch (err) {
              setError(err instanceof Error ? err.message : String(err));
            } finally {
              setBusy(false);
            }
          }}
        />
      </label>
      {ref && <div className="ed-muted">{ref.name} · {ref.width}×{ref.height} px · stored in this browser only</div>}
      {error && <div className="ed-error">{error}</div>}
    </div>
  );
}

/** A number input that commits only positive finite values (on change), keeping the typed text. */
export function NumberField({ label, value, onCommit, step = 0.01, unit = 'm' }: { label: string; value: number; onCommit: (v: number) => void; step?: number; unit?: string }) {
  const [text, setText] = useState(String(value));
  useEffect(() => {
    setText((t) => (Number(t) === value ? t : String(value)));
  }, [value]);
  const n = Number(text);
  const bad = !(Number.isFinite(n) && n > 0);
  return (
    <label className="ed-num">
      <span>{label}</span>
      <input
        type="number"
        step={step}
        value={text}
        className={bad ? 'bad' : ''}
        onChange={(e) => {
          setText(e.target.value);
          const v = Number(e.target.value);
          if (Number.isFinite(v) && v > 0) onCommit(v);
        }}
      />
      <span className="ed-muted">{unit}</span>
    </label>
  );
}

export function Tool<T extends string>({ value, current, onPick, children }: { value: T; current: T; onPick: (t: T) => void; children: ReactNode }) {
  return (
    <button className={value === current ? 'tool active' : 'tool'} onClick={() => onPick(value)}>
      {children}
    </button>
  );
}

export function Issues({ items }: { items: { message: string }[] }) {
  if (!items.length) return null;
  return (
    <ul className="ed-issues">
      {items.map((w, k) => (
        <li key={k}>{w.message}</li>
      ))}
    </ul>
  );
}

/**
 * Way B, after a calibration change on a draft whose guides were edited: re-place every guide
 * from the opened type, or keep the guide pixels (already applied) and re-measure from them.
 */
export function RecalibChoice({ dispatch, onDone }: { dispatch: (a: EditorAction) => void; onDone: () => void }) {
  return (
    <div className="ed-field" data-testid="recalib-choice">
      <p className="ed-note">
        The calibration changed. Guides were edited after the type was opened, so they now measure new numbers. Re-place them from the opened type, or keep
        their pixels and re-measure?
      </p>
      <div className="seg">
        <button
          onClick={() => {
            dispatch({ type: 'replaceGuides' });
            onDone();
          }}
        >
          Re-place guides from the type
        </button>
        <button className="off" onClick={onDone}>Keep guide pixels and re-measure</button>
      </div>
    </div>
  );
}

/**
 * Way B: once an opened type has both calibrations, place every guide from the type, install the
 * result (a load, so nothing is marked touched) and open Check. Returns false when a calibration
 * is still missing.
 */
export function completeWayB(p: StepProps, side: SideCalib | undefined, front: FrontCalib | undefined): boolean {
  const { draft } = p;
  if (!p.calibOnly || !draft.base || !side || !front) return false;
  const d = draftFromType(draft.base, side, front, draft.images);
  p.dispatch({ type: 'load', draft: { ...d, id: draft.id, name: draft.name } });
  p.goto('check');
  return true;
}
