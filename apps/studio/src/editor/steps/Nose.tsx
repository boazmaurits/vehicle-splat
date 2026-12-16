import { useMemo, useState } from 'react';
import { noseFrom, sideFrame, type Px } from '@vs/type-editor-core';
import { WIDTH_SCALE_MAX, WIDTH_SCALE_MIN, sideRotatedToRaw } from '../editorState';
import { ImageCanvas, type Guide } from '../ImageCanvas';
import { useStoredImage } from '../images';
import { sideReferenceGuides } from './Side';
import { Issues, StepLayout, Tool, m2, type StepProps } from './shared';

type End = 'front' | 'rear';
const COLOR: Record<End, string> = { front: '#ff8a65', rear: '#ba68c8' };

export function NoseStep({ draft, dispatch, derived, goto }: StepProps) {
  const { img } = useStoredImage(draft.images.side);
  const calib = draft.sideCalib;
  const g = draft.side;
  const L = draft.known.length;
  const F = draft.known.floorHeight;
  const same = g.rearNoseSameAsFront;
  const [end, setEnd] = useState<End>('front');
  const active: End = same ? 'front' : end;
  const pts = (e: End) => (e === 'front' ? g.noseFront : g.noseRear) ?? [];
  const points = pts(active);
  // Clicks add points only while this is on: by default only for an empty nose, so a stray click
  // cannot extend a finished (or way-B placed) nose.
  const [adding, setAdding] = useState(points.length === 0);

  const pick = (e: End) => {
    setEnd(e);
    setAdding(pts(e).length === 0);
  };
  const set = (e: End, ps: Px[] | undefined) => dispatch({ type: 'setNose', end: e, points: ps });

  const onPlace = (p: Px) => {
    if (calib && adding) set(active, [...points, p]);
  };
  const onMove = (id: string, p: Px, vertex?: number) => {
    if (id !== `nose:${active}` || vertex === undefined) return;
    set(active, points.map((q, k) => (k === vertex ? p : q)));
  };

  const height = derived.type?.specs.height;
  /** Nose length and the clear distance to the first door, per end (vehicle metres). */
  const info = (e: End) => {
    const ps = pts(e);
    if (!calib || ps.length < 2 || height === undefined) return undefined;
    const f = sideFrame(calib, L);
    try {
      const n = noseFrom(ps.map((p) => f.toVehicle(p)), e === 'front', F, height, g.widthScaleTip);
      const t = derived.type!;
      const sec = e === 'front' ? t.sections[0] : t.sections[t.sections.length - 1];
      const fromEnd = sec.doors.map((d) => sec.length / 2 - (e === 'front' ? d.x + d.width / 2 : -(d.x - d.width / 2)));
      return { length: n.length, stations: n.stations.length, door: fromEnd.length ? Math.min(...fromEnd) : undefined };
    } catch {
      return undefined;
    }
  };

  const guides = useMemo<Guide[]>(() => {
    if (!calib) return [];
    const out = sideReferenceGuides(calib, L, false);
    const f = sideFrame(calib, L);
    const raw = sideRotatedToRaw(calib, L);
    const uF = f.rotate(calib.front)[0];
    const uR = f.rotate(calib.rear)[0];
    const lo = Math.min(uF, uR) - 0.3 / f.s;
    const hi = Math.max(uF, uR) + 0.3 / f.s;
    if (g.roofV !== undefined) out.push({ id: 'ref:roof', kind: 'hline', points: [raw([lo, g.roofV]), raw([hi, g.roofV])], color: '#81c784', dashed: true, draggable: false, label: 'roof' });
    for (const e of ['front', 'rear'] as const) {
      const ps = pts(e);
      if (!ps.length || (e === 'rear' && same)) continue;
      out.push({ id: `nose:${e}`, kind: 'polyline', points: ps, color: COLOR[e], draggable: e === active, label: `${e} nose: ${ps.length} point${ps.length === 1 ? '' : 's'}` });
    }
    return out;
    // pts reads g; listing g covers it.
  }, [calib, L, g, same, active]);

  const fi = info('front');
  const ri = same ? undefined : info('rear');
  const line = (label: string, x: ReturnType<typeof info>) =>
    x && (
      <div>
        {label}: length {m2(x.length)}, {x.stations} stations
        {x.door !== undefined && (
          <span className={x.length > x.door ? 'ed-error' : ''}> · first door {m2(x.door)} from the end{x.length > x.door ? ' (the nose reaches the door)' : ''}</span>
        )}
      </div>
    );

  const hint = !img
    ? undefined
    : !calib
      ? 'Calibrate the side image first (step 1).'
      : adding
        ? `Click the top outline of the ${active} nose, from where the roof starts to drop to the tip (${points.length} point${points.length === 1 ? '' : 's'}). Drag a point to move it.`
        : 'Drag a point to adjust it. Wheel zooms, drag pans.';

  return (
    <StepLayout
      controls={
        <>
          <h2>Nose</h2>
          {draft.base && <p className="ed-note">Opened type: the nose is kept from the type until you change a point, the slider or the rear-cab toggle.</p>}
          <label className="ed-check">
            <input type="checkbox" checked={same} onChange={(e) => dispatch({ type: 'setRearNoseSame', on: e.target.checked })} /> Rear cab is the same
          </label>
          {!same && (
            <div className="seg">
              <Tool value="front" current={active} onPick={pick}>Front nose</Tool>
              <Tool value="rear" current={active} onPick={pick}>Rear nose</Tool>
            </div>
          )}
          <div className="ed-field seg">
            <button className={adding ? '' : 'off'} disabled={!calib} onClick={() => setAdding((a) => !a)}>{adding ? 'Adding points: on' : 'Add points'}</button>
            <button className="off" disabled={!points.length} onClick={() => set(active, points.length > 1 ? points.slice(0, -1) : undefined)}>Undo point</button>
            <button
              className="off"
              disabled={!points.length}
              onClick={() => {
                set(active, undefined);
                setAdding(true);
              }}
            >
              Clear
            </button>
          </div>
          <label className="ed-range">
            <span>Width at the tip (widthScale)</span>
            <input
              type="range"
              min={WIDTH_SCALE_MIN}
              max={WIDTH_SCALE_MAX}
              step={0.01}
              value={g.widthScaleTip}
              data-testid="width-scale"
              onChange={(e) => dispatch({ type: 'setWidthScaleTip', value: Number(e.target.value) })}
            />
            <span className="ed-readout">{g.widthScaleTip.toFixed(2)}</span>
          </label>
          <p className="ed-note">The plan taper can't be seen from the side; check it in the 3D view.</p>
          <div className="ed-readout">
            {line(same ? 'Nose (both ends)' : 'Front nose', fi)}
            {line('Rear nose', ri)}
          </div>
          <button onClick={() => goto('planes')}>Next: lamps &amp; signs</button>
          <Issues items={derived.warnings.filter((w) => w.step === 'nose')} />
        </>
      }
    >
      <ImageCanvas image={img} guides={guides} mode={calib && adding ? 'place' : 'pan'} onPlace={onPlace} onMove={onMove} hint={hint} />
    </StepLayout>
  );
}
