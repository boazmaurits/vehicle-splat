import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import type { Vec2, Vec3 } from '@vs/vehicle-type';
import { sweepGeometry } from '../src/sweep';
import { patchGeometry } from '../src/patch';

const MERGE = 1e-6;
const DEG = 180 / Math.PI;

const vertsOf = (g: THREE.BufferGeometry) => {
  const pos = g.getAttribute('position');
  const nor = g.getAttribute('normal');
  return Array.from({ length: pos.count }, (_, k) => ({
    p: new THREE.Vector3().fromBufferAttribute(pos, k),
    n: new THREE.Vector3().fromBufferAttribute(nor, k),
  }));
};
const trianglesOf = (g: THREE.BufferGeometry): THREE.Triangle[] => {
  const v = vertsOf(g);
  const out: THREE.Triangle[] = [];
  for (let k = 0; k < v.length; k += 3) out.push(new THREE.Triangle(v[k].p, v[k + 1].p, v[k + 2].p));
  return out;
};

/** Watertight after merging at 1e-6: every edge used by exactly 2 triangles, in opposite directions; volume > 0. */
const expectWatertight = (g: THREE.BufferGeometry) => {
  expect(g.index).toBeNull();
  const key = (p: THREE.Vector3) => `${Math.round(p.x / MERGE)},${Math.round(p.y / MERGE)},${Math.round(p.z / MERGE)}`;
  const directed = new Map<string, number>();
  let volume = 0;
  const vs = vertsOf(g);
  trianglesOf(g).forEach((t, i) => {
    // corner normals face the same way as the triangle
    const fn = t.getNormal(new THREE.Vector3());
    for (let c = 0; c < 3; c++) expect(vs[3 * i + c].n.dot(fn)).toBeGreaterThan(0);
    const ks = [key(t.a), key(t.b), key(t.c)];
    expect(new Set(ks).size, 'degenerate triangle').toBe(3);
    for (let e = 0; e < 3; e++) {
      const id = `${ks[e]}|${ks[(e + 1) % 3]}`;
      directed.set(id, (directed.get(id) ?? 0) + 1);
    }
    volume += t.a.dot(new THREE.Vector3().crossVectors(t.b, t.c)) / 6;
  });
  for (const [id, n] of directed) {
    expect(n, `directed edge ${id}`).toBe(1);
    const [a, b] = id.split('|');
    expect(directed.get(`${b}|${a}`), `edge ${id} has no opposite`).toBe(1);
  }
  expect(volume).toBeGreaterThan(0);
};
const expectSymmetricZ = (g: THREE.BufferGeometry) => {
  g.computeBoundingBox();
  const b = g.boundingBox!;
  expect(b.max.z).toBeGreaterThan(0.1);
  expect(Math.abs(b.max.z + b.min.z)).toBeLessThan(1e-9);
  // every vertex has a mirror vertex
  const key = (p: THREE.Vector3) => `${Math.round(p.x / MERGE)},${Math.round(p.y / MERGE)},${Math.round(p.z / MERGE)}`;
  const keys = new Set(vertsOf(g).map((v) => key(v.p)));
  for (const v of vertsOf(g)) expect(keys.has(key(new THREE.Vector3(v.p.x, v.p.y, -v.p.z)))).toBe(true);
};

// ---- sweep -------------------------------------------------------------------------------------------------------

/** Asymmetric closed (d, y) bumper profile, clockwise in (d, y), min d = 0.05; vertex 1 is the sharp lower front edge. */
const profile = {
  pts: [[0.2, 0.3], [0.05, 0.35], [0.06, 0.6], [0.12, 0.7], [0.3, 0.65]] as Vec2[],
  sharp: [1, 4],
};
/** Curved plan path (d, z) from the centre plane outward; starts at the profile's min d. */
const path: Vec2[] = [[0.05, 0], [0.06, 0.4], [0.12, 0.8], [0.3, 1.05], [0.6, 1.15]];

