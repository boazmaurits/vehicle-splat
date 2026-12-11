import { describe, expect, it } from 'vitest';
import { validateType, sectionOffsets, type VehicleType } from '../src/index';

function fixture(): VehicleType {
  const section = () => ({
    length: 10,
    runningGear: [{ kind: 'bogie' as const, x: 0 }],
    doors: [{ id: 'd0', side: 'R' as const, x: 0, width: 1.3, height: 2, leaves: 2 as const }],
    lights: [{ name: 'headlights' as const, color: '#ffffff', position: [5, 0.8, 0] as [number, number, number], size: [0.3, 0.2] as [number, number], side: 'front' as const }],
    signs: [],
    fleetNumbers: [],
  });
  return {
    schemaVersion: 1,
    id: 'test',
    name: 'Test',
    specs: { length: 21, width: 2.4, floorHeight: 0.35, height: 3.4 },
    crossSection: [[0, 0.3], [1.2, 0.3], [1.2, 3.0], [0.8, 3.4], [0, 3.4]],
    jointGap: 1,
    sections: [section(), section()],
  };
}

const paths = (r: ReturnType<typeof validateType>) => (r.ok ? [] : r.issues.map((i) => i.path));

describe('validateType', () => {
  it('accepts a consistent type', () => {
    expect(validateType(fixture()).ok).toBe(true);
  });

  it('rejects lengths that do not sum to specs.length', () => {
    const t = fixture();
    t.sections[1].length = 11;
    expect(paths(validateType(t))).toContain('sections');
  });

  it('reports path for door outside section', () => {
    const t = fixture();
    t.sections[1].doors[0].x = 4.5;
    expect(paths(validateType(t))).toContain('sections.1.doors.0');
  });

  it('rejects crossSection wider than specs.width', () => {
    const t = fixture();
    t.crossSection[1] = [1.5, 0.3];
    expect(paths(validateType(t))).toContain('crossSection');
  });

  it('rejects crossSection height mismatch', () => {
    const t = fixture();
    t.crossSection[4] = [0, 3.0];
    t.crossSection[3] = [0.8, 3.0];
    expect(paths(validateType(t))).toContain('crossSection');
  });

  it('rejects unknown light name', () => {
    const t = fixture() as any;
    t.sections[0].lights[0].name = 'laser';
    expect(validateType(t).ok).toBe(false);
  });

  it('rejects nose on a middle section', () => {
    const t = fixture();
    t.specs.length = 32;
    t.sections.push({ ...structuredClone(t.sections[0]) });
    t.sections[1].nose = { length: 2, stations: [{ t: 0, widthScale: 1, heightScale: 1 }, { t: 1, widthScale: 0.5, heightScale: 0.5 }] };
    expect(paths(validateType(t))).toContain('sections.1.nose');
  });

  it('accepts nose on first and last sections', () => {
    const t = fixture();
    const nose = { length: 2, stations: [{ t: 0, widthScale: 1, heightScale: 1 }, { t: 1, widthScale: 0.5, heightScale: 0.5 }] };
    t.sections[0].nose = nose;
    t.sections[1].nose = nose;
    expect(validateType(t).ok).toBe(true);
  });
});

describe('sectionOffsets', () => {
  it('places front extreme at +L/2', () => {
    const t = fixture();
    const o = sectionOffsets(t);
    const L = t.specs.length;
    expect(o[0] + t.sections[0].length / 2).toBeCloseTo(L / 2);
    expect(o[o.length - 1] - t.sections[1].length / 2).toBeCloseTo(-L / 2);
  });
});
