import { Component, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { presets, type VehicleType } from '@vs/vehicle-type';
import { DetailApp } from './detail/DetailApp';
import { EditorApp } from './editor/EditorApp';
import { PreviewApp } from './preview/PreviewApp';
import { listVehicleOptions, type VehicleOption } from './preview/vehicleOptions';
import { deleteType, listTypes } from './storage';

type Mode = 'preview' | 'editor' | 'detail';

/** Cheap 32-bit string hash (djb2) used to remount the preview when a type's content changes. */
function hashString(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

/**
 * Keeps a type that throws while rendering Preview from blanking the page: shows the error, the
 * vehicle picker and (for a stored type) the remove button. Remount it with the Preview's key.
 */
class PreviewBoundary extends Component<
  { children: ReactNode; options: VehicleOption[]; selected: number; onPick: (i: number) => void; onRemove?: () => void },
  { error: string | null }
> {
  state = { error: null as string | null };
  static getDerivedStateFromError(e: unknown) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
  render() {
    if (this.state.error === null) return this.props.children;
    const { options, selected, onPick, onRemove } = this.props;
    return (
      <div className="app">
        <div className="viewport">
          <div className="preview-error" data-testid="preview-error">This vehicle could not be shown: {this.state.error}.</div>
        </div>
        <div className="panel">
          <h1>Vehicle Studio</h1>
          <h2>Vehicle</h2>
          <select value={selected} onChange={(e) => onPick(Number(e.target.value))}>
            {options.map((o, i) => <option key={i} value={i}>{o.label}</option>)}
          </select>
          {onRemove && <button className="off" data-testid="remove-stored" onClick={onRemove}>Remove from browser</button>}
        </div>
      </div>
    );
  }
}

export function App() {
  const [mode, setMode] = useState<Mode>('preview');
  const [pick, setPick] = useState<{ source: 'preset' | 'stored'; id: string }>({ source: 'preset', id: presets[0].id });
  const [stored, setStored] = useState<VehicleType[]>([]);

  // Load browser-stored types on mount and whenever Preview is (re)entered.
  useEffect(() => {
    if (mode !== 'preview') return;
    let live = true;
    listTypes().then((t) => { if (live) setStored(t); }, (e) => console.warn('Could not load stored vehicle types', e));
    return () => { live = false; };
  }, [mode]);

  const options = useMemo(() => listVehicleOptions(stored), [stored]);
  // Selection is by identity; until a stored pick appears in the list, show preset 0 but keep the pick.
  const found = options.findIndex((o) => o.source === pick.source && o.id === pick.id);
  const sel = found >= 0 ? found : 0;
  const option = options[sel];
  const hash = useMemo(() => hashString(JSON.stringify(option.type)), [option.type]);
  const removeStored = useCallback(async (id: string) => {
    try {
      await deleteType(id);
      setStored(await listTypes());
      setPick({ source: 'preset', id: presets[0].id });
    } catch (e) {
      console.warn('Could not remove the stored vehicle type', e);
    }
  }, []);
  const onPick = (i: number) => options[i] && setPick({ source: options[i].source, id: options[i].id });
  const onRemove = option.source === 'stored' ? () => void removeStored(option.id) : undefined;
  const key = `${sel}:${option.id}:${hash}`;
  return (
    <div className="shell">
      <nav className="topbar">
        <button className={mode === 'preview' ? 'active' : ''} onClick={() => setMode('preview')}>Preview</button>
        <button className={mode === 'editor' ? 'active' : ''} onClick={() => setMode('editor')}>Type editor</button>
        <button className={mode === 'detail' ? 'active' : ''} onClick={() => setMode('detail')}>Detail shape</button>
      </nav>
      <div className="main">
        {mode === 'preview' ? (
          <PreviewBoundary key={key} options={options} selected={sel} onPick={onPick} onRemove={onRemove}>
            <PreviewApp type={option.type} options={options} selected={sel} onPick={onPick} onRemove={onRemove} />
          </PreviewBoundary>
        ) : mode === 'editor' ? (
          <EditorApp />
        ) : (
          <DetailApp />
        )}
      </div>
    </div>
  );
}
