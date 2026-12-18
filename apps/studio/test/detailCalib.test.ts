import { describe, expect, it } from 'vitest';
import type { Vec3 } from '@vs/vehicle-type';
import type { SolveResult } from '@vs/type-editor-core';
import { calibMessage } from '../src/detail/calibText';

const labels = new Map([['a', 'Door 1, top front corner'], ['b', 'Bellows 1, roof edge R']]);
const spread: { pointId: string; p: Vec3 }[] = [
  { pointId: 'a', p: [0, 0, 0] }, { pointId: 'b', p: [1, 0, 0] }, { pointId: 'c', p: [0, 1, 0] },
];
const line: { pointId: string; p: Vec3 }[] = [0, 1, 2, 3, 4, 5].map((i) => ({ pointId: `p${i}`, p: [i, 2 * i, 0] as Vec3 }));

describe('calibMessage', () => {
  it('says nothing for a good camera', () => {
    expect(calibMessage({ ok: true, rms: 1, perPoint: [] } as unknown as SolveResult, spread, labels)).toBeNull();
  });
  it('too few points', () => {
    expect(calibMessage({ ok: false, error: 'too-few-points' }, spread, labels)).toBe('Place at least 6 points');
  });
  it('collinear points', () => {
    expect(calibMessage({ ok: false, error: 'degenerate' }, line, labels)).toBe('Points lie on one line');
  });
  it('other degenerate input', () => {
    expect(calibMessage({ ok: false, error: 'degenerate' }, spread, labels)).toBe(
      "These points can't fix the camera — add points off the side plane (roof edge, far rail, other side)",
    );
  });
  it('a suspect point', () => {
    const r: SolveResult = { ok: false, error: 'high-error', rms: 9, suspect: 'b', perPoint: [{ pointId: 'a', errPx: 2 }, { pointId: 'b', errPx: 23.6 }] };
    expect(calibMessage(r, spread, labels)).toBe('Point Bellows 1, roof edge R does not fit (24 px)');
  });
  it('high error without a suspect', () => {
    expect(calibMessage({ ok: false, error: 'high-error', rms: 7.26 }, spread, labels)).toBe('Calibration error 7.3 px — check your points');
  });
});
