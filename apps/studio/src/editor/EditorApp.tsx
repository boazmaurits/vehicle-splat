import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { issuesByStep, type TypeDraft, type Warning } from '@vs/type-editor-core';
import { saveDraft } from '../storage';
import { Live3D } from './Live3D';
import { STEPS, StepList, type StepId } from './StepList';
import { useDraft } from './useDraft';
import { FrontStep } from './steps/Front';
import { LayoutStep } from './steps/Layout';
import { Issues, StepLayout, m2, type StepProps } from './steps/shared';
import { SideStep } from './steps/Side';
import { StartStep } from './steps/Start';

function Placeholder({ step, derived }: { step: StepId } & Pick<StepProps, 'derived'>) {
  const label = STEPS.find((s) => s.id === step)?.label ?? step;
  const items = step === 'check' ? derived.warnings : derived.warnings.filter((w) => w.step === step);
  return (
    <StepLayout controls={<><h2>{label}</h2><p className="ed-note">This step comes in the next part of the editor.</p><Issues items={items} /></>}>
      <div className="placeholder">{label}: coming next</div>
    </StepLayout>
  );
}

function Numbers({ derived, draft }: Pick<StepProps, 'derived' | 'draft'>) {
  const t = derived.type;
  if (!t) return null;
  const door = t.sections.flatMap((s) => s.doors)[0];
  return (
    <table className="ed-numbers">
      <tbody>
        <tr><td>Length × width</td><td>{m2(t.specs.length)} × {m2(t.specs.width)}</td></tr>
        <tr><td>Height</td><td>{m2(t.specs.height)}</td></tr>
        <tr><td>Floor (known)</td><td>{m2(draft.known.floorHeight)}</td></tr>
        <tr><td>Sections</td><td>{t.sections.map((s) => s.length.toFixed(2)).join(' · ')}</td></tr>
        <tr><td>Joint gap</td><td>{m2(t.jointGap)}</td></tr>
        <tr><td>Doors</td><td>{t.sections.reduce((n, s) => n + s.doors.length, 0)}{door ? `, height ${m2(door.height)}` : ''}</td></tr>
        <tr><td>Bogies</td><td>{t.sections.reduce((n, s) => n + s.runningGear.length, 0)}</td></tr>
      </tbody>
    </table>
  );
}

export function EditorApp() {
  const [id, setId] = useState<string | null>(null);
  const [step, setStep] = useState<StepId>('start');
  const { draft, dispatch, derived, loading, saveError } = useDraft(id);
  /** Way B: an opened type still waiting for one of its calibrations. */
  const calibOnly = !!draft?.base && (!draft.sideCalib || !draft.frontCalib);
  const issues = useMemo(() => (derived ? issuesByStep(derived.warnings) : null), [derived]);

  const onOpen = useCallback(
    async (d: TypeDraft, s: StepId) => {
      await saveDraft(d);
      if (d.id === id) dispatch({ type: 'load', draft: d });
      else setId(d.id);
      setStep(s);
    },
    [id, dispatch],
  );

  const enabled = (s: StepId) => s === 'start' || (!!draft && (!calibOnly || s === 'side' || s === 'front'));

  let body: ReactNode;
  if (step === 'start' || !draft || !derived) {
    body = (
      <StepLayout controls={<><h2>Type editor</h2><p className="ed-note">Measure a vehicle from a side image and a front image. Images stay in this browser.</p></>}>
        {loading ? <div className="placeholder">Loading draft…</div> : <StartStep onOpen={onOpen} onOpenExisting={(x) => { setId(x); setStep('side'); }} />}
      </StepLayout>
    );
  } else {
    const props: StepProps = { draft, dispatch, derived, goto: setStep, calibOnly };
    body =
      step === 'side' ? <SideStep key={draft.id} {...props} />
      : step === 'layout' ? <LayoutStep key={draft.id} {...props} />
      : step === 'front' ? <FrontStep key={draft.id} {...props} />
      : <Placeholder step={step} derived={derived} />;
  }

  const shownType = calibOnly ? draft?.base : derived?.ok ? derived.type : undefined;
  const groups = issues ? (Object.entries(issues) as [Warning['step'], Warning[]][]).filter(([, w]) => w.length) : [];

  return (
    <div className="editor">
      <div className="ed-steps-wrap">
        {draft && (
          <div className="ed-title">
            <strong>{draft.name}</strong> <span className="ed-muted">{draft.id}</span>
            {saveError && <div className="ed-error">Autosave failed: {saveError}</div>}
          </div>
        )}
        <StepList current={draft ? step : 'start'} onPick={setStep} issues={draft ? issues : null} enabled={enabled} />
      </div>
      {body}
      <aside className="ed-side">
        <Live3D type={shownType} />
        {draft && derived && (
          <>
            {calibOnly && <p className="ed-note">Showing the opened type until both calibrations are clicked.</p>}
            {!calibOnly && <Numbers derived={derived} draft={draft} />}
            {!calibOnly && (
              <div className="ed-issue-groups">
                <h3>{derived.ok ? 'Valid type' : 'Not valid yet'}{groups.length ? ` · ${derived.warnings.length} issue${derived.warnings.length === 1 ? '' : 's'}` : ''}</h3>
                {groups.map(([s, ws]) => (
                  <div key={s}>
                    <button className="link" onClick={() => enabled(s) && setStep(s)}>{STEPS.find((x) => x.id === s)?.label}</button>
                    <Issues items={ws} />
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </aside>
    </div>
  );
}
