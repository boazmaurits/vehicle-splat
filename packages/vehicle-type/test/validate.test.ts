import { describe, expect, it } from 'vitest';
import { validateType, sectionOffsets, gvb15g, type VehicleType } from '../src/index';

function fixture(): VehicleType {
  let n = 0;
  const section = () => ({
    length: 10,
    runningGear: [{ kind: 'bogie' as const, x: 0 }],
    doors: [{ id: `d${n++}`, side: 'R' as const, x: 0, width: 1.3, height: 2, leaves: 2 as const }],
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
    expect(paths(validateType(t)).some((p) => p.includes('sections.0.lights.0'))).toBe(true);
  });

  it('rejects duplicate door ids across sections', () => {
    const t = fixture();
    t.sections[1].doors[0].id = t.sections[0].doors[0].id;
    expect(paths(validateType(t))).toContain('sections.1.doors.0');
  });

  it('rejects duplicate sign ids', () => {
    const t = fixture();
    const sign = { id: 's', cols: 8, rows: 2, position: [5, 3, 0] as [number, number, number], size: [1, 0.2] as [number, number], side: 'front' as const };
    t.sections[0].signs.push(sign);
    t.sections[1].signs.push({ ...sign });
    expect(paths(validateType(t))).toContain('sections.1.signs.0');
  });

  it('rejects running gear outside its section', () => {
    const t = fixture();
    t.sections[1].runningGear[0].x = 5.5;
    expect(paths(validateType(t))).toContain('sections.1.runningGear.0');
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

describe('validateType: ids and per-vehicle limits', () => {
  const issues = (t: unknown) => { const r = validateType(t); return r.ok ? [] : r.issues; };

  it('rejects door ids that are not safe node-name characters', () => {
    const t = fixture();
    t.sections[0].doors[0].id = 'Door 1.A';
    const found = issues(t).find((i) => i.path === 'sections.0.doors.0.id');
    expect(found?.message).toMatch(/A-Z.*a-z.*0-9/);
  });

  it('rejects sign ids that are not safe node-name characters', () => {
    const t = fixture();
    t.sections[0].signs.push({ id: 'front/1', cols: 8, rows: 2, position: [5, 3, 0], size: [1, 0.2], side: 'front' });
    expect(issues(t).map((i) => i.path)).toContain('sections.0.signs.0.id');
  });

  it('accepts ids with letters, digits, - and _', () => {
    const t = fixture();
    t.sections[0].doors[0].id = 'L1-a_2';
    expect(validateType(t).ok).toBe(true);
  });

  it('rejects a second pantograph', () => {
    const t = fixture();
    t.sections[0].pantograph = { x: 0 };
    t.sections[1].pantograph = { x: 1 };
    expect(issues(t).map((i) => i.path)).toEqual(['sections.1.pantograph']);
  });

  it('rejects a nose longer than its section', () => {
    const t = fixture();
    t.sections[0].nose = { length: 10.5, stations: [{ t: 0, widthScale: 1, heightScale: 1 }, { t: 1, widthScale: 0.5, heightScale: 0.5 }] };
    expect(issues(t).map((i) => i.path)).toContain('sections.0.nose');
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

  describe('door vs nose taper', () => {
    const nose = { length: 3, stations: [{ t: 0, widthScale: 1, heightScale: 1 }, { t: 1, widthScale: 0.8, heightScale: 0.8 }] };
    // section length 10: nose region is x > 2 (front) or x < -2 (rear)
    const withNose = (i: number, x: number) => {
      const t = fixture();
      t.sections[i].nose = nose;
      t.sections[i].doors[0].x = x;
      return t;
    };

    it('rejects a door overlapping the nose taper', () => {
      const r = validateType(withNose(0, 2.5));
      expect(paths(r)).toContain('sections.0.doors.0');
      expect(!r.ok && r.issues.find((i) => i.path === 'sections.0.doors.0')!.message).toContain('nose');
      expect(paths(validateType(withNose(1, -2.5)))).toContain('sections.1.doors.0');
    });

    it('accepts a door clear of the nose, or on the non-nose end', () => {
      expect(validateType(withNose(0, 1.3)).ok).toBe(true); // 1.3 + 0.65 = 1.95 < 2
      expect(validateType(withNose(0, -2.5)).ok).toBe(true); // rear of section 0 is not the nose
      expect(validateType(withNose(1, 2.5)).ok).toBe(true); // front of the last section is not the nose
    });
  });

  it('gvb15g still validates', () => {
    expect(validateType(gvb15g).ok).toBe(true);
  });
});
