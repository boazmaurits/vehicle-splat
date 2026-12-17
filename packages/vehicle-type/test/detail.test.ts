import { describe, expect, it } from 'vitest';
import { validateType, gvb15g, endRegionStart, type VehicleType, type VehicleDetail, type EndSilhouette } from '../src/index';

const NOSE = gvb15g.sections[0].nose!.length;
const { height, width } = gvb15g.specs;
const minY = Math.min(...gvb15g.crossSection.map((p) => p[1]));

function silhouette(start = NOSE): EndSilhouette {
  return {
    start,
    sideTop: [[0, 3.0], [start, height]],
    sideBottom: [[0, 0.6], [start, minY]],
    plan: [{ y: 1.5, half: [[0, 0.9], [start, 1.2]] }],
    endOutline: gvb15g.crossSection.map(([z, y]) => [z * 0.8, y] as [number, number]),
    sections: [],
  };
}
const bumper = (id = 'bumper', z = 1.0): VehicleDetail['parts'][number] => ({
  id, kind: 'bumper', end: 'front', rearCopy: true,
  profile: { pts: [[0, 0.3], [0.2, 0.3], [0.2, 0.6], [0, 0.6]], sharp: [] },
  path: [[0, 0], [0.1, z]],
});
const withDetail = (detail: VehicleDetail): VehicleType => ({ ...gvb15g, detail });
const issues = (t: VehicleType) => {
  const r = validateType(t);
  return r.ok ? [] : r.issues;
};

