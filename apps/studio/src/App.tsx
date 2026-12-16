import { useEffect, useMemo, useState } from 'react';
import type { VehicleType } from '@vs/vehicle-type';
import { PreviewApp } from './preview/PreviewApp';
import { listVehicleOptions } from './preview/vehicleOptions';
import { listTypes } from './storage';

type Mode = 'preview' | 'editor';

/** Cheap 32-bit string hash (djb2) used to remount the preview when a type's content changes. */
function hashString(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

export function App() {
  const [mode, setMode] = useState<Mode>('preview');
  const [selected, setSelected] = useState(0);
  const [stored, setStored] = useState<VehicleType[]>([]);

  // Load browser-stored types on mount and whenever Preview is (re)entered.
  useEffect(() => {
    if (mode !== 'preview') return;
    let live = true;
    listTypes().then((t) => { if (live) setStored(t); }, () => {});
    return () => { live = false; };
  }, [mode]);

  const options = useMemo(() => listVehicleOptions(stored), [stored]);
  const sel = options[selected] ? selected : 0;
  const option = options[sel];
  const hash = useMemo(() => hashString(JSON.stringify(option.type)), [option.type]);
  return (
    <div className="shell">
      <nav className="topbar">
        <button className={mode === 'preview' ? 'active' : ''} onClick={() => setMode('preview')}>Preview</button>
        <button className={mode === 'editor' ? 'active' : ''} onClick={() => setMode('editor')}>Type editor</button>
      </nav>
      <div className="main">
        {mode === 'preview' ? (
          <PreviewApp key={`${sel}:${option.id}:${hash}`} type={option.type} options={options} selected={sel} onPick={setSelected} />
        ) : (
          <div className="placeholder">Type editor — coming in the next step</div>
        )}
      </div>
    </div>
  );
}
