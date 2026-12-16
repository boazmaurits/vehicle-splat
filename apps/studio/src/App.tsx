import { useMemo, useState } from 'react';
import { PreviewApp } from './preview/PreviewApp';
import { listVehicleOptions } from './preview/vehicleOptions';

type Mode = 'preview' | 'editor';

export function App() {
  const [mode, setMode] = useState<Mode>('preview');
  const [selected, setSelected] = useState(0);
  const options = useMemo(() => listVehicleOptions([]), []); // stored types arrive with Task 8
  const option = options[selected] ?? options[0];
  return (
    <div className="shell">
      <nav className="topbar">
        <button className={mode === 'preview' ? 'active' : ''} onClick={() => setMode('preview')}>Preview</button>
        <button className={mode === 'editor' ? 'active' : ''} onClick={() => setMode('editor')}>Type editor</button>
      </nav>
      <div className="main">
        {mode === 'preview' ? (
          <PreviewApp key={`${selected}:${option.id}`} type={option.type} options={options} selected={selected} onPick={setSelected} />
        ) : (
          <div className="placeholder">Type editor — coming in the next step</div>
        )}
      </div>
    </div>
  );
}
