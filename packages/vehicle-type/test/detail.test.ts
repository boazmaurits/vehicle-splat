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

  it('rejects duplicate part ids and bad ids', () => {
    const i = issues(withDetail({ parts: [bumper('a'), bumper('a'), bumper('b b')] }));
    expect(i.some((x) => x.message.includes('duplicate part id'))).toBe(true);
    expect(i.some((x) => x.message.includes('id may only contain'))).toBe(true);
  });

  it('door check uses the silhouette start', () => {
    expect(issues(withDetail({ silhouette: { front: silhouette(3.0) }, parts: [] })).some((x) => x.message.includes('overlaps the end region'))).toBe(true);
    expect(issues(gvb15g)).toEqual([]);
    expect(endRegionStart(gvb15g, 0)).toBe(NOSE);
    expect(endRegionStart(withDetail({ silhouette: { front: silhouette(3.0) }, parts: [] }), 0)).toBe(3.0);
    expect(endRegionStart(gvb15g, 1)).toBeUndefined();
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
});
