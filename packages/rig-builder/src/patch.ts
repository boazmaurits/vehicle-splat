import * as THREE from 'three';
import type { Vec3 } from '@vs/vehicle-type';
import { cornerIndices } from './corners';

const KNOT_EPS = 1e-9;

/** Column parameters closer than this merge. */
const PARAM_MERGE = 1e-6;
/** An evenly spaced column this close to a vertex parameter is dropped. */
const SAMPLE_GAP = 1e-3;

/** Normalised arc-length parameter (0..1) of every vertex of a polyline. */
function vertexParams(pts: Vec3[]): number[] {
  const cum = [0];
  for (let k = 1; k < pts.length; k++) cum.push(cum[k - 1] + Math.hypot(...pts[k].map((v, i) => v - pts[k - 1][i])));
  const total = cum[cum.length - 1];
  return cum.map((c, k) => (total > 0 ? c / total : k / Math.max(1, pts.length - 1)));
}

/**
 * The shared column parameters: every curve's own vertex parameters (closer than 1e-6 merged), so each curve keeps its
 * traced vertices (`cornerIndices`: a vertex within CORNER_TOL of the line through its neighbours is on the grid anyway), plus `across` evenly spaced parameters, skipping those within 1e-3 of a vertex parameter.
 */
function columnParams(curves: { pts: Vec3[] }[], across: number): number[] {
  const merge = (vs: number[]) => vs.sort((a, b) => a - b).filter((u, k, a) => k === 0 || u - a[k - 1] >= PARAM_MERGE);
  const own = merge(curves.flatMap((c) => {
    const ps = vertexParams(c.pts);
    return cornerIndices(c.pts).map((k) => ps[k]);
  }));
  const even = Array.from({ length: across }, (_, k) => k / (across - 1)).filter((u) => own.every((v) => Math.abs(u - v) > SAMPLE_GAP));
  return merge([...own, ...even]);
}

/** The polyline at the given normalised arc-length parameters (ascending; end points kept exactly). */
function sampleAt(pts: Vec3[], us: number[]): THREE.Vector3[] {
  const v = pts.map((p) => new THREE.Vector3(...p));
  const ps = vertexParams(pts);
  let k = 1;
  return us.map((u, i) => {
    if (i === 0) return v[0].clone();
    if (i === us.length - 1) return v[v.length - 1].clone();
    while (k < v.length - 1 && ps[k] < u) k++;
    const span = ps[k] - ps[k - 1];
    return v[k - 1].clone().lerp(v[k], span > 0 ? Math.min(1, Math.max(0, (u - ps[k - 1]) / span)) : 1);
  });
}

/** Centripetal Catmull–Rom (Barry–Goldman) between p1 and p2 at u in [0, 1]. */
function catmullRom(p0: THREE.Vector3, p1: THREE.Vector3, p2: THREE.Vector3, p3: THREE.Vector3, u: number): THREE.Vector3 {
  const knot = (a: THREE.Vector3, b: THREE.Vector3) => Math.max(Math.sqrt(a.distanceTo(b)), KNOT_EPS);
  const t0 = 0, t1 = knot(p0, p1), t2 = t1 + knot(p1, p2), t3 = t2 + knot(p2, p3);
  const t = t1 + (t2 - t1) * u;
  const mix = (a: THREE.Vector3, b: THREE.Vector3, ta: number, tb: number) =>
    a.clone().multiplyScalar((tb - t) / (tb - ta)).addScaledVector(b, (t - ta) / (tb - ta));
  const a1 = mix(p0, p1, t0, t1), a2 = mix(p1, p2, t1, t2), a3 = mix(p2, p3, t2, t3);
  const b1 = mix(a1, a2, t0, t2), b2 = mix(a2, a3, t1, t3);
  return mix(b1, b2, t1, t2);
}

/**
 * A thick surface through (d, y, z) curves ordered bottom -> top, each running from z = 0 outward, mirrored to z < 0.
 * Output axes: x = d, y = y, z = z (end-local). Non-indexed, with split normals along sharp curves.
 *
 * Every curve is sampled at the same columns (`columnParams`): the union of all curves' own vertex parameters (normalised
 * arc length) and `across` evenly spaced ones, so each traced vertex is a grid vertex. Between consecutive curves `between` rows are added per
 * column by centripetal Catmull–Rom across the curves. A sharp curve ends the spline on both sides (runs are
 * splined independently, a 2-curve run is linear), so it is a crease. The outer surface faces −d (out of the vehicle);
 * the back face is offset by `thickness` along the inward (+d side) surface normal, and the boundary — bottom curve,
 * top curve and the two outer side edges — is stitched closed. The z = 0 join is not a seam: the mirrored half is
 * part of the same grid.
 */
