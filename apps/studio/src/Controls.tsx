import type { VehicleOption } from './preview/vehicleOptions';
import { LIGHT_NAMES, type LightName } from '@vs/vehicle-type';

export type BendMode = 'joints' | 'curve';

export interface StudioState {
  mode: BendMode;
  joints: number[];
  radius: number;
  position: number;
  doors: Record<string, boolean>;
  pantograph: number;
  lights: Record<LightName, boolean>;
  route: string;
  line1: string;
  line2: string;
  fleet: string;
}

export function initialState(jointCount: number, doorIds: string[]): StudioState {
  return {
    mode: 'joints',
    joints: Array.from({ length: jointCount }, () => 0),
    radius: 25,
    position: 40,
    doors: Object.fromEntries(doorIds.map((d) => [d, false])),
    pantograph: 0,
    lights: Object.fromEntries(LIGHT_NAMES.map((n) => [n, n === 'signBacklight'])) as Record<LightName, boolean>, // signs start lit
    route: '25',
    line1: 'Amstelveen',
    line2: 'Westwijk',
    fleet: '3051',
  };
}

interface Props {
  options: VehicleOption[];
  selected: number;
  onPick: (index: number) => void;
  /** Set when the selected vehicle is stored in this browser. */
  onRemove?: () => void;
  state: StudioState;
  onChange: (patch: Partial<StudioState>) => void;
  onExport: () => void;
  exporting: boolean;
}

function Slider(p: { label: string; min: number; max: number; step: number; value: number; unit?: string; onChange: (v: number) => void }) {
  return (
    <label>
      <span>{p.label}</span>
      <input type="range" min={p.min} max={p.max} step={p.step} value={p.value} onChange={(e) => p.onChange(Number(e.target.value))} />
      <span className="val">{p.value.toFixed(p.step < 0.1 ? 2 : p.step < 1 ? 1 : 0)}{p.unit ?? ''}</span>
    </label>
  );
}

function Text(p: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label>
      <span>{p.label}</span>
      <input type="text" value={p.value} onChange={(e) => p.onChange(e.target.value)} />
    </label>
  );
}

export function Controls({ options, selected, onPick, onRemove, state, onChange, onExport, exporting }: Props) {
  const doorIds = Object.keys(state.doors);
  const allOpen = doorIds.length > 0 && doorIds.every((d) => state.doors[d]);
  const setDoors = (fn: (id: string) => boolean) => onChange({ doors: Object.fromEntries(doorIds.map((d) => [d, fn(d)])) });
  return (
    <div className="panel">
      <h1>Vehicle Studio</h1>

      <h2>Vehicle</h2>
      <select value={selected} onChange={(e) => onPick(Number(e.target.value))}>
        {options.map((o, i) => <option key={i} value={i}>{o.label}</option>)}
      </select>
      {onRemove && <button className="off" data-testid="remove-stored" onClick={onRemove}>Remove from browser</button>}

      <h2>Bend</h2>
      <div className="seg">
        <button className={state.mode === 'joints' ? '' : 'off'} onClick={() => onChange({ mode: 'joints' })}>Joint sliders</button>
        <button className={state.mode === 'curve' ? '' : 'off'} onClick={() => onChange({ mode: 'curve' })}>On curve</button>
      </div>
      {state.mode === 'joints' ? (
        state.joints.map((y, j) => (
          <Slider key={j} label={`Joint ${j + 1}`} min={-0.35} max={0.35} step={0.01} value={y} unit=" rad"
            onChange={(v) => onChange({ joints: state.joints.map((o, k) => (k === j ? v : o)) })} />
        ))
      ) : (
        <>
          <Slider label="Radius" min={18} max={500} step={1} value={state.radius} unit=" m" onChange={(v) => onChange({ radius: v })} />
          <Slider label="Position" min={30} max={110} step={0.5} value={state.position} unit=" m" onChange={(v) => onChange({ position: v })} />
        </>
      )}

      <h2>Doors</h2>
      <div className="row">
        <label><input type="checkbox" checked={allOpen} onChange={(e) => setDoors(() => e.target.checked)} /><span>all</span></label>
        {doorIds.map((d) => (
          <label key={d}><input type="checkbox" checked={state.doors[d]} onChange={(e) => onChange({ doors: { ...state.doors, [d]: e.target.checked } })} /><span>{d}</span></label>
        ))}
      </div>

      <h2>Pantograph</h2>
      <Slider label="Raise" min={0} max={1} step={0.01} value={state.pantograph} onChange={(v) => onChange({ pantograph: v })} />

      <h2>Lights</h2>
      <div className="row">
        {LIGHT_NAMES.map((n) => (
          <label key={n}><input type="checkbox" checked={state.lights[n]} onChange={(e) => onChange({ lights: { ...state.lights, [n]: e.target.checked } })} /><span>{n}</span></label>
        ))}
      </div>

      <h2>Destination</h2>
      <Text label="Route" value={state.route} onChange={(v) => onChange({ route: v })} />
      <Text label="Line 1" value={state.line1} onChange={(v) => onChange({ line1: v })} />
      <Text label="Line 2" value={state.line2} onChange={(v) => onChange({ line2: v })} />

      <h2>Fleet number</h2>
      <Text label="Number" value={state.fleet} onChange={(v) => onChange({ fleet: v })} />

      <button className="export" onClick={onExport} disabled={exporting}>{exporting ? 'Exporting…' : 'Export'}</button>
    </div>
  );
}
