import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { gvb15g, validateType, type EndSilhouette, type Vec2, type VehicleType } from '@vs/vehicle-type';
import { buildHash } from './buildHash';
import { buildBody } from '../src/body';
import { resampleOutline, silhouetteRing } from '../src/silhouette';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/gvb15g-build-hash.json', import.meta.url), 'utf8')) as { gvb15g: string };

const cs = gvb15g.crossSection;
const START = 2.2;
const { floorHeight } = gvb15g.specs;

const silhouette = (over: Partial<EndSilhouette> = {}): EndSilhouette => ({
  start: START,
  sideTop: [[0, 3.0], [1.1, 3.45], [START, 3.6]],
  sideBottom: [[0, 0.3], [START, 0.25]],
  plan: [{ y: 1.5, half: [[0, 0.9], [1.1, 1.1], [START, 1.2]] }],
  endOutline: cs.map(([z, y]) => [z * 0.8, y] as Vec2),
  sections: [],
  ...over,
});
const ringN = (s: EndSilhouette) => 2 * Math.max(cs.length, s.endOutline.length, ...s.sections.map((x) => x.outline.length));
const withSilhouette = (s: EndSilhouette, t: VehicleType = gvb15g): VehicleType => ({ ...t, detail: { silhouette: { front: s }, parts: [] } });

/** Piecewise linear (d, v) curve at d. */
const at = (curve: Vec2[], d: number): number => {
  for (let k = 1; k < curve.length; k++) {
    const [d0, v0] = curve[k - 1], [d1, v1] = curve[k];
    if (d <= d1) return v0 + ((v1 - v0) * (d - d0)) / (d1 - d0);
  }
  return curve[curve.length - 1][1];
};
/** Largest z over the half-ring segments spanning y. */
const halfWidthAt = (ring: Vec2[], y: number): number => {
  let best = -Infinity;
  for (let k = 1; k < ring.length; k++) {
    const [z0, y0] = ring[k - 1], [z1, y1] = ring[k];
    if (y < Math.min(y0, y1) || y > Math.max(y0, y1)) continue;
    best = Math.max(best, y1 === y0 ? Math.max(z0, z1) : z0 + ((z1 - z0) * (y - y0)) / (y1 - y0));
  }
  return best;
};
const expectRingsClose = (a: Vec2[], b: Vec2[], tol: number) => {
  expect(a.length).toBe(b.length);
  a.forEach((p, k) => {
    expect(Math.abs(p[0] - b[k][0])).toBeLessThanOrEqual(tol);
    expect(Math.abs(p[1] - b[k][1])).toBeLessThanOrEqual(tol);
  });
};
const shellOf = (type: VehicleType, i: number) => buildBody(type, i).getObjectByName(`shell_${i}`) as THREE.Mesh;

