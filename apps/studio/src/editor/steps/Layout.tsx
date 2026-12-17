import { useMemo, useState } from 'react';
import { DOUBLE_DOOR_MIN, WARN_TOL, sideFrame, type Px } from '@vs/type-editor-core';
import { layoutAddDefault, sideRotatedToRaw, type LayoutTool } from '../editorState';
import { ImageCanvas, type Guide } from '../ImageCanvas';
import { useStoredImage } from '../images';
import { sideReferenceGuides } from './Side';
import { Issues, StepLayout, Tool, m2, type StepProps } from './shared';

const HINT: Record<LayoutTool, [string, string?]> = {
  joint: ['Click the first edge of a bellows', 'Click the other edge of the bellows'],
  door: ['Click one edge of a door', 'Click the other edge of the door'],
  bogie: ['Click the centre of a bogie'],
  pantograph: ['Click the pantograph base'],
  floor: ['Click the floor line (at the door sills)'],
  roof: ['Click the roof line'],
  doorTop: ['Click the top edge of a door opening'],
};
const V_LINE = { floor: 'floor', roof: 'roof', doorTop: 'doorTop' } as const;
/** Guide-id prefix each tool may drag: a door-edge tool must not grab the floor line. */
const TOOL_GUIDE: Record<LayoutTool, string> = { joint: 'joint:', door: 'door:', bogie: 'bogie:', pantograph: 'panto', floor: 'v:floor', roof: 'v:roof', doorTop: 'v:doorTop' };

/** Front-to-rear rank (1-based) of each value, given vehicle x (larger x = further forward). */
function ranks(xs: number[]): number[] {
  const order = xs.map((x, i) => ({ x, i })).sort((a, b) => b.x - a.x);
  const r = new Array<number>(xs.length);
  order.forEach((o, k) => (r[o.i] = k + 1));
  return r;
}

