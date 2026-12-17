import { issuesByStep, type Warning } from '@vs/type-editor-core';
import { STEPS } from './StepList';
import type { Derived } from './useDraft';

/** Download type / Save to browser: only for a valid type, and not while a save runs. */
export function saveGate(derived: Derived, busy: boolean): { enabled: boolean; reason?: string } {
  if (!derived.ok || !derived.type) return { enabled: false, reason: 'Fix the validation errors first.' };
  if (busy) return { enabled: false, reason: 'Busy…' };
  return { enabled: true };
}

/** Issues grouped by the step that fixes them, in step order; each row opens that step. */
export function issueRows(warnings: Warning[]): { step: Warning['step']; label: string; items: Warning[] }[] {
  return (Object.entries(issuesByStep(warnings)) as [Warning['step'], Warning[]][])
    .filter(([, w]) => w.length)
    .map(([step, items]) => ({ step, label: STEPS.find((x) => x.id === step)?.label ?? step, items }));
}
