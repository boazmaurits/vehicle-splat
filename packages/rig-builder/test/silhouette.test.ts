import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { gvb15g, validateType, type EndSilhouette, type Vec2, type VehicleType } from '@vs/vehicle-type';
import { buildHash } from './buildHash';
import { buildBody, shellApertures } from '../src/body';
import { cornerIndices } from '../src/corners';
import { loftRingParams } from '../src/loft';
import { buildRig } from '../src/buildRig';
import { resampleOutline, silhouetteRing, silhouetteRingAt } from '../src/silhouette';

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

  /** Smallest distance from p to the triangles of an indexed geometry. */
  const distToMesh = (g: THREE.BufferGeometry, p: THREE.Vector3): number => {
    const pos = g.getAttribute('position'), idx = g.getIndex()!;
    const v = (k: number) => new THREE.Vector3().fromBufferAttribute(pos, idx.getX(k));
    const q = new THREE.Vector3();
    let best = Infinity;
    for (let t = 0; t < idx.count; t += 3) {
      new THREE.Triangle(v(t), v(t + 1), v(t + 2)).closestPointToPoint(p, q);
      best = Math.min(best, q.distanceTo(p));
    }
    return best;
  };
  const ys = cs.map((p) => p[1]);
  /** The cross-section narrowed by `f`, with an outward bump of `b` m on the middle of its longest segment. */
  const bumped = (f: number, b: number): Vec2[] => {
    const o = cs.map(([z, y]): Vec2 => [z * f, y]);
    let k = 1;
    for (let j = 1; j < o.length; j++) if (Math.hypot(o[j][0] - o[j - 1][0], o[j][1] - o[j - 1][1]) > Math.hypot(o[k][0] - o[k - 1][0], o[k][1] - o[k - 1][1])) k = j;
    const mid: Vec2 = [(o[k][0] + o[k - 1][0]) / 2 + b, (o[k][1] + o[k - 1][1]) / 2 + 0.013];
    return [...o.slice(0, k), mid, ...o.slice(k)];
  };
  /** A silhouette whose height and width maps are the identity, so the shell must pass through the outlines as given. */
  const plain = (over: Partial<EndSilhouette>) => silhouette({
    sideTop: [[0, Math.max(...ys)], [START, Math.max(...ys)]],
    sideBottom: [[0, Math.min(...ys)], [START, Math.min(...ys)]],
    plan: [],
    ...over,
  });

  it('an end outline vertex between the uniform samples is on the shell (I1)', () => {
    const outline = bumped(0.8, 0.1);
    const g = shellOf(withSilhouette(plain({ endOutline: outline })), 0).geometry;
    const half = gvb15g.sections[0].length / 2;
    for (const [z, y] of outline) expect(distToMesh(g, new THREE.Vector3(half, y, z)), `(${z}, ${y})`).toBeLessThan(1e-3);
  });

  it('a section at an off-grid depth is on the shell (I1)', () => {
    const outline = bumped(0.85, 0.1);
    const g = shellOf(withSilhouette(plain({ endOutline: cs.map(([z, y]): Vec2 => [z * 0.8, y]), sections: [{ d: 0.37, outline }] })), 0).geometry;
    const x = gvb15g.sections[0].length / 2 - 0.37;
    for (const [z, y] of outline) expect(distToMesh(g, new THREE.Vector3(x, y, z)), `(${z}, ${y})`).toBeLessThan(1e-3);
  });

  it('a side or plan vertex at an off-grid depth is on the shell (I1)', () => {
    const top = Math.max(...ys);
    const s = plain({
      sideTop: [[0, top - 0.3], [0.37, top - 0.08], [START, top]],
      plan: [{ y: 1.5, half: [[0, 0.9], [0.83, 1.13], [START, 1.2]] }],
    });
    const g = shellOf(withSilhouette(s), 0).geometry;
    const half = gvb15g.sections[0].length / 2;
    expect(distToMesh(g, new THREE.Vector3(half - 0.37, top - 0.08, 1e-4))).toBeLessThan(1e-3);
    expect(distToMesh(g, new THREE.Vector3(half - 0.83, 1.5, 1.13))).toBeLessThan(1e-3);
  });

  it('cornerIndices keeps the corners and drops collinear vertices', () => {
    const line: Vec2[] = [[0, 0], [0.1, 0.1], [0.2, 0.2], [0.3, 0.3000001], [0.4, 0.2], [0.5, 0.1]];
    expect(cornerIndices(line)).toEqual([0, 3, 5]);
    expect(cornerIndices([[0, 0], [1, 1]])).toEqual([0, 1]);
    expect(cornerIndices([[0, 0, 0], [0.5, 0.5, 0.2], [1, 0, 0]])).toEqual([0, 1, 2]);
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

  it('floor stays inside the silhouette with the middle margin, continuous at start', () => {
    const s = silhouette();
    const type = withSilhouette(s);
    const last = type.sections.length - 1;
    const middleHw = gvb15g.specs.width / 2 - 0.3;
    for (const [i, sign] of [[0, 1], [last, -1]] as const) {
      // the shell's own rings: sampled at its ring parameters
      const us = loftRingParams(cs, shellApertures(type, i), i === 0 ? { front: s } : { rear: s });
      const ringHw = (d: number) => halfWidthAt(silhouetteRingAt(cs, s, d, us), floorHeight);
      const margin0 = ringHw(START) - middleHw;
      const floor = buildBody(type, i).getObjectByName(`floor_${i}`) as THREE.Mesh;
      const p = floor.geometry.getAttribute('position');
      const L = type.sections[i].length;
      // top-face outline as (d, half-width), one half-width per d
      const byD = new Map<number, number>();
      for (let k = 0; k < p.count; k++) {
        if (Math.abs(p.getY(k) - floorHeight) > 1e-6) continue;
        const d = L / 2 - sign * p.getX(k);
        byD.set(d, Math.max(byD.get(d) ?? 0, Math.abs(p.getZ(k))));
      }
      const outline = [...byD].sort((a, b) => a[0] - b[0]);
      // (a) at every end ring
      let checked = 0;
      for (const [d, w] of outline) {
        if (d > START + 1e-6) continue;
        expect(w).toBeLessThanOrEqual(ringHw(d) - margin0 + 1e-6);
        checked++;
      }
      expect(checked).toBeGreaterThan(40);
      // (b) no step at start
      const hwAt = (d: number) => {
        const k = outline.findIndex(([od]) => od >= d);
        const [d0, w0] = outline[k - 1], [d1, w1] = outline[k];
        return w0 + ((w1 - w0) * (d - d0)) / (d1 - d0);
      };
      expect(Math.abs(hwAt(START - 1e-6) - hwAt(START + 1e-6))).toBeLessThanOrEqual(1e-6);
      for (let k = 0; k < p.count; k++) {
        const d = L / 2 - sign * p.getX(k);
        if (Math.abs(p.getY(k) - floorHeight) < 1e-6 && Math.abs(d - START) < 1e-6) expect(Math.abs(Math.abs(p.getZ(k)) - middleHw)).toBeLessThanOrEqual(1e-6);
      }
    }
  });

  it('interior walls stop at the end-region start', () => {
    // a start longer than the nose (2.2), stretched in d
    const base = silhouette();
    const start = 2.5;
    const k = start / START;
    const stretch = (c: Vec2[]): Vec2[] => c.map(([d, v]) => [d * k, v]);
    const s: EndSilhouette = { ...base, start, sideTop: stretch(base.sideTop), sideBottom: stretch(base.sideBottom), plan: base.plan.map((pl) => ({ ...pl, half: stretch(pl.half) })) };
    const type = withSilhouette(s);
    expect(validateType(type).ok).toBe(true);
    const root = buildRig(type);
    const last = type.sections.length - 1;
    for (const [i, sign] of [[0, 1], [last, -1]] as const) {
      const body = root.getObjectByName(`body_${i}`)!;
      const L = type.sections[i].length;
      root.updateMatrixWorld(true);
      let walls = 0;
      body.traverse((o) => {
        if (!(o instanceof THREE.Mesh) || !o.name.startsWith(`interior_${i}_wall_`)) return;
        walls++;
        const box = new THREE.Box3().setFromObject(o);
        const xs = [box.min.x, box.max.x].map((x) => x - body.position.x);
        for (const x of xs) expect(L / 2 - sign * x).toBeGreaterThanOrEqual(start - 1e-6);
      });
      expect(walls).toBeGreaterThan(0);
    }
  });
});
