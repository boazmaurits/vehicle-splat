import { useEffect, useState } from 'react';
import { presets, validateType, type VehicleType } from '@vs/vehicle-type';
import { DEFAULT_FLOOR_HEIGHT, DEFAULT_LENGTH, DEFAULT_WIDTH, newDraft, type TypeDraft } from '@vs/type-editor-core';
import { importDraftFile, listDrafts } from '../../storage';
import type { StepId } from '../StepList';
import { NumberField } from './shared';

type DraftInfo = { id: string; name: string; updated: number };

const slug = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const msgOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** A draft for an opened type (way B): the type is the base; calibration clicks come next. */
export function draftForType(t: VehicleType): TypeDraft {
  const d = newDraft(t.id, t.name);
  d.known = { length: t.specs.length, width: t.specs.width, floorHeight: t.specs.floorHeight };
  d.base = structuredClone(t);
  return d;
}

export function StartStep({ onOpen, onOpenExisting }: { onOpen: (d: TypeDraft, step: StepId) => Promise<void>; onOpenExisting: (id: string) => void }) {
  const [drafts, setDrafts] = useState<DraftInfo[]>([]);
  const [name, setName] = useState('');
  const [id, setId] = useState('');
  const [idEdited, setIdEdited] = useState(false);
  const [known, setKnown] = useState({ length: DEFAULT_LENGTH, width: DEFAULT_WIDTH, floorHeight: DEFAULT_FLOOR_HEIGHT });
  const [preset, setPreset] = useState(presets[0]?.id ?? '');
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<{ draft: TypeDraft; step: StepId } | null>(null);

  useEffect(() => {
    listDrafts().then(
      (ds) => setDrafts([...ds].sort((a, b) => b.updated - a.updated)),
      (e) => setError(`Could not list drafts: ${msgOf(e)}`),
    );
  }, []);

  const open = async (d: TypeDraft, step: StepId, replace = false) => {
    setError(null);
    if (!replace && drafts.some((x) => x.id === d.id)) {
      setConflict({ draft: d, step });
      return;
    }
    setConflict(null);
    try {
      await onOpen(d, step);
    } catch (e) {
      setError(msgOf(e));
    }
  };

  const createNew = () => {
    const nm = name.trim();
    const tid = (idEdited ? id : slug(nm)).trim();
    if (!nm) return setError('Enter a name.');
    if (!tid) return setError('Enter an id.');
    const d = newDraft(tid, nm);
    d.known = { ...known };
    void open(d, 'side');
  };

  const openType = (t: unknown) => {
    const v = validateType(t);
    if (!v.ok) {
      setError(`Not a valid vehicle type: ${v.issues.slice(0, 4).map((i) => (i.path ? `${i.path}: ${i.message}` : i.message)).join('; ')}`);
      return;
    }
    void open(draftForType(v.type), 'side');
  };

  return (
    <div className="ed-start">
      <section>
        <h2>New type</h2>
        <label className="ed-num">
          <span>Name</span>
          <input type="text" value={name} data-testid="new-name" onChange={(e) => setName(e.target.value)} placeholder="GVB 15G" />
        </label>
        <label className="ed-num">
          <span>Id</span>
          <input
            type="text"
            value={idEdited ? id : slug(name)}
            data-testid="new-id"
            onChange={(e) => {
              setIdEdited(true);
              setId(e.target.value);
            }}
            placeholder="gvb-15g"
          />
        </label>
        <NumberField label="Known length" value={known.length} onCommit={(v) => setKnown((k) => ({ ...k, length: v }))} />
        <NumberField label="Known width" value={known.width} onCommit={(v) => setKnown((k) => ({ ...k, width: v }))} />
        <NumberField label="Floor height" value={known.floorHeight} onCommit={(v) => setKnown((k) => ({ ...k, floorHeight: v }))} />
        <button onClick={createNew} data-testid="new-create">Create</button>
      </section>

      <section>
        <h2>Open draft</h2>
        {drafts.length ? (
          <ul className="ed-list">
            {drafts.map((d) => (
              <li key={d.id}>
                <span>
                  {d.name} <span className="ed-muted">({d.id}, {new Date(d.updated).toLocaleString()})</span>
                </span>
                <button className="mini" onClick={() => onOpenExisting(d.id)}>Open</button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="ed-muted">No drafts in this browser yet.</p>
        )}
        <label className="ed-file">
          <span>Import draft file…</span>
          <input
            type="file"
            accept=".json,application/json"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (!f) return;
              try {
                void open(await importDraftFile(f), 'side');
              } catch (err) {
                setError(msgOf(err));
              }
            }}
          />
        </label>
      </section>

      <section>
        <h2>Open type</h2>
        <p className="ed-muted">An opened type only needs the side and front calibration clicks; then every guide is placed from its numbers.</p>
        <div className="seg">
          <select value={preset} onChange={(e) => setPreset(e.target.value)}>
            {presets.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
          <button onClick={() => openType(presets.find((p) => p.id === preset))}>Open preset</button>
        </div>
        <label className="ed-file">
          <span>Open type JSON…</span>
          <input
            type="file"
            accept=".json,application/json"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (!f) return;
              let parsed: unknown;
              try {
                parsed = JSON.parse(await f.text());
              } catch {
                setError('The file is not valid JSON.');
                return;
              }
              openType(parsed);
            }}
          />
        </label>
      </section>

      {conflict && (
        <div className="ed-conflict">
          A draft with id “{conflict.draft.id}” already exists in this browser.
          <div className="seg">
            <button onClick={() => void open(conflict.draft, conflict.step, true)}>Replace it</button>
            <button className="off" onClick={() => onOpenExisting(conflict.draft.id)}>Open the existing draft</button>
            <button className="off" onClick={() => setConflict(null)}>Cancel</button>
          </div>
        </div>
      )}
      {error && <div className="ed-error">{error}</div>}
    </div>
  );
}