describe('sweepGeometry', () => {
  it('sweep reproduces the profile at the centre plane', () => {
    const g = sweepGeometry(profile, path);
    const centre = vertsOf(g).filter((v) => Math.abs(v.p.z) < 1e-9);
    expect(centre.length).toBeGreaterThan(0);
    // every profile point is present at z = 0, and every z = 0 vertex is a profile point
    for (const [d, y] of profile.pts) expect(centre.some((v) => Math.hypot(v.p.x - d, v.p.y - y) < 1e-6), `${d},${y}`).toBe(true);
    for (const v of centre) expect(profile.pts.some(([d, y]) => Math.hypot(v.p.x - d, v.p.y - y) < 1e-6)).toBe(true);
  });

  it('sweep follows the path off the centre plane', () => {
    const g = sweepGeometry(profile, path);
    // the profile's min-d vertex sits on every path point (path end on the right half)
    for (const [d, z] of path) {
      expect(vertsOf(g).some((v) => Math.hypot(v.p.x - d, v.p.y - 0.35, v.p.z - z) < 1e-6), `${d},${z}`).toBe(true);
    }
  });

  it('sweep is closed and symmetric', () => {
    const g = sweepGeometry(profile, path);
    expectWatertight(g);
    expectSymmetricZ(g);
  });

  it('a counter-clockwise profile with a repeated closing point gives a closed sweep', () => {
    // reversed: [p0, p4, p3, p2, p1, p0], so the sharp vertices p1 and p4 are at 4 and 1
    const ccw = { pts: [...profile.pts, profile.pts[0]].reverse(), sharp: [1, 4] };
    const g = sweepGeometry(ccw, path);
    expectWatertight(g);
    expectSymmetricZ(g);
  });

  it('sharp profile vertex gives a hard edge', () => {
    const g = sweepGeometry(profile, path);
    // ring at path point 2 (right half), well away from the caps
    const at = (pt: Vec2) => {
      const q = new THREE.Vector3(...vertex(path, 2, pt));
      return vertsOf(g).filter((v) => v.p.distanceTo(q) < 1e-6);
    };
    const angleSpread = (vs: { n: THREE.Vector3 }[]) => {
      let max = 0;
      for (const a of vs) for (const b of vs) max = Math.max(max, a.n.angleTo(b.n) * DEG);
      return max;
    };
    const sharpVs = at(profile.pts[1]);
    const smoothVs = at(profile.pts[2]);
    expect(sharpVs.length).toBeGreaterThan(1);
    expect(smoothVs.length).toBeGreaterThan(1);
    expect(angleSpread(sharpVs)).toBeGreaterThan(60);
    expect(angleSpread(smoothVs)).toBeLessThan(1e-3);
  });
});

/** Expected placement of a profile point at interior path vertex k (normal of the bisector tangent), as (x=d, y, z). */
function vertex(p: Vec2[], k: number, pt: Vec2): Vec3 {
  const minD = Math.min(...profile.pts.map((q) => q[0]));
  const dir = (a: Vec2, b: Vec2): Vec2 => {
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
  };
  const u0 = dir(p[k - 1], p[k]), u1 = dir(p[k], p[k + 1]);
  const tl = Math.hypot(u0[0] + u1[0], u0[1] + u1[1]);
  const t: Vec2 = [(u0[0] + u1[0]) / tl, (u0[1] + u1[1]) / tl];
  const n: Vec2 = [t[1], -t[0]];
  const a = pt[0] - minD;
  return [p[k][0] + a * n[0], pt[1], p[k][1] + a * n[1]];
}

// ---- patch -------------------------------------------------------------------------------------------------------

/** Straight curve along z at (d, y), z from 0 to w, with a few uneven vertices. */
const line = (d: number, y: number, w = 1.0, sharp = false) => ({
  pts: [[d, y, 0], [d, y, 0.3 * w], [d, y, 0.45 * w], [d, y, w]] as Vec3[],
  sharp,
});
/** Gently curved panel: three curves, bowed in d towards the outer edge. */
const bowed = (sharpMiddle: boolean) =>
  [0, 0.5, 1].map((y, i) => ({
    pts: Array.from({ length: 7 }, (_, k): Vec3 => {
      const z = (k / 6) * 1.1;
      return [0.05 * i * i + 0.15 * z * z, 0.6 + y, z];
    }),
    sharp: i === 1 && sharpMiddle,
  }));

