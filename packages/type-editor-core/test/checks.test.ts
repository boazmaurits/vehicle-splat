import { describe, expect, it } from 'vitest';
import { issuesByStep } from '../src/checks';
import type { Warning } from '../src/layout';

describe('issuesByStep', () => {
  it('issuesByStep groups warnings by step', () => {
    const w: Warning[] = [
      { code: 'floor-mismatch', step: 'side', message: 'a' },
      { code: 'validation', step: 'check', message: 'b' },
      { code: 'missing-step', step: 'planes', message: 'c' },
      { code: 'rig', step: 'check', message: 'd' },
    ];
    const g = issuesByStep(w);
    expect(Object.keys(g).sort()).toEqual(['check', 'front', 'layout', 'nose', 'planes', 'side']);
    expect(g.check.map((x) => x.message)).toEqual(['b', 'd']);
    expect(g.side).toEqual([w[0]]);
    expect(g.planes).toEqual([w[2]]);
    expect(g.front).toEqual([]);
    expect(g.layout).toEqual([]);
    expect(g.nose).toEqual([]);
  });
});
