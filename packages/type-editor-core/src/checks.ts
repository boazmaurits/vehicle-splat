import type { Warning } from './layout';

const STEPS: Warning['step'][] = ['side', 'layout', 'front', 'nose', 'planes', 'check'];

/** Warnings grouped by the step that fixes them; every step is present, in input order. */
export function issuesByStep(w: Warning[]): Record<Warning['step'], Warning[]> {
  const out = Object.fromEntries(STEPS.map((s) => [s, [] as Warning[]])) as Record<Warning['step'], Warning[]>;
  for (const x of w) out[x.step].push(x);
  return out;
}