/** Normalised arc-length parameter of every vertex of a polyline (test-side reference). */
function vertexParams(pts: Vec3[]): number[] {
  const v = pts.map((p) => new THREE.Vector3(...p));
  const cum = [0];
  for (let k = 1; k < v.length; k++) cum.push(cum[k - 1] + v[k].distanceTo(v[k - 1]));
  return cum.map((c) => c / cum[cum.length - 1]);
}
/** The polyline at normalised arc-length u (test-side reference). */
function pointAt(pts: Vec3[], u: number): THREE.Vector3 {
  const v = pts.map((p) => new THREE.Vector3(...p));
  const ps = vertexParams(pts);
  let k = 1;
  while (k < v.length - 1 && ps[k] < u) k++;
  return v[k - 1].clone().lerp(v[k], (u - ps[k - 1]) / (ps[k] - ps[k - 1]));
}
/**
 * The patch columns (test-side reference): every curve's own vertex parameters (merged closer than 1e-6) plus n uniform
 * parameters, a uniform one dropped within 1e-3 of a vertex parameter.
 */
function columnParams(curves: { pts: Vec3[] }[], n: number): number[] {
  const own = curves.flatMap((c) => vertexParams(c.pts)).sort((a, b) => a - b).filter((u, k, a) => k === 0 || u - a[k - 1] >= 1e-6);
  const uniform = Array.from({ length: n }, (_, k) => k / (n - 1)).filter((u) => own.every((v) => Math.abs(u - v) > 1e-3));
  return [...own, ...uniform].sort((a, b) => a - b);
}

describe('patchGeometry', () => {
  it('patch passes through every curve', () => {
    const curves = bowed(false);
    const g = patchGeometry(curves, 0.02);
    const vs = vertsOf(g);
    for (const c of curves) {
      for (const q of columnParams(curves, 24).map((u) => pointAt(c.pts, u))) {
        expect(vs.some((v) => v.p.distanceTo(q) < 1e-6), `${q.toArray()}`).toBe(true);
        // and its mirror
        expect(vs.some((v) => v.p.distanceTo(new THREE.Vector3(q.x, q.y, -q.z)) < 1e-6)).toBe(true);
      }
    }
  });

  it('patch keeps every traced vertex of curves with unequal vertex counts', () => {
    // 3, 6 and 9 vertices at uneven spacing: no vertex of one curve falls on another curve's parameters or the uniform grid
    const curves = [
      { pts: [[0.1, 0.5, 0], [0.13, 0.52, 0.37], [0.3, 0.55, 1.0]] as Vec3[], sharp: false },
      { pts: [[0.05, 1.0, 0], [0.06, 1.01, 0.11], [0.08, 1.0, 0.29], [0.12, 1.03, 0.52], [0.17, 1.02, 0.71], [0.31, 1.0, 1.05]] as Vec3[], sharp: true },
      { pts: Array.from({ length: 9 }, (_, k): Vec3 => { const z = 1.1 * (k / 8) ** 1.3; return [0.08 + 0.2 * z * z, 1.5 + 0.03 * Math.sin(5 * z), z]; }), sharp: false },
    ];
    const vs = vertsOf(patchGeometry(curves, 0.01));
    for (const c of curves) {
      for (const p of c.pts) {
        const q = new THREE.Vector3(...p);
        expect(Math.min(...vs.map((v) => v.p.distanceTo(q))), `${p}`).toBeLessThan(1e-6);
        expect(Math.min(...vs.map((v) => v.p.distanceTo(new THREE.Vector3(q.x, q.y, -q.z))))).toBeLessThan(1e-6);
      }
    }
  });

  it('sharp curve is a crease', () => {
    // folded panel: bottom (0.1, 0) -> middle (0, 0.5) -> top (0.3, 1.0), each curve straight along z
    const crease = (sharp: boolean) => [line(0.1, 0), line(0, 0.5, 1.0, sharp), line(0.3, 1.0)];
    const polyAngle = new THREE.Vector2(-0.1, 0.5).angle() - new THREE.Vector2(0.3, 0.5).angle();
    const expected = Math.abs(polyAngle) * DEG;

    /** Largest angle between the face normals of triangles touching the middle row on its two sides (outer surface). */
    const dihedral = (g: THREE.BufferGeometry) => {
      const below: THREE.Vector3[] = [], above: THREE.Vector3[] = [];
      for (const t of trianglesOf(g)) {
        const n = t.getNormal(new THREE.Vector3());
        if (n.x > -0.2) continue; // outer surface faces -d
        const ys = [t.a.y, t.b.y, t.c.y];
        if (!ys.some((y) => Math.abs(y - 0.5) < 1e-9)) continue;
        if (Math.max(...ys) <= 0.5 + 1e-9) below.push(n);
        else above.push(n);
      }
      expect(below.length).toBeGreaterThan(0);
      expect(above.length).toBeGreaterThan(0);
      return Math.max(...below.flatMap((a) => above.map((b) => a.angleTo(b) * DEG)));
    };

    const g = patchGeometry(crease(true), 0.02);
    expect(Math.abs(dihedral(g) - expected)).toBeLessThan(1);
    // vertex normals at the crease row are split, by the same angle
    const rowNormals = vertsOf(g).filter((v) => Math.abs(v.p.y - 0.5) < 1e-9 && Math.abs(v.p.x) < 1e-9 && v.n.x < -0.2).map((v) => v.n);
    const spread = Math.max(...rowNormals.flatMap((a) => rowNormals.map((b) => a.angleTo(b) * DEG)));
    expect(Math.abs(spread - expected)).toBeLessThan(1);

    // control: the same curves without the sharp flag are smoothed across the middle curve
    expect(dihedral(patchGeometry(crease(false), 0.02))).toBeLessThan(expected / 2);
  });

  it('patch has the given thickness', () => {
    const thickness = 0.02;
    const g = patchGeometry(bowed(false), thickness);
    const tris = trianglesOf(g);
    const back = tris.filter((t) => t.getNormal(new THREE.Vector3()).x > 0.2); // back face looks into the vehicle (+d)
    const outer = vertsOf(g).filter((v) => v.n.x < -0.2);
    // outer vertices between curves, in the middle of the patch
    const mid = outer.filter((v) => v.p.y > 0.8 && v.p.y < 1.4 && Math.abs(v.p.z) < 0.6 && Math.abs(v.p.y - 1.1) > 1e-6);
    expect(mid.length).toBeGreaterThan(10);
    const closest = new THREE.Vector3();
    for (const v of mid) {
      let best = Infinity;
      for (const t of back) best = Math.min(best, t.closestPointToPoint(v.p, closest).distanceTo(v.p));
      expect(Math.abs(best - thickness)).toBeLessThan(1e-4);
    }
  });

  it('patch back face lies inward (+d) of the outer surface', () => {
    const g = patchGeometry([line(0.1, 0), line(0.1, 1)], 0.03);
    g.computeBoundingBox();
    expect(g.boundingBox!.min.x).toBeCloseTo(0.1, 6);
    expect(g.boundingBox!.max.x).toBeCloseTo(0.13, 6);
  });

  it('patch is watertight and symmetric', () => {
    for (const curves of [bowed(false), bowed(true), [line(0.1, 0), line(0, 0.5, 1, true), line(0.3, 1.0)]]) {
      const g = patchGeometry(curves, 0.02, { across: 10, between: 3 });
      expectWatertight(g);
      expectSymmetricZ(g);
    }
  });
});