describe('detail', () => {
  it('a type without detail validates as before', () => {
    expect(validateType(gvb15g).ok).toBe(true);
  });

  it('accepts a valid silhouette and parts', () => {
    expect(issues(withDetail({ silhouette: { front: silhouette() }, parts: [bumper()] }))).toEqual([]);
  });

  it('rejects a silhouette that does not meet the cross-section at start', () => {
    const s = silhouette();
    s.sideTop[1] = [NOSE, height + 0.01];
    const i = issues(withDetail({ silhouette: { front: s }, parts: [] }));
    expect(i.some((x) => x.path === 'detail.silhouette.front.sideTop' && x.message.includes('does not meet the cross-section'))).toBe(true);
  });

  it('rejects part points beyond the specs', () => {
    const bad = issues(withDetail({ parts: [bumper('b', width / 2 + 0.002)] }));
    expect(bad.some((x) => x.message.includes('exceeds specs.width'))).toBe(true);
    expect(issues(withDetail({ parts: [bumper('b', width / 2 + 0.0009)] }))).toEqual([]);
  });

  it('accepts a hood sweep and checks its bounds like a bumper', () => {
    const hood = (z: number): VehicleDetail['parts'][number] => ({ ...(bumper('hood', z) as object), kind: 'hood' } as VehicleDetail['parts'][number]);
    expect(issues(withDetail({ parts: [hood(1.0)] }))).toEqual([]);
    expect(issues(withDetail({ parts: [hood(width / 2 + 0.002)] })).some((x) => x.message.includes('exceeds specs.width'))).toBe(true);
  });

  it('rejects duplicate part ids and bad ids', () => {
    const i = issues(withDetail({ parts: [bumper('a'), bumper('a'), bumper('b b')] }));
    expect(i.some((x) => x.message.includes('duplicate part id'))).toBe(true);
    expect(i.some((x) => x.message.includes('id may only contain'))).toBe(true);
  });

  it('refuses part ids ending in _rear (taken by rear copies)', () => {
    const i = issues(withDetail({ parts: [bumper('bumper'), bumper('bumper_rear')] }));
    expect(i.some((x) => x.path === 'detail.parts.1.id' && x.message.includes('_rear'))).toBe(true);
    expect(issues(withDetail({ parts: [bumper('rear_bumper')] }))).toEqual([]);
  });

  it('door check uses the silhouette start', () => {
    expect(issues(withDetail({ silhouette: { front: silhouette(3.0) }, parts: [] })).some((x) => x.message.includes('overlaps the end region'))).toBe(true);
    expect(issues(gvb15g)).toEqual([]);
    expect(endRegionStart(gvb15g, 0)).toBe(NOSE);
    expect(endRegionStart(withDetail({ silhouette: { front: silhouette(3.0) }, parts: [] }), 0)).toBe(3.0);
    expect(endRegionStart(gvb15g, 1)).toBeUndefined();
  });

  it('a single-section vehicle has an end region at both ends (I4)', () => {
    const L = 12;
    const cab = gvb15g.sections[0];
    const door = (x: number) => ({ id: `d${x}`, side: 'R' as const, x, width: 1.2, height: 2.0, leaves: 2 as const });
    const bus = (doors: ReturnType<typeof door>[], rear?: EndSilhouette): VehicleType => ({
      ...gvb15g,
      specs: { ...gvb15g.specs, length: L },
      sections: [{ ...cab, length: L, doors, runningGear: [] }],
      detail: { silhouette: { front: silhouette(), ...(rear ? { rear } : {}) }, parts: [] },
    });
    expect(issues(bus([door(0)]))).toEqual([]);
    // a door in the rear end region overlaps it, as one in the front region does
    expect(issues(bus([door(-L / 2 + 1)])).some((x) => x.message.includes('overlaps the end region'))).toBe(true);
    expect(issues(bus([door(L / 2 - 1)])).some((x) => x.message.includes('overlaps the end region'))).toBe(true);
    expect(endRegionStart(bus([]), 0, 'front')).toBe(NOSE);
    expect(endRegionStart(bus([], silhouette(1.5)), 0, 'rear')).toBe(1.5);
    expect(endRegionStart(bus([]), 0, 'rear')).toBe(NOSE);
    expect(endRegionStart(bus([]), 0)).toBe(NOSE);
    // without a silhouette the nose stays where it was: the front of section 0, the rear of the last
    expect(endRegionStart(gvb15g, 0, 'rear')).toBeUndefined();
    expect(endRegionStart(gvb15g, gvb15g.sections.length - 1, 'rear')).toBe(gvb15g.sections[gvb15g.sections.length - 1].nose!.length);
  });

  it('refuses a single section whose front and rear end regions overlap (R20)', () => {
    const one = (front: number, rear?: number): VehicleType => ({
      ...gvb15g,
      specs: { ...gvb15g.specs, length: 4 },
      sections: [{ ...gvb15g.sections[0], length: 4, doors: [], runningGear: [] }],
      detail: { silhouette: { front: silhouette(front), ...(rear !== undefined ? { rear: silhouette(rear) } : {}) }, parts: [] },
    });
    const overlap = (t: VehicleType) => issues(t).filter((x) => x.path === 'detail.silhouette' && x.message.includes('overlap'));
    expect(overlap(one(2.0, 2.0))).toEqual([]);
    expect(overlap(one(2.2, 2.0))).toHaveLength(1);
    expect(overlap(one(2.2, 2.0))[0].message).toMatch(/front end region \(2\.2 m\) and the rear end region \(2 m\).*4 m/);
    // the rear mirrors the front when absent
    expect(overlap(one(2.1))).toHaveLength(1);
    // several sections: each region has its own section
    expect(issues(withDetail({ silhouette: { front: silhouette(), rear: silhouette() }, parts: [] }))).toEqual([]);
  });

  it('start must not exceed the end section length', () => {
    const i = issues(withDetail({ silhouette: { front: silhouette(gvb15g.sections[0].length + 0.5) }, parts: [] }));
    expect(i.some((x) => x.path === 'detail.silhouette.front.start')).toBe(true);
  });

  it('d values must be ascending', () => {
    const s = silhouette();
    s.sideBottom = [[1, 0.6], [0.5, 0.6], [NOSE, minY]];
    expect(issues(withDetail({ silhouette: { front: s }, parts: [] })).some((x) => x.message.includes('ascending'))).toBe(true);
  });

  it('rejects a sideBottom that does not meet the cross-section bottom', () => {
    const s = silhouette();
    s.sideBottom[1] = [NOSE, minY + 0.01];
    const i = issues(withDetail({ silhouette: { front: s }, parts: [] }));
    expect(i.some((x) => x.path === 'detail.silhouette.front.sideBottom' && x.message.includes('does not meet the cross-section'))).toBe(true);
  });

  it('rejects a plan half-width that does not meet the cross-section', () => {
    const s = silhouette();
    s.plan[0].half[1] = [NOSE, 1.19];
    const i = issues(withDetail({ silhouette: { front: s }, parts: [] }));
    expect(i.some((x) => x.path === 'detail.silhouette.front.plan.0' && x.message.includes('does not meet the cross-section'))).toBe(true);
  });

  it('side and plan curves must run from d = 0 to d = start', () => {
    const late = silhouette();
    late.sideTop[0] = [0.01, 3.0];
    late.sideBottom[0] = [0.01, 0.6];
    late.plan[0].half[0] = [0.01, 0.9];
    const i = issues(withDetail({ silhouette: { front: late }, parts: [] }));
    for (const path of ['sideTop', 'sideBottom', 'plan.0']) {
      expect(i.some((x) => x.path === `detail.silhouette.front.${path}` && x.message.includes('must start at d = 0'))).toBe(true);
    }

    const short = silhouette();
    short.sideTop[1] = [NOSE - 0.01, height];
    short.sideBottom[1] = [NOSE - 0.01, minY];
    short.plan[0].half[1] = [NOSE - 0.01, 1.2];
    const j = issues(withDetail({ silhouette: { front: short }, parts: [] }));
    for (const path of ['sideTop', 'sideBottom', 'plan.0']) {
      expect(j.some((x) => x.path === `detail.silhouette.front.${path}` && x.message.includes(`must end at d = start`))).toBe(true);
    }

    const within = silhouette();
    within.sideTop[0] = [0.0009, 3.0];
    within.plan[0].half[1] = [NOSE - 0.0009, 1.2];
    expect(issues(withDetail({ silhouette: { front: within }, parts: [] }))).toEqual([]);
  });

  it('start may exceed the end section length by at most DETAIL_TOL', () => {
    const L = gvb15g.sections[0].length;
    const fits = (start: number) => !issues(withDetail({ silhouette: { front: silhouette(start) }, parts: [] })).some((x) => x.path === 'detail.silhouette.front.start');
    expect(fits(L + 0.0009)).toBe(true);
    expect(fits(L + 0.002)).toBe(false);
  });

  it('door check uses the rear silhouette start on the last section', () => {
    const last = gvb15g.sections.length - 1;
    const i = issues(withDetail({ silhouette: { front: silhouette(), rear: silhouette(3.0) }, parts: [] }));
    expect(i.some((x) => x.path.startsWith(`sections.${last}.doors.`) && x.message.includes('overlaps the end region'))).toBe(true);
    expect(i.some((x) => x.path.startsWith('sections.0.doors.'))).toBe(false);
  });

  it('bumper path and panel curves must start at z = 0', () => {
    const panel = (z0: number): VehicleDetail['parts'][number] => ({
      id: 'panel', kind: 'frontPanel', end: 'front', rearCopy: true, thickness: 0.02,
      curves: [
        { pts: [[0, 0.5, z0], [0, 0.5, 0.8]], sharp: false },
        { pts: [[0, 1.5, 0], [0, 1.5, 0.8]], sharp: false },
      ],
    });
    const off = bumper();
    if (off.kind === 'bumper') off.path = [[0, 0.002], [0.1, 1.0]];
    const i = issues(withDetail({ parts: [off, panel(0.002)] }));
    expect(i.some((x) => x.path === 'detail.parts.0.path' && x.message.includes('must start at z = 0'))).toBe(true);
    expect(i.some((x) => x.path === 'detail.parts.1.curves.0' && x.message.includes('must start at z = 0'))).toBe(true);

    const within = bumper();
    if (within.kind === 'bumper') within.path = [[0, 0.0009], [0.1, 1.0]];
    expect(issues(withDetail({ parts: [within, panel(0.0009)] }))).toEqual([]);
  });

  it('end outline and section outlines must start and end at z = 0', () => {
    const outline = (first: number, last: number) => {
      const o = gvb15g.crossSection.map(([z, y]) => [z * 0.9, y] as [number, number]);
      o[0] = [first, o[0][1]];
      o[o.length - 1] = [last, o[o.length - 1][1]];
      return o;
    };
    for (const [first, last] of [[0.002, 0], [0, 0.002]]) {
      const s = silhouette();
      s.endOutline = outline(first, last);
      s.sections = [{ d: 1, outline: outline(first, last) }];
      const i = issues(withDetail({ silhouette: { front: s }, parts: [] }));
      expect(i.some((x) => x.path === 'detail.silhouette.front.endOutline' && x.message.includes('z = 0'))).toBe(true);
      expect(i.some((x) => x.path === 'detail.silhouette.front.sections.0.outline' && x.message.includes('z = 0'))).toBe(true);
    }
    const s = silhouette();
    s.endOutline = outline(0.0009, 0.0009);
    s.sections = [{ d: 1, outline: outline(0.0009, 0.0009) }];
    expect(issues(withDetail({ silhouette: { front: s }, parts: [] }))).toEqual([]);
  });
});
