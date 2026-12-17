import { gvb15g } from '@vs/vehicle-type';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@vs/rig-builder', () => ({
  buildRigWithReport: () => {
    throw new Error('boom');
  },
}));

const { draftToType } = await import('../src/derive');
const { draftFromType } = await import('../src/inverse');

describe('draftToType when the rig cannot be built', () => {
  it('reports ok=false with a check warning', () => {
    const d = draftFromType(gvb15g, { front: [52, 966], rear: [2530, 966], rail: [[400, 966], [2100, 966]] }, { left: [200, 1000], right: [1400, 1000], rail: [[200, 1000], [1400, 1000]] }, {});
    const { ok, warnings } = draftToType(d);
    expect(ok).toBe(false);
    expect(warnings).toContainEqual(expect.objectContaining({ code: 'rig', step: 'check', message: expect.stringMatching(/boom/) }));
  });
});
