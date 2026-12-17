import type { Warning } from '@vs/type-editor-core';

export type StepId = 'start' | Warning['step'];

export const STEPS: { id: StepId; label: string }[] = [
  { id: 'start', label: 'Start' },
  { id: 'side', label: '1 Side image & scale' },
  { id: 'layout', label: '2 Layout' },
  { id: 'front', label: '3 Front image & outline' },
  { id: 'nose', label: '4 Nose' },
  { id: 'planes', label: '5 Lamps & signs' },
  { id: 'check', label: '6 Check' },
];

export function StepList({
  current,
  onPick,
  issues,
  enabled,
}: {
  current: StepId;
  onPick: (s: StepId) => void;
  issues: Record<Warning['step'], Warning[]> | null;
  enabled: (s: StepId) => boolean;
}) {
  return (
    <ol className="ed-steps">
      {STEPS.map((s) => {
        const n = s.id === 'start' || !issues ? undefined : issues[s.id].length;
        return (
          <li key={s.id}>
            <button
              className={s.id === current ? 'active' : ''}
              disabled={!enabled(s.id)}
              onClick={() => onPick(s.id)}
              title={n ? issues![s.id as Warning['step']].map((w) => w.message).join('\n') : undefined}
            >
              <span>{s.label}</span>
              {n !== undefined && <span className={n ? 'mark warn' : 'mark ok'}>{n ? `! ${n}` : '✓'}</span>}
            </button>
          </li>
        );
      })}
    </ol>
  );
}
