import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type * as THREE from 'three';
import { buildRig } from '@vs/rig-builder';
import {
  CHECK_WARN_M, PANEL_THICKNESS, STAGE_CURVES, checkStage, envelopeShell, stageEditable, stageParams,
  type CheckRow, type DetailAction, type DetailPhoto, type Px, type SolveResult, type StageId, type StageState,
  type TracedCurve, type TypeDraft,
} from '@vs/type-editor-core';
import { endRegionStart, type VehicleType } from '@vs/vehicle-type';
import { getImage } from '../storage';
import { StepLayout } from '../editor/steps/shared';
import { STAGE_LABELS, stageStatus } from './StageList';
import {
  applySuggestion, curveGuides, curveSlots, freezeGate, isSolved, needsSecondPhoto, newCurve, nextRepeatId, placeClick, removePoint, setFold, setObs,
  slotIds, solveStage, stageType, suggestStatus, toggleSharp, type CurveSlot, type SolvedStage, type StageResult,
} from './stageView';
import type { SegmenterState } from './useSegmenter';
import { TraceCanvas } from './TraceCanvas';

/** The stage is re-solved (and the live type rebuilt) this long after the last edit. */
const SOLVE_MS = 300;

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/**
 * The stage being traced, solved from the view (plan 2 photos included) a moment after the last edit: the solve
 * result, and the derived type with the stage in it (`stageType`) for Live3D, the overlay and the check. The shown
 * type keeps its identity while its content is the same, so the rig is not rebuilt for nothing.
 */
export function useStageView(stage: StageId | null, view: TypeDraft | null, type: VehicleType | undefined) {
  const settled = useDebounced(view, SOLVE_MS);
  const solved = useMemo(() => {
    if (!stage || !settled || !type || !isSolved(stage) || settled.detail?.stages[stage]?.status === 'frozen') return undefined;
    return solveStage(stage, settled, type);
  }, [stage, settled, type]);
  const stable = useRef<{ json: string; type: VehicleType } | null>(null);
  const shownType = useMemo(() => {
    if (!stage || !settled || !type) return type;
    const t = stageType(stage, settled, type, solved);
    if (t === type) return type;
    const json = JSON.stringify(t);
    if (stable.current?.json !== json) stable.current = { json, type: t };
    return stable.current.type;
  }, [stage, settled, type, solved]);
  return { settled, solved, shownType };
}

const parseId = (id: string) => {
  const prefix = id.startsWith('rear:') ? 'rear:' : '';
  const [name, key] = id.slice(prefix.length).split('@');
  return { prefix, name, key };
};
const curveLabel = (stage: SolvedStage, id: string) => {
  const { prefix, name, key } = parseId(id);
  const def = STAGE_CURVES[stage].find((c) => c.id === name);
  return `${prefix ? 'Rear: ' : ''}${def?.label ?? name}${key !== undefined ? ` (${key})` : ''}`;
};
/** Curves whose per-vertex sharp flags a solver reads: the sweep profiles (the bumper's and the hood's). */
const SHARP_VERTEX_CURVES = new Set(['profile', 'hoodProfile']);
const cm = (m: number) => `${(m * 100).toFixed(1)} cm`;

/** A number param; empty until set. Commits finite values ≥ 0 (> 0 with `positive`); emptying it clears the param. */
function ParamField({ label, value, fallback, onCommit, onClear, unit = 'm', positive = true, disabled }: {
  label: string; value: number | boolean | undefined; fallback?: number; onCommit: (v: number) => void;
  /** An emptied field: the param is removed, so its default applies again. */
  onClear: () => void;
  unit?: string; positive?: boolean; disabled: boolean;
}) {
  const current = typeof value === 'number' ? value : undefined;
  const [text, setText] = useState(current === undefined ? '' : String(current));
  useEffect(() => {
    setText((t) => (t !== '' && Number(t) === current ? t : current === undefined ? '' : String(current)));
  }, [current]);
  const n = Number(text);
  const ok = (v: number) => text !== '' && Number.isFinite(v) && (positive ? v > 0 : v >= 0);
  return (
    <label className="ed-num">
      <span>{label}</span>
      <input
        type="number"
        step={0.01}
        value={text}
        disabled={disabled}
        placeholder={fallback !== undefined ? String(fallback) : 'not set'}
        className={text !== '' && !ok(n) ? 'bad' : ''}
        onChange={(e) => {
          setText(e.target.value);
          const v = Number(e.target.value);
          if (e.target.value === '') onClear();
          else if (Number.isFinite(v) && (positive ? v > 0 : v >= 0)) onCommit(v);
        }}
      />
      <span className="ed-muted">{unit}</span>
    </label>
  );
}