describe('silhouette end shell', () => {
  it('a type without detail builds byte-identical', () => {
    expect(buildHash(gvb15g)).toBe(fixture.gvb15g);
  });

  it('the test silhouette is a valid type', () => {
    expect(validateType(withSilhouette(silhouette())).ok).toBe(true);
  });

  it('ring at start equals the cross-section', () => {
    const s = silhouette();
    const n = ringN(s);
    expectRingsClose(silhouetteRing(cs, s, START, n), resampleOutline(cs, n), 1e-9);
  });

  it('ring matches side profile and plan outline at stations', () => {
    const s = silhouette();
    for (const d of [0, START / 3, (2 * START) / 3]) {
      const ring = silhouetteRing(cs, s, d, ringN(s));
      const ys = ring.map((p) => p[1]);
      expect(Math.abs(Math.max(...ys) - at(s.sideTop, d))).toBeLessThanOrEqual(1e-3);
      expect(Math.abs(Math.min(...ys) - at(s.sideBottom, d))).toBeLessThanOrEqual(1e-3);
      expect(Math.abs(halfWidthAt(ring, 1.5) - at(s.plan[0].half, d))).toBeLessThanOrEqual(1e-3);
    }
  });

  it('intermediate section is hit exactly', () => {
    const outline = cs.map(([z, y]) => [z * 0.9, y] as Vec2);
    const s = silhouette({
      sideTop: [[0, 3.0], [1.1, 3.6], [START, 3.6]],
      sideBottom: [[0, 0.3], [1.1, 0.25], [START, 0.25]],
      plan: [{ y: 1.5, half: [[0, 0.9], [1.1, 1.08], [START, 1.2]] }],
      sections: [{ d: 1.1, outline }],
    });
    const n = ringN(s);
    expectRingsClose(silhouetteRing(cs, s, 1.1, n), resampleOutline(outline, n), 1e-3);
  });

  it('shell with silhouette is watertight', () => {
    // no door apertures in section 0: their rims are open edges by design
    const noDoors: VehicleType = { ...gvb15g, sections: gvb15g.sections.map((x, i) => (i === 0 ? { ...x, doors: [] } : x)) };
    const geo = shellOf(withSilhouette(silhouette(), noDoors), 0).geometry;
    const pos = geo.getAttribute('position');
    const ids = new Map<string, number>();
    const merged: number[] = [];
    for (let k = 0; k < pos.count; k++) {
      const key = [pos.getX(k), pos.getY(k), pos.getZ(k)].map((v) => Math.round(v / 1e-6)).join(',');
      if (!ids.has(key)) ids.set(key, ids.size);
      merged.push(ids.get(key)!);
    }
    const idx = geo.getIndex()!;
    const edges = new Map<string, number>();
    for (let t = 0; t < idx.count; t += 3) {
      const tri = [0, 1, 2].map((j) => merged[idx.getX(t + j)]);
      for (let j = 0; j < 3; j++) {
        const a = tri[j], b = tri[(j + 1) % 3];
        const key = a < b ? `${a}-${b}` : `${b}-${a}`;
        edges.set(key, (edges.get(key) ?? 0) + 1);
      }
    }
    expect(edges.size).toBeGreaterThan(0);
    expect([...edges.values()].filter((c) => c !== 2)).toEqual([]);
  });

  it('bodies still span specs.length with a silhouette', () => {
    const type = withSilhouette(silhouette());
    const box = new THREE.Box3();
    type.sections.forEach((_, i) => {
      const b = buildBody(type, i);
      b.updateMatrixWorld(true);
      box.union(new THREE.Box3().setFromObject(b));
    });
    expect(Math.abs(box.max.x - box.min.x - 30.0)).toBeLessThanOrEqual(1e-3);
  });

  it('rear mirrors front when rear is absent', () => {
    const type = withSilhouette(silhouette());
    const last = type.sections.length - 1;
    const front = shellOf(type, 0).geometry, rear = shellOf(type, last).geometry;
    front.computeBoundingBox();
    rear.computeBoundingBox();
    const f = front.boundingBox!, r = rear.boundingBox!;
    expect(r.min.x).toBeCloseTo(-f.max.x, 5);
    expect(r.max.x).toBeCloseTo(-f.min.x, 5);
    for (const a of ['y', 'z'] as const) {
      expect(r.min[a]).toBeCloseTo(f.min[a], 5);
      expect(r.max[a]).toBeCloseTo(f.max[a], 5);
    }
    // both extremes follow the silhouette: plan half-width 0.9 at d = 0 (one plan height, so one z scale)
    const widthNear = (g: THREE.BufferGeometry, x: number) => {
      const p = g.getAttribute('position');
      let w = 0;
      for (let k = 0; k < p.count; k++) if (Math.abs(p.getX(k) - x) < 1e-6) w = Math.max(w, Math.abs(p.getZ(k)));
      return w;
    };
    expect(widthNear(rear, r.min.x)).toBeCloseTo(widthNear(front, f.max.x), 5);
    expect(Math.abs(widthNear(front, f.max.x) - 0.9)).toBeLessThanOrEqual(1e-3);
  });

  it('floor stays inside the silhouette', () => {
    const s = silhouette();
    const type = withSilhouette(s);
    const last = type.sections.length - 1;
    for (const [i, sign] of [[0, 1], [last, -1]] as const) {
      const b = buildBody(type, i);
      const floor = b.getObjectByName(`floor_${i}`) as THREE.Mesh;
      const p = floor.geometry.getAttribute('position');
      const L = type.sections[i].length;
      let checked = 0;
      for (let k = 0; k < p.count; k++) {
        if (Math.abs(p.getY(k) - floorHeight) > 1e-6) continue; // top face only
        const d = L / 2 - sign * p.getX(k);
        // inside the end region; at d = start the ring is the cross-section, which the middle floor already uses
        if (d >= START - 1e-6) continue;
        const ring = silhouetteRing(cs, s, d, ringN(s));
        expect(Math.abs(p.getZ(k))).toBeLessThanOrEqual(halfWidthAt(ring, floorHeight) - 0.29);
        checked++;
      }
      expect(checked).toBeGreaterThan(2 * 20);
    }
  });
});
