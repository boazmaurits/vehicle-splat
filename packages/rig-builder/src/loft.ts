import * as THREE from 'three';
import type { EndSilhouette, NoseDef, Vec2 } from '@vs/vehicle-type';
import { sampleOutline, silhouetteRingAt, silhouetteRingParams, silhouetteStations } from './silhouette';

const EPS = 1e-9;
const MERGE = 1e-6;

/** Rectangular hole in one side wall of the shell (section-local x, y); used for door openings. */
export interface Aperture {
  side: 'L' | 'R';
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/**
 * Inserts a vertex wherever a cross-section segment crosses one of `ys` (strictly between its end points), so that
 * aperture edges at those heights land on ring vertices.
 */
export function refineCrossSection(cs: Vec2[], ys: number[]): Vec2[] {
  const out: Vec2[] = [cs[0]];
  for (let k = 0; k < cs.length - 1; k++) {
    const [za, ya] = cs[k], [zb, yb] = cs[k + 1];
    const lo = Math.min(ya, yb), hi = Math.max(ya, yb);
    const cuts = [...new Set(ys)]
      .filter((y) => y > lo + MERGE && y < hi - MERGE)
      .map((y) => (y - ya) / (yb - ya))
      .sort((a, b) => a - b);
    for (const f of cuts) out.push([za + (zb - za) * f, ya + (yb - ya) * f]);
    out.push(cs[k + 1]);
  }
  return out;
}

/** Linear interpolation of the nose stations at t (0 = start of nose, 1 = extreme). */
export function sampleNose(def: NoseDef, t: number): { widthScale: number; heightScale: number } {
  const st = [...def.stations].sort((a, b) => a.t - b.t);
  if (t <= st[0].t) return st[0];
  const last = st[st.length - 1];
  if (t >= last.t) return last;
  for (let k = 0; k < st.length - 1; k++) {
    const a = st[k], b = st[k + 1];
    if (t <= b.t) {
      const f = b.t === a.t ? 0 : (t - a.t) / (b.t - a.t);
      return {
        widthScale: a.widthScale + (b.widthScale - a.widthScale) * f,
        heightScale: a.heightScale + (b.heightScale - a.heightScale) * f,
      };
    }
  }
  return last;
}

/**
 * Loft a closed shell along x (section-local, centred on 0, spanning -length/2..+length/2).
 * `crossSection` is the right-half outline (z >= 0) from bottom centre to roof centre; it is mirrored for the left half.
 * With a nose, over the last `nose.def.length` metres (at the front or rear end) widthScale scales z and
 * heightScale scales y above `floorHeight` only. Ends are capped with a fan.
 * `floorHeight` is not part of the nose def, so it is passed as an optional trailing argument (default 0).
 * `apertures` cut rectangular holes in the side walls (door openings): rings are added at their x edges, the
 * cross-section gets vertices at their y edges, and wall quads inside a rectangle are not emitted. The shell stays
 * closed everywhere else.
 * `ends` (end-local silhouettes) replace the nose at their end: over the last `start` metres the rings follow
 * `silhouetteRingAt` at `silhouetteStations` (END_RINGS_PER_METRE plus every traced depth), and the end cap is fanned
 * at the d = 0 ring. All rings then share one point count, `loftRingParams`: every vertex of the cross-section, end
 * outlines and sections, plus evenly spaced arc-length samples.
 */
export function loftSection(
  crossSection: Vec2[],
  length: number,
  nose?: { atFront: boolean; def: NoseDef },
  ringsPerMetre = 4,
  floorHeight = 0,
  apertures: Aperture[] = [],
  ends?: { front?: EndSilhouette; rear?: EndSilhouette },
): THREE.BufferGeometry {
  const refined = refineCrossSection(crossSection, apertures.flatMap((a) => [a.y0, a.y1]));
  const sils = ends && [ends.front, ends.rear].some(Boolean) ? ends : undefined;
  // With silhouette ends, the half ring is sampled at shared arc-length parameters so every ring has the same count.
  const us = sils ? loftRingParams(crossSection, apertures, sils) : [];
  const cs = sils ? sampleOutline(refined, us) : refined;
  // Closed ring: right half bottom->roof, then mirrored left half roof->bottom (skipping points on the centreline).
  const ring: Vec2[] = [...cs];
  const mirrored: number[] = [];
  for (let k = cs.length - 1; k >= 0; k--) {
    if (cs[k][0] > EPS) {
      ring.push([-cs[k][0], cs[k][1]]);
      mirrored.push(k);
    }
  }
  const m = ring.length;
  // a silhouette replaces the nose at its end
  if (sils && nose && (nose.atFront ? sils.front : sils.rear)) nose = undefined;

  // Ring x positions, front-to-back sorted ascending.
  const half = length / 2;
  const noseLen = nose ? Math.min(nose.def.length, length) : 0;
  const xs: number[] = [];
  const span = (a: number, b: number, perMetre: number) => {
    const n = Math.max(1, Math.ceil((b - a) * perMetre - 1e-9));
    for (let k = 0; k <= n; k++) xs.push(a + ((b - a) * k) / n);
  };
  if (sils) {
    const frontLen = sils.front ? Math.min(sils.front.start, length) : nose?.atFront ? noseLen : 0;
    const rearLen = sils.rear ? Math.min(sils.rear.start, length) : nose && !nose.atFront ? noseLen : 0;
    const noseRings = ringsPerMetre * 2;
    // a silhouette end region gets its own stations (grid plus traced depths); the boundary rings repeat and merge below
    if (sils.rear && rearLen > EPS) xs.push(...silhouetteStations(sils.rear, rearLen).map((d) => -half + d));
    if (sils.front && frontLen > EPS) xs.push(...silhouetteStations(sils.front, frontLen).map((d) => half - d));
    const parts: [number, number, number][] = [
      [-half, -half + rearLen, sils.rear ? 0 : noseRings],
      [-half + rearLen, half - frontLen, ringsPerMetre],
      [half - frontLen, half, sils.front ? 0 : noseRings],
    ];
    for (const [a, b, r] of parts) {
      if (b - a < EPS || r === 0) continue;
      span(a, b, r);
    }
  } else if (!nose) {
    span(-half, half, ringsPerMetre);
  } else {
    const noseRings = ringsPerMetre * 2;
    const noseStart = nose.atFront ? half - noseLen : -half;
    const noseEnd = nose.atFront ? half : -half + noseLen;
    const parts: [number, number, number][] = nose.atFront
      ? [[-half, noseStart, ringsPerMetre], [noseStart, noseEnd, noseRings]]
      : [[noseStart, noseEnd, noseRings], [noseEnd, half, ringsPerMetre]];
    for (const [a, b, r] of parts) {
      if (b - a < EPS) continue;
      const before = xs.length;
      span(a, b, r);
      if (before > 0) xs.splice(before, 1); // drop duplicate boundary ring
    }
  }

  // Extra rings at the aperture x edges (inside the section), so the holes have straight vertical edges.
  for (const a of apertures) for (const x of [a.x0, a.x1]) if (x > -half + MERGE && x < half - MERGE) xs.push(x);
  xs.sort((a, b) => a - b);
  for (let k = xs.length - 1; k > 0; k--) if (xs[k] - xs[k - 1] < MERGE) xs.splice(k, 1);

  const noseT = (x: number): number => {
    if (!nose || noseLen <= 0) return -1;
    const d = nose.atFront ? x - (half - noseLen) : -half + noseLen - x;
    return d < 0 ? -1 : Math.min(1, d / noseLen);
  };

  const positions: number[] = [];
  const indices: number[] = [];
  const ringPoint = (x: number, p: Vec2): [number, number, number] => {
    let z = p[0];
    let y = p[1];
    const t = noseT(x);
    if (t >= 0 && nose) {
      const s = sampleNose(nose.def, t);
      z *= s.widthScale;
      if (y > floorHeight) y = floorHeight + (y - floorHeight) * s.heightScale;
    }
    return [x, y, z];
  };

  /** Silhouette end and end-local d at x, if x is inside a silhouette end region (its d = start ring is the loft's). */
  const silAt = (x: number): { sil: EndSilhouette; d: number } | undefined => {
    if (sils?.front && half - x < Math.min(sils.front.start, length) - MERGE) return { sil: sils.front, d: half - x };
    if (sils?.rear && x + half < Math.min(sils.rear.start, length) - MERGE) return { sil: sils.rear, d: x + half };
    return undefined;
  };
  const ringAt = (x: number): [number, number, number][] => {
    const s = silAt(x);
    if (!s) return ring.map((p) => ringPoint(x, p));
    const h = silhouetteRingAt(crossSection, s.sil, s.d, us);
    return [...h, ...mirrored.map((k): Vec2 => [-h[k][0], h[k][1]])].map(([z, y]) => [x, y, z]);
  };

  // Shell vertices
  for (const x of xs) for (const v of ringAt(x)) positions.push(...v);
  const inAperture = (r: number, i: number, j: number): boolean => {
    const x = (xs[r] + xs[r + 1]) / 2;
    const p = positions, ia = (r * m + i) * 3, ib = (r * m + j) * 3;
    const y = (p[ia + 1] + p[ib + 1]) / 2, z = (p[ia + 2] + p[ib + 2]) / 2;
    return apertures.some((a) => (a.side === 'R' ? z > 0 : z < 0) && x > a.x0 && x < a.x1 && y > a.y0 && y < a.y1);
  };
  for (let r = 0; r < xs.length - 1; r++) {
    for (let i = 0; i < m; i++) {
      const j = (i + 1) % m;
      if (inAperture(r, i, j)) continue;
      const a0 = r * m + i, a1 = r * m + j, b0 = (r + 1) * m + i, b1 = (r + 1) * m + j;
      indices.push(a0, b0, a1, a1, b0, b1);
    }
  }

  // Caps: duplicated ring + centroid fan
  const cap = (r: number, front: boolean) => {
    const base = positions.length / 3;
    let cy = 0, cz = 0;
    for (const v of ringAt(xs[r])) {
      positions.push(...v);
      cy += v[1];
      cz += v[2];
    }
    positions.push(xs[r], cy / m, cz / m);
    const c = base + m;
    for (let i = 0; i < m; i++) {
      const a = base + i, b = base + ((i + 1) % m);
      if (front) indices.push(c, b, a);
      else indices.push(c, a, b);
    }
  };
  cap(xs.length - 1, true);
  cap(0, false);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * The shared half-ring parameters of a loft with silhouette `ends` (`silhouetteRingParams` of the aperture-refined
 * cross-section); the floor edge samples its rings at the same parameters.
 */
export function loftRingParams(crossSection: Vec2[], apertures: Aperture[], ends: { front?: EndSilhouette; rear?: EndSilhouette }): number[] {
  const refined = refineCrossSection(crossSection, apertures.flatMap((a) => [a.y0, a.y1]));
  return silhouetteRingParams(crossSection, refined, [ends.front, ends.rear].filter((s): s is EndSilhouette => !!s));
}
