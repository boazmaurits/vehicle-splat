import { useMemo, useState } from 'react';
import { sideFrame, type Px, type SideCalib } from '@vs/type-editor-core';
import { checkSideCalib, needsRecalibChoice, sideRotatedToRaw } from '../editorState';
import { ImageCanvas, type Guide } from '../ImageCanvas';
import { useStoredImage } from '../images';
import { ImageUpload, Issues, NumberField, RecalibChoice, StepLayout, completeWayB, m2, type StepProps } from './shared';

const CLICKS = ['front end of the body', 'rear end of the body', 'rail point 1 (under a front wheel)', 'rail point 2 (under a rear wheel)'];
const SHORT = ['front end', 'rear end', 'rail 1', 'rail 2'];

const toCalib = (c: Px[]): SideCalib => ({ front: c[0], rear: c[1], rail: [c[2], c[3]] });
const fromCalib = (c: SideCalib): Px[] => [c.front, c.rear, c.rail[0], c.rail[1]];

/** Rail tilt in degrees, folded like the core (a rail clicked right to left is the same line). */
export function tiltDeg(rail: [Px, Px]): number {
  let t = Math.atan2(rail[1][1] - rail[0][1], rail[1][0] - rail[0][0]);
  if (t > Math.PI / 2) t -= Math.PI;
  else if (t <= -Math.PI / 2) t += Math.PI;
  return (t * 180) / Math.PI;
}

/** Tilt-corrected reference guides for a side calibration: verticals at the ends and the rail line. */
export function sideReferenceGuides(c: SideCalib, length: number, draggable: boolean): Guide[] {
  const f = sideFrame(c, length);
  const raw = sideRotatedToRaw(c, length);
  const uF = f.rotate(c.front)[0];
  const uR = f.rotate(c.rear)[0];
  const vRail = f.rotate(c.rail[1])[1];
  const top = vRail - 4.6 / f.s;
  const bottom = vRail + 0.4 / f.s;
  const lo = Math.min(uF, uR) - 0.6 / f.s;
  const hi = Math.max(uF, uR) + 0.6 / f.s;
  const guides: Guide[] = [
    { id: 'ref:front', kind: 'vline', points: [raw([uF, top]), raw([uF, bottom])], color: '#9aa3b2', dashed: true, draggable: false },
    { id: 'ref:rear', kind: 'vline', points: [raw([uR, top]), raw([uR, bottom])], color: '#9aa3b2', dashed: true, draggable: false },
    {
      id: 'ref:rail',
      kind: 'hline',
      points: [raw([lo, vRail]), raw([hi, vRail])],
      color: '#9aa3b2',
      dashed: true,
      draggable: false,
      label: `rail y = 0 · tilt ${tiltDeg(c.rail).toFixed(2)}° · ${m2(length)} at ${(f.s * 1000).toFixed(2)} mm/px`,
      labelOffset: [-330, 24],
    },
  ];
  if (draggable) {
    fromCalib(c).forEach((p, k) =>
      guides.push({
        id: `cal:${k}`,
        kind: 'point',
        points: [p],
        label: SHORT[k],
      }),
    );
  }
  return guides;
}

export function SideStep(props: StepProps) {
  const { draft, dispatch, derived, goto, calibOnly } = props;
  const { img, error: imgError } = useStoredImage(draft.images.side);
  const [clicks, setClicks] = useState<Px[] | null>(draft.sideCalib ? null : []);
  const [msg, setMsg] = useState<string | null>(null);
  /** Way B: ask how to treat edited guides after a calibration change. */
  const [ask, setAsk] = useState(false);
  const calib = draft.sideCalib;
  const L = draft.known.length;
  const placing = clicks !== null;

  const commit = (c: SideCalib): boolean => {
    const err = checkSideCalib(c);
    if (err) {
      setMsg(err);
      return false;
    }
    setMsg(null);
    if (completeWayB(props, c, draft.frontCalib)) return true;
    if (needsRecalibChoice(draft)) setAsk(true);
    dispatch({ type: 'setCalib', view: 'side', calib: c });
    return true;
  };

  const onPlace = (p: Px) => {
    if (!clicks) return;
    const next = [...clicks, p];
    if (next.length === 2 && Math.abs(next[1][0] - next[0][0]) < 1 && Math.abs(next[1][1] - next[0][1]) < 1) {
      setMsg('The front and rear end clicks are identical; click the rear end again.');
      return;
    }
    if (next.length < 4) {
      setClicks(next);
      setMsg(null);
      return;
    }
    if (commit(toCalib(next))) {
      setClicks(null);
      if (calibOnly && !draft.frontCalib) goto('front');
    } else {
      setClicks([]);
    }
  };

  const onMove = (id: string, p: Px) => {
    if (!calib || !id.startsWith('cal:')) return;
    const pts = fromCalib(calib);
    pts[Number(id.slice(4))] = p;
    commit(toCalib(pts));
  };

  const guides = useMemo<Guide[]>(() => {
    if (placing) return clicks.map((p, k) => ({ id: `click:${k}`, kind: 'point', points: [p], label: SHORT[k], draggable: false }));
    return calib ? sideReferenceGuides(calib, L, true) : [];
  }, [placing, clicks, calib, L]);

  const s = calib ? sideFrame(calib, L).s : undefined;
  const hint = !img ? undefined : placing ? `Click the ${CLICKS[clicks.length]} (${clicks.length + 1}/4)` : 'Drag a point to adjust it. Wheel zooms, drag pans.';

  return (
    <StepLayout
      controls={
        <>
          <h2>Side image and scale</h2>
          {calibOnly && <p className="ed-note">Opened type: only the calibration clicks are needed here, then the front image.</p>}
          <ImageUpload view="side" draft={draft} dispatch={dispatch} onLoaded={() => setClicks([])} />
          {imgError && <div className="ed-error">{imgError}</div>}
          {!calibOnly && <NumberField label="Known length" value={L} onCommit={(v) => dispatch({ type: 'setKnown', known: { length: v } })} />}
          {s !== undefined && (
            <div className="ed-readout">
              <div>Scale: {(s * 1000).toFixed(2)} mm/px</div>
              <div>Tilt: {tiltDeg(calib!.rail).toFixed(2)}°</div>
            </div>
          )}
          {placing ? (
            <div className="ed-field">
              <ol className="ed-clicks">
                {CLICKS.map((c, k) => (
                  <li key={c} className={k < clicks.length ? 'done' : k === clicks.length ? 'now' : ''}>
                    {c}
                  </li>
                ))}
              </ol>
              {calib && (
                <button className="off" onClick={() => setClicks(null)}>
                  Cancel (keep the current calibration)
                </button>
              )}
            </div>
          ) : (
            <button className="off" onClick={() => setClicks([])} disabled={!img}>
              Redo the calibration clicks
            </button>
          )}
          {msg && <div className="ed-error">{msg}</div>}
          {ask && <RecalibChoice dispatch={dispatch} onDone={() => setAsk(false)} />}
          {calib && !calibOnly && (
            <button onClick={() => goto('layout')}>Next: layout</button>
          )}
          <Issues items={derived.warnings.filter((w) => w.step === 'side')} />
        </>
      }
    >
      <ImageCanvas image={img} guides={guides} mode={placing ? 'place' : 'pan'} onPlace={onPlace} onMove={onMove} hint={hint} />
    </StepLayout>
  );
}
