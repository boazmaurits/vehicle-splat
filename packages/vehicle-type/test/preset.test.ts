import { describe, expect, it } from 'vitest';
import { gvb15g, validateType } from '../src/index';

describe('gvb15g', () => {
  it('validates', () => {
    const r = validateType(gvb15g);
    expect(r.ok, JSON.stringify(r.ok ? [] : r.issues)).toBe(true);
  });

  it('has 5 sections and 12 doors', () => {
    expect(gvb15g.sections).toHaveLength(5);
    const doors = gvb15g.sections.flatMap((s) => s.doors);
    expect(doors).toHaveLength(12);
    expect(doors.map((d) => d.id).sort()).toEqual(
      ['L1', 'L2', 'L3', 'L4', 'L5', 'L6', 'R1', 'R2', 'R3', 'R4', 'R5', 'R6'].sort(),
    );
  });
});