type CheckResult = { rows: CheckRow[]; maxM: number; rmsM: number };

function disposeRig(root: THREE.Object3D) {
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    m.geometry?.dispose();
    for (const mat of Array.isArray(m.material) ? m.material : m.material ? [m.material] : []) mat.dispose();
  });
}

/**
 * Detail shape, one stage: its curves (from STAGE_CURVES) traced on the selected photo, its params, AI outline
 * suggestions, the check against the built stage, and Freeze / Unfreeze. Edits go through the detail reducer, which
 * ignores them while the stage is not editable.
 */
export function StagePanel({ stage, view, type, stageView, cameras, photo, dispatch, segmenter, header }: {
  stage: StageId;
  view: TypeDraft;
  type: VehicleType;
  stageView: ReturnType<typeof useStageView>;
  cameras: Map<string, SolveResult>;
  photo: DetailPhoto | undefined;
  dispatch: (a: DetailAction) => void;
  segmenter: { state: SegmenterState; suggest(image: Blob, click: Px): Promise<Px[] | null> };
  header: ReactNode;
}) {
  const detail = view.detail!;
  const st: StageState | undefined = detail.stages[stage];
  const label = STAGE_LABELS[stage];
  const [activeId, setActiveId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [selected, setSelected] = useState<number | null>(null);
  const [suggestArmed, setSuggestArmed] = useState(false);
  const [suggestBusy, setSuggestBusy] = useState(false);
  const [suggestion, setSuggestion] = useState<{ contour: Px[]; photo: string } | null>(null);
  const [suggestNote, setSuggestNote] = useState<string | null>(null);
  const [check, setCheck] = useState<{ for: TypeDraft; result: CheckResult } | null>(null);
  const [checkError, setCheckError] = useState<string | null>(null);

  const photoKey = photo?.image.key;
  const frozenSil = detail.stages.silhouette?.frozen?.silhouette;
  // The frozen silhouette's envelope, for reprojecting `surface` curves.
  const surface = useMemo(() => (frozenSil ? envelopeShell(type, frozenSil) : undefined), [frozenSil, type]);
  // This photo's clicks follow every edit (no solving); the reprojected points are solved on the debounced view, so
  // a drag does not re-solve the curves on every pointer move.
  const settledView = stageView.settled;
  const own = useMemo(
    () => (photoKey ? curveGuides(stage, view, photoKey, type, { cams: cameras, reproject: false }) : []),
    [stage, view, photoKey, type, cameras],
  );
  const reprojected = useMemo(
    () => (photoKey && settledView ? curveGuides(stage, settledView, photoKey, type, { surface }).filter((g) => g.dashed) : []),
    [stage, settledView, photoKey, type, surface],
  );
  const curves = useMemo(() => [...own, ...reprojected], [own, reprojected]);

  if (!isSolved(stage)) {
    return (
      <StepLayout controls={<>{header}<h2>{label}</h2><p className="ed-note">This stage comes later.</p></>}>
        <div className="placeholder">This stage comes later.</div>
      </StepLayout>
    );
  }

  const frozen = st?.status === 'frozen';
  const editable = stageEditable(detail, stage);
  const params = st?.params ?? {};
  const slots = curveSlots(stage, st);
  const active = activeId ? st?.curves[activeId] : undefined;
  const camOk = photoKey ? !!cameras.get(photoKey)?.ok : false;
  const { settled, solved, shownType } = stageView;
  const solveFresh = settled === view;

  const set = (curve: TracedCurve) => dispatch({ type: 'setCurve', stage, curve });
  const param = (key: string, value: number | boolean) => dispatch({ type: 'setParam', stage, key, value });
  const defOf = (id: string) => STAGE_CURVES[stage].find((d) => d.id === parseId(id).name)!;
  const curveOrNew = (id: string) => st?.curves[id] ?? newCurve(id, defOf(id));
  const pick = (id: string) => {
    setActiveId(id);
    setSelected(null);
    setSuggestion(null);
    setSuggestArmed(false);
    setAdding(editable && !(st?.curves[id]?.points.length));
  };

  const sugg = suggestStatus(segmenter.state);
  const runSuggest = async (px: Px) => {
    if (!photo) return;
    setSuggestArmed(false);
    setSuggestBusy(true);
    setSuggestNote(null);
    try {
      const blob = await getImage(photo.image.key);
      const contour = blob ? await segmenter.suggest(blob, px) : null;
      setSuggestion(contour ? { contour, photo: photo.image.key } : null);
      // A failed model load shows its own message; otherwise there was simply no outline at that click.
      if (!contour) setSuggestNote(blob ? 'No outline found there; try another click or trace by hand.' : 'The image is missing from this browser.');
    } catch {
      setSuggestion(null);
      setSuggestNote('The image could not be read.');
    } finally {
      setSuggestBusy(false);
    }
  };
  const shownSuggestion = suggestion && suggestion.photo === photoKey ? suggestion.contour : null;
  const takeSuggestion = (longArc: boolean) => {
    if (!active || !photoKey || !shownSuggestion) return;
    const next = applySuggestion(active, photoKey, shownSuggestion, longArc);
    if (!next) return;
    set(next);
    setSuggestion(null);
    setSelected(null);
  };
  const canUse = !!(active && photoKey && shownSuggestion && applySuggestion(active, photoKey, shownSuggestion, false));

  // Until the debounced solve has caught up with the last edit, Freeze waits (solving on every render would stall drags).
  const gate = solveFresh ? freezeGate(stage, view, type, solved) : { enabled: false, reason: 'Solving…' };
  const freeze = () => {
    const r: StageResult = solveStage(stage, view, type);
    if (r.ok) dispatch({ type: 'freeze', stage, frozen: r.frozen });
  };
  const unfreeze = () => {
    if (window.confirm(`Unfreeze the ${label}? Later parts will be marked 'needs check'.`)) dispatch({ type: 'unfreeze', stage });
  };
  const runCheck = () => {
    if (!settled || !shownType) return;
    setCheckError(null);
    try {
      const root = buildRig(shownType);
      try {
        setCheck({ for: settled, result: checkStage(stage, settled, shownType, root) });
      } finally {
        disposeRig(root);
      }
    } catch (e) {
      setCheck(null);
      setCheckError(e instanceof Error ? e.message : String(e));
    }
  };
  const checkShown = check && check.for === settled ? check.result : null;

  // ---- params ----
  const repeatKeys = (name: string, prefix: string) =>
    slotIds({ def: Object.values(STAGE_CURVES).flat().find((c) => c.id === name)!, prefix }, st).map((id) => parseId(id).key!);
  const ends = stage === 'silhouette' && params.rearSameAsFront === false ? ['', 'rear:'] : [''];
  const paramFields: ReactNode[] = [];
  const num = (key: string, text: string, fallback?: number) =>
    paramFields.push(<ParamField key={key} label={text} value={params[key]} fallback={fallback} disabled={!editable} onCommit={(v) => param(key, v)} onClear={() => dispatch({ type: 'clearParam', stage, key })} />);
  if (stage === 'silhouette') {
    for (const prefix of ends) {
      const end = prefix ? 'Rear' : 'Front';
      num(`${prefix}start`, `${end} end region start`, prefix ? endRegionStart(type, type.sections.length - 1, 'rear') : endRegionStart(type, 0, 'front'));
      for (const k of repeatKeys('plan', prefix)) num(`${prefix}planY_${k}`, `${end} plan ${k} height`);
      for (const k of repeatKeys('section', prefix)) num(`${prefix}sectionD_${k}`, `${end} section ${k} depth`);
    }
  } else if (stage === 'bumper') {
    num('pathY', 'Path height', stageParams(stage, view, type, cameras).pathY as number | undefined);
  } else {
    num('thickness', 'Panel thickness', PANEL_THICKNESS);
    num('hoodY', 'Hood path height', stageParams(stage, view, type, cameras).hoodY as number | undefined);
    // a rank that overrides the height order of the panel curves
    for (const k of repeatKeys('curve', '')) {
      const key = `order_${k}`;
      paramFields.push(<ParamField key={key} label={`curve@${k}: Order (0 = bottom)`} value={params[key]} unit="" positive={false} disabled={!editable} onCommit={(v) => param(key, v)} onClear={() => dispatch({ type: 'clearParam', stage, key })} />);
    }
  }
  const sameLabel = stage === 'silhouette' ? 'Rear end is the same as the front' : 'Copy to the rear end';

  // ---- canvas ----
  const placing = !!photo && editable && (suggestArmed || (adding && !!activeId));
  const hint = !photo
    ? undefined
    : suggestArmed
      ? 'Click inside the part to suggest its outline.'
      : !editable
        ? frozen ? 'Frozen. Unfreeze to change it.' : 'Not editable yet.'
        : !activeId
          ? 'Pick a curve in the list.'
          : adding
            ? `Click points of ${curveLabel(stage, activeId)} in order. Drag a point to move it.`
            : 'Drag a point to move it; drag a dashed point to add this photo\'s click. Wheel zooms, drag pans.';

  const onPlace = (px: Px) => {
    if (!editable || !photoKey) return;
    if (suggestArmed) {
      void runSuggest(px);
      return;
    }
    if (!adding || !activeId) return;
    const next = placeClick(curveOrNew(activeId), photoKey, px);
    set(next);
    setSelected(next.points.length > (st?.curves[activeId]?.points.length ?? 0) ? next.points.length - 1 : null);
  };
  const onMovePoint = (curveId: string, k: number, px: Px) => {
    const c = st?.curves[curveId];
    if (!c || !photoKey || !editable) return;
    set(setObs(c, k, photoKey, px));
    setSelected(k);
  };

  const status = stageStatus(detail, stage);
  const earlierReason = !editable && !frozen ? freezeGate(stage, view, type, { ok: false, errors: [] }).reason : undefined;

  const slotRows = (slot: CurveSlot) => {
    const ids = slotIds(slot, st);
    const shown = slot.def.repeat ? ids : [`${slot.prefix}${slot.def.id}`];
    return (
      <>
        {shown.map((id) => {
          const n = st?.curves[id]?.points.length ?? 0;
          return (
            <li key={id} className={id === activeId ? 'active' : ''}>
              <span>
                <button className="link" onClick={() => pick(id)} data-testid={`curve-${id}`}>{curveLabel(stage, id)}</button>
              </span>
              <span className={n ? 'ed-badge ok' : slot.def.required ? 'ed-badge warn' : 'ed-badge'}>{n ? `${n} pt` : slot.def.required ? 'required' : 'optional'}</span>
              {!!st?.curves[id] && editable && (
                <button className="x" title="Remove this curve" onClick={() => dispatch({ type: 'removeCurve', stage, id })}>×</button>
              )}
            </li>
          );
        })}
        {slot.def.repeat && editable && (
          <li key={`add-${slot.prefix}${slot.def.id}`}>
            <span>
              <button className="link" onClick={() => pick(nextRepeatId(slot, st))}>+ {slot.prefix ? 'Rear: ' : ''}{slot.def.label}</button>
            </span>
          </li>
        )}
      </>
    );
  };

  const activeKey = activeId ? parseId(activeId) : undefined;

  return (
    <StepLayout
      controls={
        <>
          {header}
          <h2>{label}</h2>
          <div className={status.cls.includes('warn') ? 'ed-error' : 'ed-note'}>Status: {status.text}</div>
          {earlierReason && <div className="ed-error">{earlierReason}</div>}
          {photo && !camOk && <div className="ed-error">This photo has no camera yet: calibrate it, or clicks on it will not count.</div>}

          <h3>Curves</h3>
          <ul className="ed-list" data-testid="stage-curves">
            {slots.map((slot) => <Fragment key={`${slot.prefix}${slot.def.id}`}>{slotRows(slot)}</Fragment>)}
          </ul>

          {activeId && (
            <>
              <h3>{curveLabel(stage, activeId)}</h3>
              <div className="ed-field seg">
                <button className={adding ? '' : 'off'} disabled={!editable || !photo} onClick={() => setAdding((a) => !a)}>{adding ? 'Adding points: on' : 'Add points'}</button>
                <button className="off" disabled={!editable || !active?.points.length} onClick={() => active && set(removePoint(active, active.points.length - 1))}>Undo point</button>
              </div>
              {activeKey?.name === 'curve' && activeKey.key !== undefined && (
                <label className="ed-check">
                  <input type="checkbox" disabled={!editable} checked={params[`sharp_${activeKey.key}`] === true} onChange={(e) => param(`sharp_${activeKey.key}`, e.target.checked)} /> Sharp fold
                </label>
              )}
              {activeKey?.name === 'curve' && activeKey.key !== undefined && (
                <label className="ed-check" title="Off: the curve lies on the frozen silhouette. On: each point is clicked in two photos and placed in 3D.">
                  <input
                    type="checkbox"
                    disabled={!editable}
                    checked={(active ?? curveOrNew(activeId)).constraint.kind === 'free'}
                    onChange={(e) => set(setFold(curveOrNew(activeId), e.target.checked))}
                    data-testid="fold-3d"
                  /> Fold seen in two photos (3D)
                </label>
              )}
              {active && needsSecondPhoto(active).length > 0 && (
                <div className="ed-error" data-testid="fold-hint">
                  Click each point in a second photo (point{needsSecondPhoto(active).length === 1 ? '' : 's'} {needsSecondPhoto(active).join(', ')}).
                </div>
              )}
              {active && active.points.length > 0 && (
                <ul className="ed-list" data-testid="curve-points">
                  {active.points.map((p, k) => (
                    <li key={k} className={k === selected ? 'active' : ''}>
                      <span>
                        <button className="link" onClick={() => setSelected(k)}>Point {k}</button>
                        <span className="ed-muted"> · {p.obs.length} photo{p.obs.length === 1 ? '' : 's'}</span>
                      </span>
                      {SHARP_VERTEX_CURVES.has(activeKey!.name) && (
                        <label className="ed-muted" title="A hard edge at this point">
                          <input type="checkbox" disabled={!editable} checked={active.sharp.includes(k)} onChange={() => set(toggleSharp(active, k))} /> sharp
                        </label>
                      )}
                      {editable && <button className="x" title="Remove this point" onClick={() => { set(removePoint(active, k)); setSelected(null); }}>×</button>}
                    </li>
                  ))}
                </ul>
              )}

              <h3>Suggest outline</h3>
              <div className="ed-field seg">
                <button
                  className={suggestArmed ? '' : 'off'}
                  disabled={!sugg.enabled || !editable || !photo || suggestBusy}
                  onClick={() => setSuggestArmed((a) => !a)}
                  data-testid="suggest"
                >
                  {suggestBusy ? 'Suggesting…' : suggestArmed ? 'Click the photo…' : 'Suggest outline'}
                </button>
                {shownSuggestion && (
                  <>
                    <button disabled={!canUse} onClick={() => takeSuggestion(false)}>Use</button>
                    <button className="off" disabled={!canUse} onClick={() => takeSuggestion(true)}>Use the other way round</button>
                    <button className="off" onClick={() => setSuggestion(null)}>Discard</button>
                  </>
                )}
              </div>
              {shownSuggestion && <p className="ed-note">Replaces the points between your first and last point, on all photos.</p>}
              {sugg.progress !== undefined && <progress className="ed-progress" max={100} value={sugg.progress} />}
              {sugg.message && <div className={segmenter.state.status === 'error' ? 'ed-error' : 'ed-note'} data-testid="suggest-status">{sugg.message}</div>}
              {suggestNote && segmenter.state.status !== 'error' && <p className="ed-note">{suggestNote}</p>}
              {shownSuggestion && !canUse && <p className="ed-note">Place the curve's first and last point on this photo, then Use fills in the points between them.</p>}
              {!sugg.message && <p className="ed-note">The first use downloads the suggestion model (once). Images stay in this browser.</p>}
            </>
          )}

          <h3>Settings</h3>
          {paramFields}
          <label className="ed-check">
            <input type="checkbox" disabled={!editable} checked={typeof params.rearSameAsFront === 'boolean' ? params.rearSameAsFront : stage === 'silhouette' || !frozenSil?.rear} onChange={(e) => param('rearSameAsFront', e.target.checked)} /> {sameLabel}
          </label>

          <h3>Check</h3>
          <button className="off" onClick={runCheck} disabled={!shownType}>Check</button>
          {checkError && <div className="ed-error">The check failed: {checkError}</div>}
          {checkShown && (checkShown.rows.length ? (
            <>
              <div className="ed-readout">Max {cm(checkShown.maxM)} · RMS {cm(checkShown.rmsM)} over {checkShown.rows.length} points</div>
              <table className="ed-numbers ed-check-table" data-testid="check-table">
                <thead><tr><td>Curve</td><td>Point</td><td>Distance</td><td>Pixels</td></tr></thead>
                <tbody>
                  {checkShown.rows.map((r) => (
                    <tr key={`${r.curveId}#${r.pointIndex}`} className={r.distM > CHECK_WARN_M ? 'bad' : ''}>
                      <td>{r.curveId}</td>
                      <td>{r.pointIndex}</td>
                      <td>{cm(r.distM)}</td>
                      <td>{r.errPx.length ? `${Math.max(...r.errPx.map((e) => e.px)).toFixed(1)} px` : '–'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          ) : (
            <p className="ed-note">Nothing to check yet: the stage has no built mesh or no resolved points.</p>
          ))}
          {solved && !solved.ok && <ul className="ed-issues" data-testid="solve-errors">{solved.errors.map((e, k) => <li key={k}>{e}</li>)}</ul>}
          {solved?.ok && solved.unresolved.length > 0 && (
            <div className="ed-error">Points that do not resolve (not used): {solved.unresolved.join(', ')}</div>
          )}
          {solved?.ok && solved.warnings.length > 0 && <ul className="ed-issues" data-testid="solve-warnings">{solved.warnings.map((w, k) => <li key={k}>{w}</li>)}</ul>}

          <div className="ed-field seg">
            {frozen ? (
              <>
                <button className="off" onClick={unfreeze}>Unfreeze</button>
                {st?.needsCheck && <button onClick={() => dispatch({ type: 'acknowledge', stage })}>Mark as checked</button>}
              </>
            ) : (
              <button disabled={!gate.enabled} title={gate.reason} onClick={freeze} data-testid="freeze">Freeze</button>
            )}
          </div>
          {!frozen && gate.reason && <div className="ed-muted">{gate.reason}</div>}
        </>
      }
    >
      {photo ? (
        <TraceCanvas
          photo={photo}
          result={cameras.get(photo.image.key)}
          overlayType={shownType ?? type}
          curves={curves}
          activeId={activeId}
          editable={editable}
          suggestion={shownSuggestion}
          placing={placing}
          hint={hint}
          onPlace={onPlace}
          onMovePoint={onMovePoint}
        />
      ) : (
        <div className="placeholder">Add a photo to trace on.</div>
      )}
    </StepLayout>
  );
}