describe('degenerate input', () => {
  it('sweep rejects a path with fewer than 2 distinct points', () => {
    expect(() => sweepGeometry(profile, [[0.05, 0]])).toThrow(/path needs at least 2 distinct points/);
    expect(() => sweepGeometry(profile, [[0.05, 0], [0.05, 0], [0.05, 0]])).toThrow(/path needs at least 2 distinct points/);
  });

  it('sweep dedupes repeated profile points and keeps their sharp flags', () => {
    // every point doubled; sharp indices point at the copies (3 = p1's copy, 8 = p4)
    const doubled = { pts: profile.pts.flatMap((p) => [p, p]), sharp: [3, 8] };
    const g = sweepGeometry(doubled, path);
    expectWatertight(g);
    const ref = sweepGeometry(profile, path);
    expect(Array.from(g.getAttribute('position').array)).toEqual(Array.from(ref.getAttribute('position').array));
    expect(Array.from(g.getAttribute('normal').array)).toEqual(Array.from(ref.getAttribute('normal').array));
  });

  it('sweep rejects a profile with fewer than 3 distinct points', () => {
    const flat = { pts: [[0, 0.3], [0.2, 0.3], [0.2, 0.3], [0, 0.3]] as Vec2[], sharp: [] };
    expect(() => sweepGeometry(flat, path)).toThrow(/profile needs at least 3 distinct points/);
  });

  it('patch rejects fewer than 2 curves', () => {
    expect(() => patchGeometry([line(0.1, 0)], 0.02)).toThrow(/at least 2 curves/);
  });
});