export function LayoutStep({ draft, dispatch, derived, goto }: StepProps) {
  const { img } = useStoredImage(draft.images.side);
  const [tool, setTool] = useState<LayoutTool>('joint');
  const [first, setFirst] = useState<number | null>(null);
  // Clicks place guides only while this is on: by default only when the tool has no guides yet.
  // Dragging the active tool's guides works either way.
  const [adding, setAdding] = useState(() => layoutAddDefault(draft, 'joint'));
  const [msg, setMsg] = useState<string | null>(null);
  const calib = draft.sideCalib;
  const g = draft.side;
  const L = draft.known.length;

  const frame = useMemo(() => {
    if (!calib) return undefined;
    const f = sideFrame(calib, L);
    const uF = f.rotate(calib.front)[0];
    const uR = f.rotate(calib.rear)[0];
    const sign = Math.sign(uR - uF) || 1;
    return { f, raw: sideRotatedToRaw(calib, L), uF, uR, sign, vRail: f.rotate(calib.rail[1])[1], xOf: (u: number) => L / 2 - (u - uF) * f.s * sign };
  }, [calib, L]);

  const inGap = (u: number) => g.joints.some(([a, b]) => u >= Math.min(a, b) && u <= Math.max(a, b));
  const blockBogie = () => setMsg('A bogie under a bellows gap (Jakobs bogie) is not supported yet; place it inside a section.');

  const pickTool = (t: LayoutTool) => {
    setTool(t);
    setFirst(null);
    setMsg(null);
    setAdding(layoutAddDefault(draft, t));
  };

  const onPlace = (p: Px) => {
    if (!frame || !adding) return;
    const [u, v] = frame.f.rotate(p);
    setMsg(null);
    switch (tool) {
      case 'joint':
      case 'door':
        if (first === null) {
          setFirst(u);
          return;
        }
        if (Math.abs(u - first) < 2) {
          setMsg('The two edges are on top of each other; click the other edge.');
          return;
        }
        dispatch(tool === 'joint' ? { type: 'addJoint', pair: [first, u] } : { type: 'addDoor', u0: first, u1: u });
        setFirst(null);
        return;
      case 'bogie':
        if (inGap(u)) return blockBogie();
        dispatch({ type: 'addBogie', u });
        return;
      case 'pantograph':
        dispatch({ type: 'setPantograph', u });
        setAdding(false);
        return;
      default:
        dispatch({ type: 'setV', line: V_LINE[tool], v });
        setAdding(false);
    }
  };

  const onMove = (id: string, p: Px) => {
    if (!frame) return;
    const [u, v] = frame.f.rotate(p);
    const [kind, a, b] = id.split(':');
    const i = Number(a);
    if (kind === 'joint') dispatch({ type: 'moveJoint', index: i, edge: b === '0' ? 0 : 1, u });
    else if (kind === 'door') dispatch({ type: 'moveDoorEdge', index: i, edge: b === 'u0' ? 'u0' : 'u1', u });
    else if (kind === 'bogie') {
      if (inGap(u)) blockBogie();
      else dispatch({ type: 'moveBogie', index: i, u });
    } else if (kind === 'panto') dispatch({ type: 'setPantograph', u });
    else if (kind === 'v') dispatch({ type: 'setV', line: a as 'floor' | 'roof' | 'doorTop', v });
  };

  const lay = derived && frame ? (() => {
    const s = frame.f.s;
    return {
      s,
      floor: g.floorV !== undefined ? (frame.vRail - g.floorV) * s : undefined,
      roof: g.roofV !== undefined ? (frame.vRail - g.roofV) * s : undefined,
      doorH: g.floorV !== undefined && g.doorTopV !== undefined ? (g.floorV - g.doorTopV) * s : undefined,
    };
  })() : undefined;

  const guides = useMemo<Guide[]>(() => {
    if (!calib || !frame) return [];
    const { raw, uF, uR, vRail, f, xOf } = frame;
    const s = f.s;
    const top = (g.roofV ?? vRail - 3.6 / s) - 0.35 / s;
    const bottom = vRail + 0.25 / s;
    const lo = Math.min(uF, uR) - 0.3 / s;
    const hi = Math.max(uF, uR) + 0.3 / s;
    const vline = (id: string, u: number, label?: string, color?: string): Guide => ({ id, kind: 'vline', points: [raw([u, top]), raw([u, bottom])], label, color });
    const hline = (id: string, v: number, label: string, color?: string): Guide => ({ id, kind: 'hline', points: [raw([lo, v]), raw([hi, v])], label, color });
    const out: Guide[] = sideReferenceGuides(calib, L, false);

    const jr = ranks(g.joints.map(([a, b]) => xOf((a + b) / 2)));
    g.joints.forEach(([a, b], i) => {
      out.push(vline(`joint:${i}:0`, a, `joint ${jr[i]} gap ${m2(Math.abs(a - b) * s)}`, '#ce93d8'));
      out.push(vline(`joint:${i}:1`, b, undefined, '#ce93d8'));
    });
    const dr = ranks(g.doors.map((d) => xOf((d.u0 + d.u1) / 2)));
    g.doors.forEach((d, i) => {
      const w = Math.abs(d.u1 - d.u0) * s;
      const leaves = d.leavesOverride ?? (w > DOUBLE_DOOR_MIN ? 2 : 1);
      out.push(vline(`door:${i}:u0`, d.u0, `door ${dr[i]}: ${m2(w)}, ${leaves === 2 ? 'double' : 'single'}${d.leavesOverride ? ' (set)' : ''}`, '#4fc3f7'));
      out.push(vline(`door:${i}:u1`, d.u1, undefined, '#4fc3f7'));
    });
    const br = ranks(g.bogies.map(xOf));
    g.bogies.forEach((u, i) => out.push(vline(`bogie:${i}`, u, `bogie ${br[i]}`, '#ffb74d')));
    if (g.pantograph !== undefined) out.push(vline('panto', g.pantograph, 'pantograph', '#e57373'));
    if (g.floorV !== undefined) {
      const fm = (vRail - g.floorV) * s;
      const ok = Math.abs(fm - draft.known.floorHeight) <= WARN_TOL;
      out.push(hline('v:floor', g.floorV, `floor ${m2(fm)} (known ${draft.known.floorHeight.toFixed(2)}) ${ok ? '✓' : '!'}`, ok ? '#81c784' : '#ff7043'));
    }
    if (g.roofV !== undefined) out.push(hline('v:roof', g.roofV, `roof ${m2((vRail - g.roofV) * s)}`, '#81c784'));
    if (g.doorTopV !== undefined) {
      const label = g.floorV !== undefined ? `door top: door height ${m2((g.floorV - g.doorTopV) * s)}` : 'door top (set the floor line for the door height)';
      out.push(hline('v:doorTop', g.doorTopV, label, '#81c784'));
    }
    if (first !== null) out.push({ ...vline('pending', first, 'first edge', '#ffd54a'), draggable: false, dashed: true });
    const own = TOOL_GUIDE[tool];
    return out.map((x) => (x.draggable === false || x.id.startsWith(own) ? x : { ...x, draggable: false }));
  }, [calib, frame, g, L, first, draft.known.floorHeight, tool]);

  if (!calib || !frame) {
    return (
      <StepLayout controls={<><h2>Layout</h2><p className="ed-note">Calibrate the side image first.</p><button onClick={() => goto('side')}>Go to the side image</button></>}>
        <ImageCanvas image={img} guides={[]} mode="pan" />
      </StepLayout>
    );
  }

  const hint = adding ? `${HINT[tool][first === null ? 0 : 1] ?? HINT[tool][0]}. Drag a line of this tool to move it.` : 'Drag a line of this tool to move it. Turn on "Add" to place new ones. Drag pans, wheel zooms.';
  const sorted = <T,>(xs: T[], x: (t: T) => number) => xs.map((t, i) => ({ t, i })).sort((a, b) => x(b.t) - x(a.t));

  return (
    <StepLayout
      controls={
        <>
          <h2>Layout</h2>
          <div className="ed-tools">
            <Tool value="joint" current={tool} onPick={pickTool}>Joint</Tool>
            <Tool value="door" current={tool} onPick={pickTool}>Door</Tool>
            <Tool value="bogie" current={tool} onPick={pickTool}>Bogie</Tool>
            <Tool value="pantograph" current={tool} onPick={pickTool}>Pantograph</Tool>
            <Tool value="floor" current={tool} onPick={pickTool}>Floor</Tool>
            <Tool value="roof" current={tool} onPick={pickTool}>Roof</Tool>
            <Tool value="doorTop" current={tool} onPick={pickTool}>Door top</Tool>
          </div>
          <div className="seg">
            <button
              className={adding ? '' : 'off'}
              data-testid="layout-add"
              onClick={() => {
                setAdding((x) => !x);
                setFirst(null);
              }}
            >
              {adding ? 'Adding: on' : 'Add'}
            </button>
            {first !== null && <button className="off" onClick={() => setFirst(null)}>Cancel the first edge</button>}
          </div>
          {msg && <div className="ed-error">{msg}</div>}
          <div className="ed-field">
            <div className="seg">
              <span>Image shows side</span>
              {(['L', 'R'] as const).map((sd) => (
                <button key={sd} className={g.shownSide === sd ? '' : 'off'} onClick={() => dispatch({ type: 'setShownSide', side: sd })}>{sd}</button>
              ))}
            </div>
            <label className="ed-check">
              <input type="checkbox" checked={g.mirrorSides} onChange={(e) => dispatch({ type: 'setMirror', on: e.target.checked })} />
              Same doors on the other side
            </label>
          </div>
          <h3>Joints ({g.joints.length})</h3>
          <ul className="ed-list">
            {sorted(g.joints, ([a, b]) => frame.xOf((a + b) / 2)).map(({ t: [a, b], i }, k) => (
              <li key={i}><span>joint {k + 1}: gap {m2(Math.abs(a - b) * frame.f.s)}</span><button className="x" onClick={() => dispatch({ type: 'removeJoint', index: i })}>×</button></li>
            ))}
          </ul>
          <h3>Doors ({g.doors.length})</h3>
          <ul className="ed-list">
            {sorted(g.doors, (d) => frame.xOf((d.u0 + d.u1) / 2)).map(({ t: d, i }, k) => {
              const w = Math.abs(d.u1 - d.u0) * frame.f.s;
              const leaves = d.leavesOverride ?? (w > DOUBLE_DOOR_MIN ? 2 : 1);
              return (
                <li key={i}>
                  <span>door {k + 1}: {m2(w)}</span>
                  <button className="mini off" title="Toggle single/double (back to the width rule on the second click)" onClick={() => dispatch({ type: 'toggleLeaves', index: i })}>
                    {leaves === 2 ? 'double' : 'single'}{d.leavesOverride ? ' (set)' : ''}
                  </button>
                  <button className="x" onClick={() => dispatch({ type: 'removeDoor', index: i })}>×</button>
                </li>
              );
            })}
          </ul>
          <h3>Bogies ({g.bogies.length})</h3>
          <ul className="ed-list">
            {sorted(g.bogies, frame.xOf).map(({ t: u, i }, k) => (
              <li key={i}><span>bogie {k + 1}: x {m2(frame.xOf(u))}</span><button className="x" onClick={() => dispatch({ type: 'removeBogie', index: i })}>×</button></li>
            ))}
          </ul>
          <h3>Lines</h3>
          <ul className="ed-list">
            <li>
              <span>pantograph: {g.pantograph !== undefined ? `x ${m2(frame.xOf(g.pantograph))}` : '—'}</span>
              {g.pantograph !== undefined && <button className="x" onClick={() => dispatch({ type: 'setPantograph', u: undefined })}>×</button>}
            </li>
            {(['floor', 'roof', 'doorTop'] as const).map((line) => {
              const val = line === 'floor' ? lay?.floor : line === 'roof' ? lay?.roof : lay?.doorH;
              const name = line === 'floor' ? 'floor' : line === 'roof' ? 'roof' : 'door height';
              const set = g[`${line}V`] !== undefined;
              return (
                <li key={line}>
                  <span>{name}: {val !== undefined ? m2(val) : '—'}</span>
                  {set && <button className="x" onClick={() => dispatch({ type: 'setV', line, v: undefined })}>×</button>}
                </li>
              );
            })}
          </ul>
          <button onClick={() => goto('front')}>Next: front image</button>
          <Issues items={derived.warnings.filter((w) => w.step === 'layout' || w.step === 'side')} />
        </>
      }
    >
      <ImageCanvas image={img} guides={guides} mode={adding ? 'place' : 'pan'} onPlace={onPlace} onMove={onMove} hint={hint} />
    </StepLayout>
  );
}
