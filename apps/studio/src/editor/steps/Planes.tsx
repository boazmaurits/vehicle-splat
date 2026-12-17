import { useMemo, useState } from 'react';
import { endFrame, type EndGroup, type FrontCalib, type Px, type Rect, type TypeDraft } from '@vs/type-editor-core';
import { checkFrontCalib, drawDefault, endRotatedToRaw, type RectKey, type SignKey } from '../editorState';
import { ImageCanvas, moveRectCorner, type Guide } from '../ImageCanvas';
import { useStoredImage } from '../images';
import { sideReferenceGuides } from './Side';
import { ImageUpload, Issues, NumberField, StepLayout, Tool, type StepProps } from './shared';

type View = 'front' | 'rear' | 'side';
const GROUPS: EndGroup[] = ['headlight', 'indicator', 'sign', 'fleet'];
const LABEL: Record<View, Record<string, string>> = {
  front: { headlight: 'Headlight', indicator: 'Indicator', sign: 'Destination sign', fleet: 'Fleet number' },
  rear: { headlight: 'Tail light', indicator: 'Brake light', sign: 'Rear sign', fleet: 'Fleet number' },
  side: { sideSign: 'Side sign' },
};
const COLOR: Record<string, string> = { headlight: '#fff59d', indicator: '#ffb74d', sign: '#4fc3f7', fleet: '#ce93d8', sideSign: '#4fc3f7' };
const MIRRORED = new Set(['headlight', 'indicator']);
const NO_CLICKS: Px[] = [];

const CLICKS = ['left extreme (widest point, image left)', 'right extreme (widest point, image right)', 'rail point 1', 'rail point 2'];
const SHORT = ['left', 'right', 'rail 1', 'rail 2'];
const toCalib = (c: Px[]): FrontCalib => ({ left: c[0], right: c[1], rail: [c[2], c[3]] });
const fromCalib = (c: FrontCalib): Px[] => [c.left, c.right, c.rail[0], c.rail[1]];

const keyOf = (view: View, group: string): RectKey => (view === 'side' ? 'sideSign' : view === 'rear' ? (`rear:${group}` as RectKey) : (group as RectKey));

function rectOf(d: TypeDraft, key: RectKey): Rect | undefined {
  if (key === 'sideSign') return d.side.sideSign?.rect;
  const [view, g] = key.startsWith('rear:') ? (['rear', key.slice(5)] as const) : (['front', key] as const);
  const end = d[view];
  return g === 'sign' ? end.sign?.rect : end[g as Exclude<EndGroup, 'sign'>];
}

/** The base type's sign for a side, whose id and cols/rows win over the guide (derive.ts signMeta). */
function baseSign(d: TypeDraft, side: 'front' | 'rear' | 'L' | 'R') {
  return d.base?.sections.flatMap((s) => s.signs).find((s) => s.side === side);
}

