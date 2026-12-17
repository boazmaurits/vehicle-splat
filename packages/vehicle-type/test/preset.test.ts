import { describe, expect, it } from 'vitest';
import { gvb15g, validateType } from '../src/index';

describe('gvb15g', () => {
  it('validates', () => {
    const r = validateType(gvb15g);
    expect(r.ok, JSON.stringify(r.ok ? [] : r.issues)).toBe(true);
  });

  it('has 5 sections and the measured door layout (4 per side)', () => {
    expect(gvb15g.sections).toHaveLength(5);
    const doors = gvb15g.sections.flatMap((s) => s.doors);
    expect(doors).toHaveLength(8);
    expect(doors.map((d) => d.id).sort()).toEqual(
      ['L1', 'L2', 'L3', 'L4', 'R1', 'R2', 'R3', 'R4'].sort(),
    );
  });
  it('matches the measured 15G layout: symmetric, single cab doors, double doors in sections 1 and 3', () => {
    const lens = gvb15g.sections.map((s) => s.length);
    expect(lens).toEqual([...lens].reverse());
    expect(gvb15g.sections.map((s) => s.doors.filter((d) => d.side === 'L').map((d) => d.leaves))).toEqual([[1], [2], [], [2], [1]]);
    expect(gvb15g.sections.map((s) => s.runningGear.length)).toEqual([1, 0, 1, 0, 1]);
    expect(gvb15g.sections[2].pantograph).toBeDefined();
    // the cab bogies sit towards the middle of the tram, mirrored
    expect(gvb15g.sections[0].runningGear[0].x).toBeCloseTo(-gvb15g.sections[4].runningGear[0].x, 6);
    expect(gvb15g.sections[0].runningGear[0].x).toBeLessThan(0);
  });
});
