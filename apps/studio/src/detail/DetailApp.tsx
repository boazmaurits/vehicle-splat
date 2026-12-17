import { useEffect, useMemo, useState } from 'react';
import { skeletonPoints, type StageId } from '@vs/type-editor-core';
import { listDrafts, loadDraft } from '../storage';
import { Live3D } from '../editor/Live3D';
import { deriveSafe } from '../editor/useDraft';
import { SaveControls } from '../editor/steps/Check';
import { StepLayout } from '../editor/steps/shared';
import { CalibratePhoto } from './CalibratePhoto';
import { PhotoStrip } from './PhotoStrip';
import { StageList } from './StageList';
import { StagePanel, useStageView } from './StagePanel';
import { useDetailDraft } from './useDetailDraft';
import { useSegmenter } from './useSegmenter';

const NOT_READY = 'Finish the type in the Type editor first';
const msgOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

type DraftRow = { id: string; name: string; updated: number; ready: boolean };

/** The browser's drafts, newest first; a draft whose type does not derive yet cannot be opened here. */
function DraftPicker({ onOpen }: { onOpen: (id: string) => void }) {
  const [drafts, setDrafts] = useState<DraftRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    (async () => {
      const infos = [...(await listDrafts())].sort((a, b) => b.updated - a.updated);
      const rows = await Promise.all(
        infos.map(async (d) => {
          const full = await loadDraft(d.id);
          return { ...d, ready: !!full && deriveSafe(full).ok };
        }),
      );
      if (live) setDrafts(rows);
    })().catch((e) => live && setError(`Could not list drafts: ${msgOf(e)}`));
    return () => {
      live = false;
    };
  }, []);

  return (
    <div className="ed-start">
      <section>
        <h2>Open draft</h2>
        {!drafts ? (
          <p className="ed-muted">{error ? '' : 'Loading drafts…'}</p>
        ) : drafts.length ? (
          <ul className="ed-list">
            {drafts.map((d) => (
              <li key={d.id}>
                <span>
                  {d.name} <span className="ed-muted">({d.id}, {new Date(d.updated).toLocaleString()})</span>
                  {!d.ready && <div className="ed-muted">{NOT_READY}</div>}
                </span>
                <button className="mini" disabled={!d.ready} title={d.ready ? undefined : NOT_READY} onClick={() => onOpen(d.id)} data-testid={`detail-open-${d.id}`}>
                  Open
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="ed-muted">No drafts in this browser yet. Make one in the Type editor.</p>
        )}
        {error && <div className="ed-error">{error}</div>}
      </section>
    </div>
  );
}

/**
 * Detail shape mode: on a finished type, calibrate photos against the read-only skeleton and
 * shape the stages in order. Images stay in this browser.
 */
export function DetailApp() {
  const [id, setId] = useState<string | null>(null);
  const [photoKey, setPhotoKey] = useState<string | null>(null);
  /** The stage being traced; null while calibrating photos. */
  const [stage, setStage] = useState<StageId | null>(null);
  const { draft, view, dispatch, derived, type, cameras, loading, saveError } = useDetailDraft(id);
  // Here, not in the per-photo views: switching photos keeps the worker (and a load failure) alive.
  const segmenter = useSegmenter();
  const stageView = useStageView(stage, view, type ?? undefined);

  const photos = view?.detail?.photos ?? [];
  const photo = photos.find((p) => p.image.key === photoKey) ?? photos[0];
  const ready = !!(draft && view && type && derived);
  // The same points `photoCameras` solves with.
  const pointIds = useMemo(() => new Set(type ? skeletonPoints(type, !!type.detail?.silhouette).map((s) => s.id) : []), [type]);

  let body;
  if (!id || !draft) {
    body = (
      <StepLayout controls={<><h2>Detail shape</h2><p className="ed-note">Shape the vehicle's details from photos, on a type finished in the Type editor. Images stay in this browser.</p></>}>
        {loading ? <div className="placeholder">Loading draft…</div> : <DraftPicker onOpen={(x) => { setId(x); setPhotoKey(null); }} />}
      </StepLayout>
    );
  } else if (!ready) {
    body = (
      <StepLayout controls={<><h2>Detail shape</h2><div className="ed-error">{derived && !derived.ok ? NOT_READY : 'Loading…'}</div></>}>
        <div className="placeholder">{derived && !derived.ok ? NOT_READY : 'Loading…'}</div>
      </StepLayout>
    );
  } else {
    const strip = <PhotoStrip photos={photos} cameras={cameras} pointIds={pointIds} selected={photo?.image.key ?? null} onSelect={setPhotoKey} dispatch={dispatch} />;
    body = stage ? (
      <StagePanel
        key={stage}
        stage={stage}
        view={view}
        type={type}
        stageView={stageView}
        cameras={cameras}
        photo={photo}
        dispatch={dispatch}
        segmenter={segmenter}
        header={strip}
      />
    ) : photo ? (
      <CalibratePhoto key={photo.image.key} photo={photo} result={cameras.get(photo.image.key)} type={type} dispatch={dispatch} header={strip} />
    ) : (
      <StepLayout controls={strip}>
        <div className="placeholder">Add a photo to calibrate it against the skeleton.</div>
      </StepLayout>
    );
  }

  return (
    <div className="editor">
      <div className="ed-steps-wrap">
        {draft && (
          <div className="ed-title">
            <strong>{draft.name}</strong> <span className="ed-muted">{draft.id}</span>
            <div><button className="link" onClick={() => { setId(null); setStage(null); }}>Open another draft</button></div>
            {saveError && <div className="ed-error">Autosave failed: {saveError}</div>}
          </div>
        )}
        {ready && (
          <>
            <ol className="ed-steps">
              <li>
                <button className={stage === null ? 'active' : ''} onClick={() => setStage(null)} data-testid="detail-calibrate">
                  <span>Calibrate photos</span>
                </button>
              </li>
            </ol>
            <StageList type={type} detail={draft.detail!} current={stage ?? undefined} onPick={setStage} />
          </>
        )}
      </div>
      {body}
      <aside className="ed-side">
        <Live3D type={stage ? stageView.shownType : type} />
        {ready && <SaveControls draft={draft} derived={derived} />}
      </aside>
    </div>
  );
}
