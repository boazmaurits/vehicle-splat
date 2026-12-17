import * as THREE from 'three';
import type { Vec2 } from '@vs/vehicle-type';

const EPS = 1e-12;

const unit = (a: Vec2, b: Vec2): Vec2 => {
  const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
  return [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
};

/**
 * Sweep a closed (d, y) profile along a (d, z) plan path that starts at z = 0, and mirror it to z < 0.
 * Output axes: x = d, y = y, z = z (end-local). Non-indexed, with split normals at the profile's sharp vertices.
 *
 * At each path vertex the profile lies in the plane of +y and the in-plan normal n = (t_z, −t_d) of the vertex
 * tangent t (the normalised sum of the adjacent segment directions). n points +d at the centre plane, so a profile
 * point (d, y) lands at pathPoint + (d − minD)·n, at height y (no mitre, so the
 * section is exactly the profile at every path vertex). With path[0].d = minD the centre-plane section is
 * the profile itself. The path is mirrored before sweeping, so the halves join at z = 0 without a seam; the two far
 * ends are capped.
 */
export function sweepGeometry(profile: { pts: Vec2[]; sharp: number[] }, path: Vec2[]): THREE.BufferGeometry {
  // Profile: drop repeated consecutive points (a repeated closing point too; a dropped point's sharp flag goes to the
  // point it repeats), then wind counter-clockwise in (d, y).
  const same = (a: Vec2, b: Vec2) => Math.hypot(a[0] - b[0], a[1] - b[1]) < EPS;
  let pts: Vec2[] = [];
  const kept: number[] = []; // original index -> deduped index
  for (const p of profile.pts) {
    if (pts.length === 0 || !same(p, pts[pts.length - 1])) pts.push(p);
    kept.push(pts.length - 1);
  }
  if (pts.length > 1 && same(pts[0], pts[pts.length - 1])) {
    pts.pop();
    for (let j = 0; j < kept.length; j++) if (kept[j] === pts.length) kept[j] = 0;
  }
  if (pts.length < 3) throw new Error(`sweepGeometry: profile needs at least 3 distinct points (has ${pts.length})`);
  let sharp = new Set(profile.sharp.filter((j) => j >= 0 && j < kept.length).map((j) => kept[j]));
  const m = pts.length;
  let area = 0;
  for (let j = 0; j < m; j++) {
    const [a, b] = [pts[j], pts[(j + 1) % m]];
    area += a[0] * b[1] - b[0] * a[1];
  }
  if (area < 0) {
    pts = pts.slice().reverse();
    sharp = new Set([...sharp].map((j) => m - 1 - j));
  }
  const minD = Math.min(...pts.map((p) => p[0]));
  const prof = pts.map(([d, y]): Vec2 => [d - minD, y]);
  /** Outward 2D normal of profile edge j -> j+1, in (a, y). */
  const edgeN = prof.map((a, j): Vec2 => {
    const [ea, ey] = unit(a, prof[(j + 1) % m]);
    return [ey, -ea];
  });

  // Path: drop repeated points, mirror to z < 0 (z = 0 point shared).
  const half: Vec2[] = [];
  for (const p of path) {
    const q = half[half.length - 1];
    if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > EPS) half.push(p);
  }
  if (half.length < 2) throw new Error(`sweepGeometry: path needs at least 2 distinct points (has ${half.length})`);
  const full: Vec2[] = [...half.slice(1).reverse().map(([d, z]): Vec2 => [d, -z]), ...half];
  const K = full.length;

  // Per path vertex: tangent t and in-plan normal n.
  const frames = full.map((p, k) => {
    const segs: Vec2[] = [];
    if (k > 0) segs.push(unit(full[k - 1], p));
    if (k < K - 1) segs.push(unit(p, full[k + 1]));
    const sd = segs.reduce((s, u) => s + u[0], 0), sz = segs.reduce((s, u) => s + u[1], 0);
    const l = Math.hypot(sd, sz);
    const t: Vec2 = [sd / l, sz / l];
    return { t, n: [t[1], -t[0]] as Vec2 };
  });

  const pos = frames.map(({ n }, k) => prof.map(([a, y]) => new THREE.Vector3(full[k][0] + a * n[0], y, full[k][1] + a * n[1])));
  /** 3D normal for profile edge j at ring k. */
  const edgeNormal = (k: number, j: number) => {
    const [na, ny] = edgeN[j];
    const { n } = frames[k];
    return new THREE.Vector3(na * n[0], ny, na * n[1]).normalize();
  };
  /** Normal at ring k, profile vertex j, for a face on edge e (e = j or j − 1). */
  const vertexNormal = (k: number, j: number, e: number) =>
    sharp.has(j) ? edgeNormal(k, e) : edgeNormal(k, (j + m - 1) % m).add(edgeNormal(k, j)).normalize();

  const positions: number[] = [];
  const normals: number[] = [];
  const corner = (p: THREE.Vector3, n: THREE.Vector3) => {
    positions.push(p.x, p.y, p.z);
    normals.push(n.x, n.y, n.z);
  };
  for (let k = 0; k < K - 1; k++) {
    for (let j = 0; j < m; j++) {
      const j1 = (j + 1) % m;
      const c00 = [pos[k][j], vertexNormal(k, j, j)] as const;
      const c01 = [pos[k][j1], vertexNormal(k, j1, j)] as const;
      const c10 = [pos[k + 1][j], vertexNormal(k + 1, j, j)] as const;
      const c11 = [pos[k + 1][j1], vertexNormal(k + 1, j1, j)] as const;
      for (const c of [c00, c01, c10, c10, c01, c11]) corner(...c);
    }
  }

  // Caps: triangulate the profile, facing −t at the first ring and +t at the last.
  const tris = THREE.ShapeUtils.triangulateShape(prof.map(([a, y]) => new THREE.Vector2(a, y)), []);
  for (const [k, sign] of [[0, -1], [K - 1, 1]] as const) {
    const [td, tz] = frames[k].t;
    const out = new THREE.Vector3(sign * td, 0, sign * tz);
    for (const [a, b, c] of tris) {
      const [pa, pb, pc] = [pos[k][a], pos[k][b], pos[k][c]];
      const face = new THREE.Vector3().crossVectors(pb.clone().sub(pa), pc.clone().sub(pa));
      for (const p of face.dot(out) >= 0 ? [pa, pb, pc] : [pa, pc, pb]) corner(p, out);
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  return g;
}
