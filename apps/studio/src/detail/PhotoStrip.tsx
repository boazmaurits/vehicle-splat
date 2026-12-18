import { useState } from 'react';
import type { DetailAction, DetailPhoto, SolveResult } from '@vs/type-editor-core';
import { storeImageFile } from '../editor/images';
import { Tool } from '../editor/steps/shared';

type Source = DetailPhoto['source'] | '';

/** The short status badge of a photo's calibration: its RMS, or what is wrong. */
/** `pointIds`: the current skeleton point ids; placed points no longer among them do not count. */
export function photoBadge(photo: DetailPhoto, res: SolveResult | undefined, pointIds: ReadonlySet<string>): { text: string; ok: boolean } {
  if (photo.calib.kind === 'plan2') return res?.ok ? { text: 'Type editor calibration', ok: true } : { text: 'Not calibrated', ok: false };
  if (!res) return { text: 'Not calibrated', ok: false };
  if (res.ok) return { text: `RMS ${res.rms.toFixed(1)} px`, ok: true };
  if (res.error === 'too-few-points') return { text: `${photo.calib.pairs.filter((q) => pointIds.has(q.pointId)).length}/6 points`, ok: false };
  if (res.error === 'high-error') return { text: `RMS ${(res.rms ?? NaN).toFixed(1)} px, too high`, ok: false };
  return { text: 'No camera', ok: false };
}

/**
 * The vehicle's photos: the plan 2 images first (calibrated in the Type editor), then the ones
 * added here. Adding asks whether the image is a real photo or a Gemini image.
 */
export function PhotoStrip({ photos, cameras, pointIds, selected, onSelect, dispatch }: {
  photos: DetailPhoto[];
  /** The current skeleton point ids (see `photoBadge`). */
  pointIds: ReadonlySet<string>;
  cameras: Map<string, SolveResult>;
  selected: string | null;
  onSelect: (key: string) => void;
  dispatch: (a: DetailAction) => void;
}) {
  const [source, setSource] = useState<DetailPhoto['source'] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="ed-field">
      <h2>Photos</h2>
      {photos.length ? (
        <ul className="ed-list">
          {photos.map((p) => {
            const badge = photoBadge(p, cameras.get(p.image.key), pointIds);
            return (
              <li key={p.image.key} className={p.image.key === selected ? 'active' : ''}>
                <span>
                  <button className="link" onClick={() => onSelect(p.image.key)} data-testid={`photo-${p.image.key}`}>{p.image.name}</button>
                  <span className="ed-muted"> · {p.calib.kind === 'plan2' ? `Type editor ${p.calib.view}, ` : ''}</span>
                  {p.calib.kind === 'plan2' ? (
                    <button
                      className="link"
                      title="Real photo or Gemini image (Gemini images weigh less)"
                      data-testid={`plan2-source-${p.calib.view}`}
                      onClick={() => p.calib.kind === 'plan2' && dispatch({ type: 'setPlan2Source', view: p.calib.view, source: p.source === 'real' ? 'gemini' : 'real' })}
                    >
                      {p.source === 'real' ? 'Real' : 'Gemini'}
                    </button>
                  ) : (
                    <span className="ed-muted">{p.source === 'real' ? 'Real' : 'Gemini'}</span>
                  )}
                </span>
                <span className={badge.ok ? 'ed-badge ok' : 'ed-badge warn'}>{badge.text}</span>
                {p.calib.kind === 'pairs' && (
                  <button className="x" title="Remove this photo" onClick={() => dispatch({ type: 'removePhoto', key: p.image.key })}>×</button>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="ed-muted">No photos yet.</p>
      )}
      <h3>Add a photo</h3>
      <div className="ed-tools">
        <Tool<Source> value="real" current={source ?? ''} onPick={(v) => setSource(v || null)}>Real photo</Tool>
        <Tool<Source> value="gemini" current={source ?? ''} onPick={(v) => setSource(v || null)}>Gemini image</Tool>
      </div>
      <label className="ed-file" aria-disabled={!source || busy}>
        <span>{source ? `Load ${source === 'real' ? 'real photo' : 'Gemini image'}…` : 'Choose real or Gemini first'}</span>
        <input
          type="file"
          accept="image/*"
          data-testid="add-photo"
          disabled={!source || busy}
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f || !source) return;
            setBusy(true);
            setError(null);
            try {
              const image = await storeImageFile(f);
              dispatch({ type: 'addPhoto', photo: { image, source, calib: { kind: 'pairs', pairs: [] } } });
              onSelect(image.key);
              setSource(null);
            } catch (err) {
              setError(err instanceof Error ? err.message : String(err));
            } finally {
              setBusy(false);
            }
          }}
        />
      </label>
      {error && <div className="ed-error">{error}</div>}
    </div>
  );
}
