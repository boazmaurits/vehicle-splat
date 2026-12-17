import { ENABLED_STAGES, templateFor, type DetailDraft, type StageId } from '@vs/type-editor-core';
import type { VehicleType } from '@vs/vehicle-type';

export const STAGE_LABELS: Record<StageId, string> = {
  silhouette: 'Silhouette',
  bumper: 'Bumper',
  frontPanel: 'Front panel',
  headlamps: 'Headlamps',
  windscreen: 'Windscreen',
  corners: 'Corners',
  sidePanels: 'Side panels',
  doors: 'Doors',
  roof: 'Roof',
  rear: 'Rear',
  interior: 'Interior',
};

/** A stage's status in words, with the mark class for its colour. */
export function stageStatus(detail: DetailDraft, s: StageId): { text: string; cls: string } {
  if (!ENABLED_STAGES.includes(s)) return { text: 'comes later', cls: 'mark' };
  const st = detail.stages[s];
  const base = st?.status === 'frozen' ? 'frozen' : st?.status === 'inProgress' ? 'in progress' : 'open';
  if (st?.needsCheck) return { text: `${base} · needs check`, cls: 'mark warn' };
  return { text: base, cls: base === 'frozen' ? 'mark ok' : 'mark' };
}

/** The stage template of the type, in order, with each stage's status. */
export function StageList({ type, detail, current, onPick }: { type: VehicleType; detail: DetailDraft; current?: StageId; onPick?: (s: StageId) => void }) {
  return (
    <ol className="ed-steps">
      {templateFor(type).map((s, i) => {
        const { text, cls } = stageStatus(detail, s);
        return (
          <li key={s}>
            <button
              className={s === current ? 'active' : ''}
              disabled={!onPick || !ENABLED_STAGES.includes(s)}
              onClick={() => onPick?.(s)}
              data-testid={`stage-${s}`}
            >
              <span>{i + 1} {STAGE_LABELS[s]}</span>
              <span className={cls}>{text}</span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}
