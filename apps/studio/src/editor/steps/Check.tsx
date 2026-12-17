import { useMemo, useState } from 'react';
import type { TypeDraft } from '@vs/type-editor-core';
import { exportDraftFile, saveType, typeFileBlob } from '../../storage';
import { ImageCanvas, type Guide } from '../ImageCanvas';
import { useStoredImage } from '../images';
import { useOverlayGuide, useRigEdges } from '../Overlay';
import { issueRows, saveGate } from '../checkModel';
import type { Derived } from '../useDraft';
import { StepLayout, type StepProps } from './shared';

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

function OverlayView({ title, image, guide, missing }: { title: string; image: HTMLImageElement | null; guide: Guide | undefined; missing?: string }) {
  const guides = useMemo(() => (guide ? [guide] : []), [guide]);
  return (
    <div className="ed-check-view">
      <div className="ed-check-title">{title}{missing ? ` · ${missing}` : ''}</div>
      <ImageCanvas image={image} guides={guides} mode="pan" />
    </div>
  );
}

export function CheckStep({ draft, derived, goto }: StepProps) {
  const [opacity, setOpacity] = useState(0.8);
  const side = useStoredImage(draft.images.side);
  const front = useStoredImage(draft.images.front);
  const showRear = !draft.rearSameAsFront && !!draft.images.rear;
  const rear = useStoredImage(showRear ? draft.images.rear : undefined);
  const { edges, error: rigError } = useRigEdges(derived.type);
  const sideGuide = useOverlayGuide(edges, draft, 'side', opacity);
  const frontGuide = useOverlayGuide(edges, draft, 'front', opacity);
  const rearGuide = useOverlayGuide(showRear ? edges : undefined, draft, 'rear', opacity);
  const groups = issueRows(derived.warnings);

  return (
    <StepLayout
      controls={
        <>
          <h2>Check</h2>
          <p className="ed-note">The rig's edges (shells, doors, lamps and signs) drawn over the images with cameras that match each calibration. They should sit on the vehicle.</p>
          <label className="ed-range">
            <span>Outline opacity</span>
            <input type="range" min={0} max={1} step={0.05} value={opacity} data-testid="overlay-opacity" onChange={(e) => setOpacity(Number(e.target.value))} />
            <span className="ed-readout">{Math.round(opacity * 100)}%</span>
          </label>
          {rigError && <div className="ed-error">No outline: the rig could not be built ({rigError}).</div>}
          <div className="ed-field">
            <h3>{derived.ok ? 'Valid type' : 'Not valid yet'}{groups.length ? ` · ${derived.warnings.length} issue${derived.warnings.length === 1 ? '' : 's'}` : ' · no issues'}</h3>
            {groups.map(({ step: s, label, items }) => (
              <div key={s} className="ed-check-group">
                <button className="link" onClick={() => goto(s)} data-testid={`issue-step-${s}`}>{label}</button>
                <ul className="ed-issues">
                  {items.map((w, k) => (
                    <li key={k}>
                      <button className="link issue" onClick={() => goto(w.step)} title="Open this step">{w.message}</button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
          <SaveControls draft={draft} derived={derived} />
        </>
      }
    >
      <OverlayView title="Side image" image={side.img} guide={sideGuide} missing={!draft.images.side ? 'no image' : !draft.sideCalib ? 'not calibrated' : undefined} />
      <OverlayView title="Front image" image={front.img} guide={frontGuide} missing={!draft.images.front ? 'no image' : !draft.frontCalib ? 'not calibrated' : undefined} />
      {showRear && <OverlayView title="Rear image" image={rear.img} guide={rearGuide} missing={!draft.rearCalib ? 'not calibrated' : undefined} />}
    </StepLayout>
  );
}

/** Download type, Save to browser and Export draft, for the derived type of a draft (Type editor Check and Detail shape). */
export function SaveControls({ draft, derived }: { draft: TypeDraft; derived: Derived }) {
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const gate = saveGate(derived, busy);
  const t = derived.type;

  const run = async (f: () => Promise<string>) => {
    setBusy(true);
    setStatus(null);
    try {
      setStatus({ ok: true, text: await f() });
    } catch (e) {
      setStatus({ ok: false, text: errText(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="ed-field ed-save">
        <button
          disabled={!gate.enabled}
          data-testid="download-type"
          title={gate.reason}
          onClick={() => run(async () => {
            download(typeFileBlob(t!), `${draft.id}.vehicle-type.json`);
            return `Downloaded ${draft.id}.vehicle-type.json.`;
          })}
        >
          Download type
        </button>
        <button
          disabled={!gate.enabled}
          title={gate.reason}
          data-testid="save-browser"
          onClick={() => run(async () => {
            await saveType(t!);
            return `Saved "${t!.name}" to this browser. It is in the Preview mode's vehicle picker.`;
          })}
        >
          Save to browser
        </button>
        <button
          className="off"
          disabled={busy}
          data-testid="export-draft"
          onClick={() => run(async () => {
            download(await exportDraftFile(draft), `${draft.id}.draft.json`);
            return `Exported ${draft.id}.draft.json (with its images) for editing later.`;
          })}
        >
          Export draft
        </button>
      </div>
      {status && <div className={status.ok ? 'ed-ok' : 'ed-error'} data-testid="save-status">{status.text}</div>}
      <p className="ed-note">To make it a permanent preset, hand the downloaded type JSON to Claude.</p>
    </>
  );
}