export function patchGeometry(
  curves: { pts: Vec3[]; sharp: boolean }[],
  thickness: number,
  samples: { across?: number; between?: number } = {},
): THREE.BufferGeometry {
  if (curves.length < 2) throw new Error(`patchGeometry: needs at least 2 curves (has ${curves.length})`);
  const across = samples.across ?? 24;
  const between = samples.between ?? 4;
  const us = columnParams(curves, across);
  const rs = curves.map((c) => sampleAt(c.pts, us));
  const nc = curves.length;

  // Rows on the right half (column 0 at z = 0), and which rows are creases.
  const rows: THREE.Vector3[][] = [];
  const creaseRow = new Set<number>();
  /** Run (first, last curve index) containing the span i -> i + 1. */
  const runOf = (i: number) => {
    let a = i, b = i + 1;
    while (a > 0 && !curves[a].sharp) a--;
    while (b < nc - 1 && !curves[b].sharp) b++;
    return [a, b];
  };
  for (let i = 0; i < nc; i++) {
    if (curves[i].sharp && i > 0 && i < nc - 1) creaseRow.add(rows.length);
    rows.push(rs[i]);
    if (i === nc - 1) break;
    const [a, b] = runOf(i);
    for (let s = 1; s <= between; s++) {
      const u = s / (between + 1);
      rows.push(
        rs[i].map((p1, j) => {
          const p2 = rs[i + 1][j];
          const p0 = i > a ? rs[i - 1][j] : p1.clone().multiplyScalar(2).sub(p2);
          const p3 = i + 1 < b ? rs[i + 2][j] : p2.clone().multiplyScalar(2).sub(p1);
          return catmullRom(p0, p1, p2, p3, u);
        }),
      );
    }
  }

  // Full grid, columns from the far left edge (−z) through z = 0 to the far right edge.
  const grid = rows.map((row) => [...row.slice(1).reverse().map((p) => new THREE.Vector3(p.x, p.y, -p.z)), ...row]);
  const R = grid.length, C = grid[0].length;

  // Outward normals per vertex, split at crease rows: side 0 for faces below the row, side 1 for faces above.
  const normalAt = (r: number, c: number, side: 0 | 1) => {
    const dc = grid[r][Math.min(c + 1, C - 1)].clone().sub(grid[r][Math.max(c - 1, 0)]);
    const oneSided = creaseRow.has(r) || r === 0 || r === R - 1;
    const lo = oneSided ? (side === 0 ? Math.max(r - 1, 0) : r) : r - 1;
    const hi = oneSided ? (side === 0 ? r : Math.min(r + 1, R - 1)) : r + 1;
    const dr = grid[hi][c].clone().sub(grid[lo][c]);
    if (lo === hi) return normalAt(r, c, side === 0 ? 1 : 0);
    return new THREE.Vector3().crossVectors(dc, dr).normalize();
  };
  const nrm = grid.map((row, r) => row.map((_, c) => [normalAt(r, c, 0), normalAt(r, c, 1)] as const));
  // Back face: one offset direction per vertex (the average of both sides at a crease), so the back surface stays whole.
  const back = grid.map((row, r) =>
    row.map((p, c) => p.clone().addScaledVector(nrm[r][c][0].clone().add(nrm[r][c][1]).normalize(), -thickness)),
  );

  const positions: number[] = [];
  const normals: number[] = [];
  const tri = (...cs: (readonly [THREE.Vector3, THREE.Vector3])[]) => {
    for (const [p, n] of cs) {
      positions.push(p.x, p.y, p.z);
      normals.push(n.x, n.y, n.z);
    }
  };
  for (let r = 0; r < R - 1; r++) {
    for (let c = 0; c < C - 1; c++) {
      // corners at row r use their "above" normal, corners at row r + 1 their "below" normal
      const o00 = [grid[r][c], nrm[r][c][1]] as const;
      const o01 = [grid[r][c + 1], nrm[r][c + 1][1]] as const;
      const o10 = [grid[r + 1][c], nrm[r + 1][c][0]] as const;
      const o11 = [grid[r + 1][c + 1], nrm[r + 1][c + 1][0]] as const;
      tri(o00, o01, o10, o10, o01, o11);
      const b = (rr: number, cc: number, side: 0 | 1) => [back[rr][cc], nrm[rr][cc][side].clone().negate()] as const;
      tri(b(r, c, 1), b(r + 1, c, 0), b(r, c + 1, 1), b(r + 1, c, 0), b(r + 1, c + 1, 0), b(r, c + 1, 1));
    }
  }

  // Boundary loop of the outer grid, in the direction the outer faces use its edges; each side quad uses them reversed.
  const loop: [number, number][] = [];
  for (let c = 0; c < C - 1; c++) loop.push([0, c]);
  for (let r = 0; r < R - 1; r++) loop.push([r, C - 1]);
  for (let c = C - 1; c > 0; c--) loop.push([R - 1, c]);
  for (let r = R - 1; r > 0; r--) loop.push([r, 0]);
  for (let k = 0; k < loop.length; k++) {
    const [ra, ca] = loop[k], [rb, cb] = loop[(k + 1) % loop.length];
    const a = grid[ra][ca], bb = grid[rb][cb], a2 = back[ra][ca], b2 = back[rb][cb];
    const n = new THREE.Vector3().crossVectors(a.clone().sub(bb), a2.clone().sub(bb)).normalize();
    tri([bb, n], [a, n], [a2, n], [bb, n], [a2, n], [b2, n]);
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  return g;
}