export function PlanesStep({ draft, dispatch, derived, goto }: StepProps) {
  const rs = draft.rearSameAsFront;
  const [viewSel, setViewSel] = useState<View>('front');
  const view: View = viewSel === 'rear' && rs ? 'front' : viewSel;
  const [groupSel, setGroupSel] = useState<string>('headlight');
  const group = view === 'side' ? 'sideSign' : groupSel === 'sideSign' ? 'headlight' : groupSel;
  const key = keyOf(view, group);
  // A drag draws a rectangle only while this is on: by default only when the group has nothing yet
  // (no rectangle, no plane in the opened type); otherwise a drag pans. Reset on every switch.
  const [drawing, setDrawing] = useState(() => drawDefault(draft, key));
  const setView = (v: View) => {
    setViewSel(v);
    const vv: View = v === 'rear' && rs ? 'front' : v;
    setDrawing(drawDefault(draft, keyOf(vv, vv === 'side' ? 'sideSign' : group === 'sideSign' ? 'headlight' : group)));
  };
  const setGroup = (g: string) => {
    setGroupSel(g);
    setDrawing(drawDefault(draft, keyOf(view, g)));
  };
  const imageView = view;
  const { img, error: imgError } = useStoredImage(draft.images[imageView]);
  const calib = view === 'side' ? draft.sideCalib : view === 'front' ? draft.frontCalib : draft.rearCalib;
  const L = draft.known.length;
  const W = draft.known.width;

  // Rear calibration clicks (local until all four pass the guard). Never via completeWayB.
  const [clicks, setClicks] = useState<Px[] | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const placingRear = view === 'rear' && (clicks !== null || !draft.rearCalib);
  const rearClicks = clicks ?? NO_CLICKS;

  const commitRear = (c: FrontCalib): boolean => {
    const err = checkFrontCalib(c);
    if (err) {
      setMsg(err);
      return false;
    }
    setMsg(null);
    dispatch({ type: 'setCalib', view: 'rear', calib: c });
    return true;
  };

  const onPlace = (p: Px) => {
    if (!placingRear) return;
    const next = [...rearClicks, p];
    if (next.length < 4) {
      setClicks(next);
      setMsg(null);
      return;
    }
    setClicks(commitRear(toCalib(next)) ? null : []);
  };

  const onDraw = (r: Rect) => {
    if (!calib || placingRear || !drawing) return;
    dispatch({ type: 'setRect', key, rect: r });
    setDrawing(false);
  };

  const onMove = (id: string, p: Px, vertex?: number) => {
    if (view === 'rear' && id.startsWith('cal:') && draft.rearCalib) {
      const pts = fromCalib(draft.rearCalib);
      pts[Number(id.slice(4))] = p;
      commitRear(toCalib(pts));
      return;
    }
    const r = rectOf(draft, key);
    if (id === `rect:${key}` && r && vertex !== undefined) dispatch({ type: 'setRect', key, rect: moveRectCorner(r, vertex, p) });
  };

  const guides = useMemo<Guide[]>(() => {
    if (placingRear) return rearClicks.map((p, k) => ({ id: `click:${k}`, kind: 'point', points: [p], label: SHORT[k], draggable: false }));
    if (!calib) return [];
    const out: Guide[] = [];
    if (view === 'side') {
      out.push(...sideReferenceGuides(draft.sideCalib!, L, false));
    } else {
      const c = calib as FrontCalib;
      const f = endFrame(c, W, view);
      const raw = endRotatedToRaw(c, W, view);
      const uL = f.rotate(c.left)[0];
      const uR = f.rotate(c.right)[0];
      const vRail = f.rotate(c.rail[1])[1];
      const top = vRail - 4.2 / f.s;
      out.push(
        { id: 'ref:l', kind: 'vline', points: [raw([uL, top]), raw([uL, vRail])], color: '#9aa3b2', dashed: true, draggable: false },
        { id: 'ref:r', kind: 'vline', points: [raw([uR, top]), raw([uR, vRail])], color: '#9aa3b2', dashed: true, draggable: false },
        { id: 'ref:rail', kind: 'hline', points: [raw([uL, vRail]), raw([uR, vRail])], color: '#9aa3b2', dashed: true, draggable: false },
      );
      if (view === 'rear') fromCalib(c).forEach((p, k) => out.push({ id: `cal:${k}`, kind: 'point', points: [p], label: k < 2 ? undefined : SHORT[k] }));
      // Mirrored partners of the lamps, as derive.ts places them (z -> -z).
      for (const g of GROUPS) {
        const r = rectOf(draft, keyOf(view, g));
        if (!r || !MIRRORED.has(g)) continue;
        const m = r.map((p) => {
          const v = f.toVehicle(p);
          return f.toPx(-v.z, v.y);
        }) as Rect;
        out.push({ id: `mirror:${g}`, kind: 'rect', points: m, color: COLOR[g], dashed: true, draggable: false });
      }
    }
    for (const g of view === 'side' ? ['sideSign'] : GROUPS) {
      const k = keyOf(view, g);
      const r = rectOf(draft, k);
      if (!r) continue;
      out.push({ id: `rect:${k}`, kind: 'rect', points: r, color: COLOR[g], label: LABEL[view][g], draggable: k === key });
    }
    return out;
  }, [placingRear, rearClicks, calib, view, draft, L, W, key]);

  // Sign resolution: the base sign wins when there is one (read-only then).
  const signKey: SignKey | undefined = group === 'sign' ? (view === 'rear' ? 'rear:sign' : 'sign') : group === 'sideSign' ? 'sideSign' : undefined;
  const signGuide = signKey === 'sideSign' ? draft.side.sideSign : signKey === 'rear:sign' ? draft.rear.sign : signKey === 'sign' ? draft.front.sign : undefined;
  const bSign = signKey && baseSign(draft, signKey === 'sideSign' ? draft.side.shownSide : signKey === 'rear:sign' ? 'rear' : 'front');

  const hint = !img
    ? undefined
    : placingRear
      ? `Click the ${CLICKS[rearClicks.length]} (${rearClicks.length + 1}/4)`
      : !calib
        ? `Calibrate the ${view} image first.`
        : drawing
          ? `Drag a rectangle around the ${LABEL[view][group].toLowerCase()}${MIRRORED.has(group) ? ' (one side; it is mirrored)' : ''}. Shift+drag pans, wheel zooms.`
          : `Drag a corner to adjust. Turn on "Draw rectangle" to draw a new one. Drag pans, wheel zooms.`;

  const views: View[] = rs ? ['front', 'side'] : ['front', 'rear', 'side'];
  const groups = view === 'side' ? ['sideSign'] : GROUPS;
  const current = rectOf(draft, key);

  return (
    <StepLayout
      controls={
        <>
          <h2>Lamps, signs and fleet number</h2>
          <label className="ed-check">
            <input type="checkbox" checked={rs} onChange={(e) => dispatch({ type: 'setRearSame', on: e.target.checked })} /> Rear same as front
          </label>
          <div className="seg">
            {views.map((v) => (
              <Tool key={v} value={v} current={view} onPick={setView}>
                {v === 'front' ? 'Front image' : v === 'rear' ? 'Rear image' : 'Side image'}
              </Tool>
            ))}
          </div>
          {view === 'rear' && (
            <>
              <p className="ed-note">Optional: a rear image for the tail and brake lights, the rear sign and the fleet number. On the rear image, vehicle right appears on the image's right.</p>
              <ImageUpload view="rear" draft={draft} dispatch={dispatch} onLoaded={() => setClicks([])} />
              {imgError && <div className="ed-error">{imgError}</div>}
              {placingRear ? (
                <div className="ed-field">
                  <ol className="ed-clicks">
                    {CLICKS.map((c, k) => (
                      <li key={c} className={k < rearClicks.length ? 'done' : k === rearClicks.length ? 'now' : ''}>{c}</li>
                    ))}
                  </ol>
                  {draft.rearCalib && <button className="off" onClick={() => setClicks(null)}>Cancel (keep the current calibration)</button>}
                </div>
              ) : (
                <button className="off" onClick={() => setClicks([])} disabled={!img}>Redo the rear calibration clicks</button>
              )}
              {msg && <div className="ed-error">{msg}</div>}
            </>
          )}
          {!placingRear && (
            <div className="ed-field">
              <div className="seg">
                {groups.map((g) => (
                  <Tool key={g} value={g} current={group} onPick={setGroup}>
                    {LABEL[view][g]}
                    {rectOf(draft, keyOf(view, g)) ? ' ✓' : ''}
                  </Tool>
                ))}
              </div>
              <div className="seg" style={{ marginTop: 6 }}>
                <button className={drawing ? '' : 'off'} disabled={!calib} data-testid="draw-rect" onClick={() => setDrawing((x) => !x)}>
                  {drawing ? 'Drawing rectangle: on' : 'Draw rectangle'}
                </button>
                <button
                  className="off"
                  disabled={!current && !(draft.base && draft.touched.planes.includes(key))}
                  data-testid="remove-rect"
                  title={draft.base ? 'Back to the opened type' : undefined}
                  onClick={() => dispatch({ type: 'setRect', key, rect: undefined })}
                >
                  {draft.base ? 'Revert to the opened type' : 'Remove rectangle'}
                </button>
              </div>
            </div>
          )}
          {signKey && !placingRear && (
            <div className="ed-field">
              {bSign ? (
                <>
                  <div className="ed-readout">Dots: {bSign.cols} × {bSign.rows}</div>
                  <p className="ed-note">Kept from the opened type: its sign resolution wins over the editor's.</p>
                </>
              ) : signGuide ? (
                <>
                  <NumberField label="Columns" value={signGuide.cols} step={1} unit="dots" onCommit={(v) => dispatch({ type: 'setSignSize', key: signKey, cols: v, rows: signGuide.rows })} />
                  <NumberField label="Rows" value={signGuide.rows} step={1} unit="dots" onCommit={(v) => dispatch({ type: 'setSignSize', key: signKey, cols: signGuide.cols, rows: v })} />
                </>
              ) : (
                <p className="ed-note">Draw the sign to set its dot resolution.</p>
              )}
            </div>
          )}
          <p className="ed-note">Door lights are generated above every door.</p>
          <button onClick={() => goto('check')}>Next: check</button>
          <Issues items={derived.warnings.filter((w) => w.step === 'planes')} />
        </>
      }
    >
      <ImageCanvas
        key={view}
        image={img}
        guides={guides}
        mode={placingRear ? 'place' : calib && drawing ? 'draw' : 'pan'}
        onPlace={onPlace}
        onDraw={onDraw}
        onMove={onMove}
        hint={hint}
      />
    </StepLayout>
  );
}
