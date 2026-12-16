import { useMemo, useState } from 'react';
import { MIN_OUTLINE_POINTS, WARN_TOL, deriveLayout, endFrame, type FrontCalib, type Px } from '@vs/type-editor-core';
import { checkFrontCalib, endRotatedToRaw, needsRecalibChoice } from '../editorState';
import { ImageCanvas, type Guide } from '../ImageCanvas';
import { useStoredImage } from '../images';
import { tiltDeg } from './Side';
import { ImageUpload, Issues, NumberField, RecalibChoice, StepLayout, completeWayB, m2, type StepProps } from './shared';

const CLICKS = ['left extreme (widest point, image left)', 'right extreme (widest point, image right)', 'rail point 1', 'rail point 2'];
const SHORT = ['left', 'right', 'rail 1', 'rail 2'];
const toCalib = (c: Px[]): FrontCalib => ({ left: c[0], right: c[1], rail: [c[2], c[3]] });
const fromCalib = (c: FrontCalib): Px[] => [c.left, c.right, c.rail[0], c.rail[1]];

export function FrontStep(props: StepProps) {
  const { draft, dispatch, derived, goto, calibOnly } = props;
  const { img, error: imgError } = useStoredImage(draft.images.front);
  const [clicks, setClicks] = useState<Px[] | null>(draft.frontCalib ? null : []);
  const [msg, setMsg] = useState<string | null>(null);
  /** Way B: ask how to treat edited guides after a calibration change. */
  const [ask, setAsk] = useState(false);
  const calib = draft.frontCalib;
  const W = draft.known.width;
  const placing = clicks !== null;
  const outline = draft.front.outline ?? [];
  // Clicks add outline points only while this is on: by default only for an empty outline, so a
  // stray click cannot extend a finished outline (or one placed from an opened type).
  const [adding, setAdding] = useState(outline.length === 0);

  const commit = (c: FrontCalib): boolean => {
    const err = checkFrontCalib(c);
    if (err) {
      setMsg(err);
      return false;
    }
    setMsg(null);
    if (completeWayB(props, draft.sideCalib, c)) return true;
    if (needsRecalibChoice(draft)) setAsk(true);
    dispatch({ type: 'setCalib', view: 'front', calib: c });
    return true;
  };

  const onPlace = (p: Px) => {
    if (clicks) {
      const next = [...clicks, p];
      if (next.length === 2 && Math.abs(next[1][0] - next[0][0]) < 1 && Math.abs(next[1][1] - next[0][1]) < 1) {
        setMsg('The left and right extreme clicks are identical; click the right extreme again.');
        return;
      }
      if (next.length < 4) {
        setClicks(next);
        setMsg(null);
        return;
      }
      setClicks(commit(toCalib(next)) ? null : []);
      return;
    }
    if (calib && !calibOnly && adding) dispatch({ type: 'setOutline', view: 'front', points: [...outline, p] });
  };

  const onMove = (id: string, p: Px, vertex?: number) => {
    if (!calib) return;
    if (id.startsWith('cal:')) {
      const pts = fromCalib(calib);
      pts[Number(id.slice(4))] = p;
      commit(toCalib(pts));
    } else if (id === 'outline' && vertex !== undefined) {
      dispatch({ type: 'setOutline', view: 'front', points: outline.map((q, k) => (k === vertex ? p : q)) });
    }
  };

  const sideRoof = useMemo(() => deriveLayout(draft).layout.height, [draft]);
  const roof = useMemo(() => {
    if (!calib || !outline.length) return undefined;
    const f = endFrame(calib, W, 'front');
    return Math.max(...outline.map((p) => f.toVehicle(p).y));
  }, [calib, outline, W]);

  const guides = useMemo<Guide[]>(() => {
    if (placing) return clicks.map((p, k) => ({ id: `click:${k}`, kind: 'point', points: [p], label: SHORT[k], draggable: false }));
    if (!calib) return [];
    const f = endFrame(calib, W, 'front');
    const raw = endRotatedToRaw(calib, W, 'front');
    const uL = f.rotate(calib.left)[0];
    const uR = f.rotate(calib.right)[0];
    const vRail = f.rotate(calib.rail[1])[1];
    const vWide = (f.rotate(calib.left)[1] + f.rotate(calib.right)[1]) / 2;
    const top = vRail - 4.2 / f.s;
    const bottom = vRail + 0.3 / f.s;
    const lo = Math.min(uL, uR) - 0.4 / f.s;
    const hi = Math.max(uL, uR) + 0.4 / f.s;
    const out: Guide[] = [
      { id: 'ref:l', kind: 'vline', points: [raw([uL, top]), raw([uL, bottom])], color: '#9aa3b2', dashed: true, draggable: false },
      { id: 'ref:r', kind: 'vline', points: [raw([uR, top]), raw([uR, bottom])], color: '#9aa3b2', dashed: true, draggable: false },
      { id: 'ref:rail', kind: 'hline', points: [raw([lo, vRail]), raw([hi, vRail])], color: '#9aa3b2', dashed: true, draggable: false, label: `rail y = 0 · tilt ${tiltDeg(calib.rail).toFixed(2)}°` },
      { id: 'ref:width', kind: 'hline', points: [raw([uL, vWide]), raw([uR, vWide])], color: '#9aa3b2', draggable: false, label: `width ${m2(W)} · ${(f.s * 1000).toFixed(2)} mm/px` },
    ];
    fromCalib(calib).forEach((p, k) => out.push({ id: `cal:${k}`, kind: 'point', points: [p], label: k < 2 ? undefined : SHORT[k] }));
    if (outline.length) {
      let label = `outline: ${outline.length} point${outline.length === 1 ? '' : 's'}${outline.length < MIN_OUTLINE_POINTS ? ` (min ${MIN_OUTLINE_POINTS})` : ''}`;
      if (roof !== undefined) {
        label += ` · roof ${m2(roof)}`;
        if (sideRoof !== undefined) label += ` (side ${sideRoof.toFixed(2)}) ${Math.abs(roof - sideRoof) <= WARN_TOL ? '✓' : '!'}`;
      }
      out.push({ id: 'outline', kind: 'polyline', points: outline, label });
    }
    return out;
  }, [placing, clicks, calib, W, outline, roof, sideRoof]);

  const hint = !img
    ? undefined
    : placing
      ? `Click the ${CLICKS[clicks.length]} (${clicks.length + 1}/4)`
      : calibOnly || !adding
        ? 'Drag a point to adjust it. Wheel zooms, drag pans.'
        : `Click the outline: one half, bottom centre up to roof centre (${outline.length}/${MIN_OUTLINE_POINTS}+). Drag a point to move it.`;

  return (
    <StepLayout
      controls={
        <>
          <h2>Front image and cross-section</h2>
          {calibOnly && <p className="ed-note">Opened type: after these calibration clicks every guide is placed from the type and the editor opens Check.</p>}
          <ImageUpload view="front" draft={draft} dispatch={dispatch} onLoaded={() => setClicks([])} />
          {imgError && <div className="ed-error">{imgError}</div>}
          {!calibOnly && <NumberField label="Known width" value={W} onCommit={(v) => dispatch({ type: 'setKnown', known: { width: v } })} />}
          {placing ? (
            <div className="ed-field">
              <ol className="ed-clicks">
                {CLICKS.map((c, k) => (
                  <li key={c} className={k < clicks.length ? 'done' : k === clicks.length ? 'now' : ''}>{c}</li>
                ))}
              </ol>
              {calib && <button className="off" onClick={() => setClicks(null)}>Cancel (keep the current calibration)</button>}
            </div>
          ) : (
            <button className="off" onClick={() => setClicks([])} disabled={!img}>Redo the calibration clicks</button>
          )}
          {msg && <div className="ed-error">{msg}</div>}
          {ask && <RecalibChoice dispatch={dispatch} onDone={() => setAsk(false)} />}
          {calib && !calibOnly && !placing && (
            <div className="ed-field">
              <p className="ed-note">
                Outline: click the vehicle's right half (it appears on the image's left; either half works) from the bottom centre up to the roof
                centre, at least {MIN_OUTLINE_POINTS} points. It is mirrored automatically.
              </p>
              <div className="seg">
                <button className={adding ? '' : 'off'} onClick={() => setAdding((a) => !a)}>{adding ? 'Adding points: on' : 'Add points'}</button>
                <button className="off" disabled={!outline.length} onClick={() => dispatch({ type: 'setOutline', view: 'front', points: outline.slice(0, -1) })}>Undo point</button>
                <button
                  className="off"
                  disabled={!outline.length}
                  onClick={() => {
                    dispatch({ type: 'setOutline', view: 'front', points: undefined });
                    setAdding(true);
                  }}
                >
                  Clear outline
                </button>
              </div>
              {roof !== undefined && (
                <div className="ed-readout">
                  Roof here {m2(roof)}
                  {sideRoof !== undefined ? `, side image ${m2(sideRoof)}` : ' (no roof line on the side image yet)'}
                </div>
              )}
            </div>
          )}
          {calib && !calibOnly && <button onClick={() => goto('nose')}>Next: nose</button>}
          <Issues items={derived.warnings.filter((w) => w.step === 'front')} />
        </>
      }
    >
      <ImageCanvas image={img} guides={guides} mode={placing || (calib && !calibOnly && adding) ? 'place' : 'pan'} onPlace={onPlace} onMove={onMove} hint={hint} />
    </StepLayout>
  );
}
