import * as THREE from 'three';
import type { Vec3 } from '@vs/vehicle-type';
import { endFrame, sideFrame } from './calibrate';
import type { FrontCalib, ImageRef, Px, SideCalib } from './draft';
import { endOverlayCamera, sideOverlayCamera } from './overlay';

/**
 * A camera for one photo, in natural image pixels (u right, v down) and the vehicle frame.
 * `three()` gives a THREE camera for overlays: `projectToPx(cam.three(), image, p)` equals
 * `project(p)`.
 */
export interface ImageCamera {
  kind: 'ortho' | 'persp';
  image: ImageRef;
  project(p: Vec3): Px;
  /** The line of points that project to `px`; `dir` is unit length and points into the scene. */
  ray(px: Px): { origin: Vec3; dir: Vec3 };
  three(): THREE.Camera;
}
export interface PointPair { pointId: string; p: Vec3; px: Px }
export type SolveResult =
  | { ok: true; camera: ImageCamera; rms: number; perPoint: { pointId: string; errPx: number }[] }
  | {
      ok: false;
      error: 'too-few-points' | 'degenerate' | 'high-error';
      rms?: number;
      perPoint?: { pointId: string; errPx: number }[];
      /** high-error only: the one point whose removal brings the RMS within MAX_CALIB_RMS_PX (the best such). */
      suspect?: string;
    };

export const MIN_CALIB_POINTS = 6;
export const MAX_CALIB_RMS_PX = 5;

/** Ortho rays start this far (m) in front of the vehicle, on the viewer's side. */
const ORTHO_RAY_BACK = 1000;
const MAX_LM_ITERS = 200;
/** Plausible focal lengths, as multiples of the image's longer side. */
const MIN_F_FACTOR = 0.2;
const MAX_F_FACTOR = 20;
/**
 * Coplanar points: the smallest relative depth change across the plane (|Δdepth| / centroid depth)
 * that still fixes f. A plane seen nearly face-on leaves f and the distance interchangeable.
 */
const MIN_PLANE_DEPTH_SPREAD = 0.05;

type M3 = number[][];

// ---------- small linear algebra ----------

const dot3 = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross3 = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm3 = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
const scale3 = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const mulMV = (m: M3, v: Vec3): Vec3 => [dot3(m[0] as Vec3, v), dot3(m[1] as Vec3, v), dot3(m[2] as Vec3, v)];
const transpose = (m: M3): M3 => m[0].map((_, j) => m.map((row) => row[j]));
function mulMM(a: M3, b: M3): M3 {
  return a.map((row) => b[0].map((_, j) => row.reduce((s, x, k) => s + x * b[k][j], 0)));
}
const det3 = (m: M3) =>
  m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);

/** Eigen-decomposition of a symmetric matrix (cyclic Jacobi). Values ascending; vectors[i] goes with values[i]. */
function symEig(input: M3): { values: number[]; vectors: number[][] } {
  const n = input.length;
  const a = input.map((r) => r.slice());
  const v: number[][] = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)));
  for (let sweep = 0; sweep < 100; sweep++) {
    let off = 0;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) off += a[p][q] * a[p][q];
    if (off < 1e-30) break;
    for (let p = 0; p < n; p++) {
      for (let q = p + 1; q < n; q++) {
        if (Math.abs(a[p][q]) < 1e-300) continue;
        const theta = (a[q][q] - a[p][p]) / (2 * a[p][q]);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let k = 0; k < n; k++) {
          const akp = a[k][p];
          const akq = a[k][q];
          a[k][p] = c * akp - s * akq;
          a[k][q] = s * akp + c * akq;
        }
        for (let k = 0; k < n; k++) {
          const apk = a[p][k];
          const aqk = a[q][k];
          a[p][k] = c * apk - s * aqk;
          a[q][k] = s * apk + c * aqk;
        }
        for (let k = 0; k < n; k++) {
          const vkp = v[k][p];
          const vkq = v[k][q];
          v[k][p] = c * vkp - s * vkq;
          v[k][q] = s * vkp + c * vkq;
        }
      }
    }
  }
  const order = a.map((r, i) => [r[i], i] as const).sort((x, y) => x[0] - y[0]);
  return { values: order.map(([val]) => val), vectors: order.map(([, i]) => v.map((row) => row[i])) };
}

/** Unit vector x minimising |A x| (smallest eigenvector of AᵀA). */
function nullVector(rows: number[][]): number[] {
  const n = rows[0].length;
  const ata = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  for (const r of rows) for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) ata[i][j] += r[i] * r[j];
  return symEig(ata).vectors[0];
}

/** Solve a small dense system by Gaussian elimination with partial pivoting; null if singular. */
function solveLinear(a: number[][], b: number[]): number[] | null {
  const n = b.length;
  const m = a.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(m[r][c]) > Math.abs(m[piv][c])) piv = r;
    if (Math.abs(m[piv][c]) < 1e-300) return null;
    [m[c], m[piv]] = [m[piv], m[c]];
    for (let r = c + 1; r < n; r++) {
      const k = m[r][c] / m[c][c];
      for (let j = c; j <= n; j++) m[r][j] -= k * m[c][j];
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = m[r][n];
    for (let j = r + 1; j < n; j++) s -= m[r][j] * x[j];
    x[r] = s / m[r][r];
  }
  return x;
}

/** Nearest rotation (polar factor) of a 3x3 matrix with positive determinant. */
function nearestRotation(m: M3): M3 {
  const { values, vectors } = symEig(mulMM(transpose(m), m));
  // (MᵀM)^(-1/2) = V diag(1/sqrt(λ)) Vᵀ
  const inv: M3 = [0, 1, 2].map((i) => [0, 1, 2].map((j) => vectors.reduce((s, v, k) => s + (v[i] * v[j]) / Math.sqrt(Math.max(values[k], 1e-300)), 0)));
  return mulMM(m, inv);
}

/** Rotation matrix of a rotation vector (Rodrigues). */
function rodrigues(w: Vec3): M3 {
  const th = norm3(w);
  if (th < 1e-12) return [[1, -w[2], w[1]], [w[2], 1, -w[0]], [-w[1], w[0], 1]];
  const [x, y, z] = scale3(w, 1 / th);
  const c = Math.cos(th);
  const s = Math.sin(th);
  const C = 1 - c;
  return [
    [c + x * x * C, x * y * C - z * s, x * z * C + y * s],
    [y * x * C + z * s, c + y * y * C, y * z * C - x * s],
    [z * x * C - y * s, z * y * C + x * s, c + z * z * C],
  ];
}

// ---------- pinhole model ----------

interface Pinhole { f: number; R: M3; t: Vec3 }

function projectPinhole(cam: Pinhole, cx: number, cy: number, p: Vec3): Px {
  const [x, y, z] = mulMV(cam.R, p);
  const X = x + cam.t[0];
  const Y = y + cam.t[1];
  const Z = z + cam.t[2];
  return [cx + (cam.f * X) / Z, cy + (cam.f * Y) / Z];
}

function perspCamera(cam: Pinhole, image: ImageRef): ImageCamera {
  const cx = image.width / 2;
  const cy = image.height / 2;
  const Rt = transpose(cam.R);
  const centre = scale3(mulMV(Rt, cam.t), -1);
  return {
    kind: 'persp',
    image,
    project: (p) => projectPinhole(cam, cx, cy, p),
    ray(px) {
      const d = mulMV(Rt, [(px[0] - cx) / cam.f, (px[1] - cy) / cam.f, 1]);
      return { origin: centre, dir: scale3(d, 1 / norm3(d)) };
    },
    three() {
      const fov = (2 * Math.atan(image.height / 2 / cam.f) * 180) / Math.PI;
      const c = new THREE.PerspectiveCamera(fov, image.width / image.height, 0.05, 100000);
      // Camera axes in the world: THREE looks down its -Z with +Y up; ours is +z forward, +y down.
      const col = (i: number) => new THREE.Vector3(Rt[0][i], Rt[1][i], Rt[2][i]);
      c.position.set(...centre);
      c.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(col(0), col(1).negate(), col(2).negate()));
      c.updateProjectionMatrix();
      c.updateMatrixWorld(true);
      return c;
    },
  };
}

// ---------- start values ----------

/** Translate to the centroid and scale so the mean distance is sqrt(dim) (Hartley). */
function normaliser(pts: number[][]): { T: number[][]; apply: (p: number[]) => number[] } {
  const d = pts[0].length;
  const c = new Array<number>(d).fill(0);
  for (const p of pts) for (let i = 0; i < d; i++) c[i] += p[i] / pts.length;
  const mean = pts.reduce((s, p) => s + Math.hypot(...p.map((x, i) => x - c[i])), 0) / pts.length;
  const k = Math.sqrt(d) / (mean || 1);
  const T = Array.from({ length: d + 1 }, (_, i) => Array.from({ length: d + 1 }, (_, j) => (i === j ? (i === d ? 1 : k) : j === d ? -k * c[i] : 0)));
  return { T, apply: (p) => p.map((x, i) => k * (x - c[i])) };
}

/** Inverse of a 2D normaliser matrix (uniform scale + translation). */
function invNorm2(T: number[][]): M3 {
  const k = T[0][0];
  return [[1 / k, 0, -T[0][2] / k], [0, 1 / k, -T[1][2] / k], [0, 0, 1]];
}

/** Hartley-normalised DLT, then RQ; square pixels and the centre principal point are forced. */
function dltStart(pairs: PointPair[]): Pinhole | null {
  const n3 = normaliser(pairs.map((q) => [...q.p]));
  const n2 = normaliser(pairs.map((q) => [...q.px]));
  const rows: number[][] = [];
  for (const q of pairs) {
    const X = [...n3.apply([...q.p]), 1];
    const [u, v] = n2.apply([...q.px]);
    rows.push([...X, 0, 0, 0, 0, ...X.map((x) => -u * x)]);
    rows.push([0, 0, 0, 0, ...X, ...X.map((x) => -v * x)]);
  }
  const h = nullVector(rows);
  const Pn = [h.slice(0, 4), h.slice(4, 8), h.slice(8, 12)];
  // P = T2⁻¹ · Pn · T3
  let P = mulMM(mulMM(invNorm2(n2.T), Pn), n3.T);
  let M: M3 = P.map((r) => r.slice(0, 3));
  if (det3(M) < 0) {
    P = P.map((r) => r.map((x) => -x));
    M = P.map((r) => r.slice(0, 3));
  }
  const rq = rq3(M);
  if (!rq) return null;
  const { K, R } = rq;
  const s = K[2][2];
  const Kn = K.map((r) => r.map((x) => x / s));
  const f = (Kn[0][0] + Kn[1][1]) / 2;
  // t = K⁻¹ p4 with the DLT's own K (before forcing), so the start pose stays consistent.
  const p4 = P.map((r) => r[3] / s);
  const tz = p4[2];
  const ty = (p4[1] - Kn[1][2] * tz) / Kn[1][1];
  const tx = (p4[0] - Kn[0][1] * ty - Kn[0][2] * tz) / Kn[0][0];
  return { f, R, t: [tx, ty, tz] };
}

/** RQ decomposition M = K R (K upper triangular with positive diagonal, R a rotation) by Givens rotations. */
function rq3(M: M3): { K: M3; R: M3 } | null {
  let A = M.map((r) => r.slice());
  const givens = (a: number, b: number) => {
    const r = Math.hypot(a, b);
    return r < 1e-300 ? null : { c: a / r, s: b / r };
  };
  // Zero A[2][1] with a rotation about x.
  const gx = givens(A[2][2], A[2][1]) ?? { c: 1, s: 0 };
  const Qx: M3 = [[1, 0, 0], [0, gx.c, gx.s], [0, -gx.s, gx.c]];
  A = mulMM(A, Qx);
  // Zero A[2][0] with a rotation about y.
  const gy = givens(A[2][2], A[2][0]) ?? { c: 1, s: 0 };
  const Qy: M3 = [[gy.c, 0, gy.s], [0, 1, 0], [-gy.s, 0, gy.c]];
  A = mulMM(A, Qy);
  // Zero A[1][0] with a rotation about z.
  const gz = givens(A[1][1], A[1][0]) ?? { c: 1, s: 0 };
  const Qz: M3 = [[gz.c, gz.s, 0], [-gz.s, gz.c, 0], [0, 0, 1]];
  A = mulMM(A, Qz);
  // M = A · (Qx Qy Qz)ᵀ
  let R = transpose(mulMM(mulMM(Qx, Qy), Qz));
  const D = [0, 1, 2].map((i) => (A[i][i] < 0 ? -1 : 1));
  const K = A.map((r) => r.map((x, j) => x * D[j]));
  R = R.map((r, i) => r.map((x) => x * D[i]));
  if (!K.flat().every(Number.isFinite) || det3(R) < 0) return null;
  return { K, R };
}

/** Coplanar start: homography to the plane, decomposed Zhang-style with the known principal point. */
function homographyStart(pairs: PointPair[], cx: number, cy: number, centroid: Vec3, axes: Vec3[]): Pinhole | null {
  const [e1, e2] = axes;
  const e3 = cross3(e1, e2);
  const plane = pairs.map((q) => {
    const d: Vec3 = [q.p[0] - centroid[0], q.p[1] - centroid[1], q.p[2] - centroid[2]];
    return [dot3(d, e1), dot3(d, e2)];
  });
  const n2p = normaliser(plane);
  const n2i = normaliser(pairs.map((q) => [q.px[0] - cx, q.px[1] - cy]));
  const rows: number[][] = [];
  pairs.forEach((q, i) => {
    const [a, b] = n2p.apply(plane[i]);
    const [u, v] = n2i.apply([q.px[0] - cx, q.px[1] - cy]);
    rows.push([a, b, 1, 0, 0, 0, -u * a, -u * b, -u]);
    rows.push([0, 0, 0, a, b, 1, -v * a, -v * b, -v]);
  });
  const h = nullVector(rows);
  // H maps plane (a, b, 1) to centred pixels.
  const H = mulMM(mulMM(invNorm2(n2i.T), [h.slice(0, 3), h.slice(3, 6), h.slice(6, 9)]), n2p.T);
  const h1: Vec3 = [H[0][0], H[1][0], H[2][0]];
  const h2: Vec3 = [H[0][1], H[1][1], H[2][1]];
  const h3: Vec3 = [H[0][2], H[1][2], H[2][2]];
  // r1·r2 = 0 and |r1| = |r2| as a·w + b = 0 with w = 1/f².
  const eqs = [
    [h1[0] * h2[0] + h1[1] * h2[1], h1[2] * h2[2]],
    [h1[0] ** 2 + h1[1] ** 2 - h2[0] ** 2 - h2[1] ** 2, h1[2] ** 2 - h2[2] ** 2],
  ];
  // H's last row is proportional to depth over the plane (origin at the centroid). Too little
  // depth change means a face-on view, which does not fix f: refuse rather than guess.
  const spread = Math.max(...plane.map(([a, b]) => Math.abs(h1[2] * a + h2[2] * b))) / Math.abs(h3[2]);
  if (!(spread >= MIN_PLANE_DEPTH_SPREAD)) return null;
  const w = -(eqs[0][0] * eqs[0][1] + eqs[1][0] * eqs[1][1]) / (eqs[0][0] ** 2 + eqs[1][0] ** 2);
  if (!(w > 0) || !Number.isFinite(w)) return null;
  const f = 1 / Math.sqrt(w);
  const kinv = (v: Vec3): Vec3 => [v[0] / f, v[1] / f, v[2]];
  const a1 = kinv(h1);
  const a2 = kinv(h2);
  let lambda = (norm3(a1) + norm3(a2)) / 2;
  const a3 = kinv(h3);
  // The centroid (plane origin) must lie in front of the camera.
  if (a3[2] / lambda < 0) lambda = -lambda;
  const r1 = scale3(a1, 1 / lambda);
  const r2 = scale3(a2, 1 / lambda);
  const tp = scale3(a3, 1 / lambda);
  const Rp = nearestRotation(transpose([r1, r2, cross3(r1, r2)]));
  // Camera point = Rp · Eᵀ (p - centroid) + tp
  const R = mulMM(Rp, [e1, e2, e3]);
  const Rc = mulMV(R, centroid);
  return { f, R, t: [tp[0] - Rc[0], tp[1] - Rc[1], tp[2] - Rc[2]] };
}

// ---------- refinement ----------

function residuals(cam: Pinhole, pairs: PointPair[], cx: number, cy: number): number[] {
  const out: number[] = [];
  for (const q of pairs) {
    const [u, v] = projectPinhole(cam, cx, cy, q.p);
    out.push(u - q.px[0], v - q.px[1]);
  }
  return out;
}
const sumSq = (r: number[]) => r.reduce((s, x) => s + x * x, 0);
/** Points at or behind the camera plane. */
const behind = (cam: Pinhole, pairs: PointPair[]) => pairs.filter((q) => dot3(cam.R[2] as Vec3, q.p) + cam.t[2] <= 0).length;

/** Levenberg–Marquardt on (f, rotation vector, t); the rotation vector is relative to the current R. */
function refine(start: Pinhole, pairs: PointPair[], cx: number, cy: number): Pinhole {
  let cam = start;
  const at = (c: Pinhole, d: number[]): Pinhole => ({
    f: c.f + d[0],
    R: mulMM(rodrigues([d[1], d[2], d[3]]), c.R),
    t: [c.t[0] + d[4], c.t[1] + d[5], c.t[2] + d[6]],
  });
  let r = residuals(cam, pairs, cx, cy);
  let cost = sumSq(r);
  let nBehind = behind(cam, pairs);
  let lambda = 1e-3;
  for (let it = 0; it < MAX_LM_ITERS; it++) {
    const tScale = Math.max(1, norm3(cam.t));
    const steps = [1e-6 * Math.max(1, Math.abs(cam.f)), 1e-7, 1e-7, 1e-7, 1e-7 * tScale, 1e-7 * tScale, 1e-7 * tScale];
    const J: number[][] = steps.map((h, k) => {
      const d = new Array<number>(7).fill(0);
      d[k] = h;
      const rp = residuals(at(cam, d), pairs, cx, cy);
      d[k] = -h;
      const rm = residuals(at(cam, d), pairs, cx, cy);
      return rp.map((x, i) => (x - rm[i]) / (2 * h));
    });
    const JtJ = J.map((a) => J.map((b) => a.reduce((s, x, i) => s + x * b[i], 0)));
    const g = J.map((a) => a.reduce((s, x, i) => s + x * r[i], 0));
    let improved = false;
    while (lambda < 1e16) {
      const A = JtJ.map((row, i) => row.map((x, j) => (i === j ? x + lambda * Math.max(x, 1e-12) : x)));
      const delta = solveLinear(A, g.map((x) => -x));
      if (!delta || !delta.every(Number.isFinite)) {
        lambda *= 10;
        continue;
      }
      const next = at(cam, delta);
      const rn = residuals(next, pairs, cx, cy);
      const cn = sumSq(rn);
      // A step may not flip f or move points behind the camera: bad input must end as a
      // high error, not as a camera that only fits through the singularity.
      const nb = behind(next, pairs);
      if (next.f > 0 && nb <= nBehind && Number.isFinite(cn) && cn < cost) {
        nBehind = nb;
        const gain = cost - cn;
        cam = next;
        r = rn;
        cost = cn;
        lambda = Math.max(lambda / 10, 1e-12);
        improved = gain > 1e-14 * Math.max(cost, 1e-12) && cost > 1e-20;
        break;
      }
      lambda *= 10;
    }
    if (!improved) break;
  }
  return cam;
}

// ---------- solver ----------

/** Calibrate a pinhole camera (square pixels, principal point at the image centre) from 3D–2D pairs. */
export function solvePinhole(pairs: PointPair[], image: ImageRef): SolveResult {
  const res = solveOnce(pairs, image);
  if (res.ok || res.error !== 'high-error' || pairs.length <= MIN_CALIB_POINTS) return res;
  // Leave each point out once; a single mislabelled point is the one whose removal fits.
  let best: { pointId: string; rms: number } | undefined;
  pairs.forEach((q, i) => {
    const r = solveOnce([...pairs.slice(0, i), ...pairs.slice(i + 1)], image);
    if (r.ok && (!best || r.rms < best.rms)) best = { pointId: q.pointId, rms: r.rms };
  });
  return best ? { ...res, suspect: best.pointId } : res;
}

function solveOnce(pairs: PointPair[], image: ImageRef): SolveResult {
  if (pairs.length < MIN_CALIB_POINTS) return { ok: false, error: 'too-few-points' };
  const cx = image.width / 2;
  const cy = image.height / 2;
  const n = pairs.length;
  const centroid: Vec3 = [0, 1, 2].map((i) => pairs.reduce((s, q) => s + q.p[i], 0) / n) as Vec3;
  const cov: M3 = [0, 1, 2].map((i) => [0, 1, 2].map((j) => pairs.reduce((s, q) => s + (q.p[i] - centroid[i]) * (q.p[j] - centroid[j]), 0)));
  const { values, vectors } = symEig(cov);
  const sv = values.map((x) => Math.sqrt(Math.max(x, 0))); // ascending
  if (!(sv[2] > 0) || sv[1] < 1e-6 * sv[2]) return { ok: false, error: 'degenerate' };

  const start =
    sv[0] > 0.01 * sv[2]
      ? dltStart(pairs)
      : homographyStart(pairs, cx, cy, centroid, [vectors[2] as Vec3, vectors[1] as Vec3]);
  if (!start || !(start.f > 0)) return { ok: false, error: 'degenerate' };
  const cam = refine(start, pairs, cx, cy);
  if (![cam.f, ...cam.R.flat(), ...cam.t].every(Number.isFinite) || !(cam.f > 0)) return { ok: false, error: 'degenerate' };

  const res = residuals(cam, pairs, cx, cy);
  const perPoint = pairs.map((q, i) => ({ pointId: q.pointId, errPx: Math.hypot(res[2 * i], res[2 * i + 1]) }));
  const rms = Math.sqrt(perPoint.reduce((s, e) => s + e.errPx * e.errPx, 0) / n);
  if (!Number.isFinite(rms)) return { ok: false, error: 'degenerate' };
  if (rms > MAX_CALIB_RMS_PX) return { ok: false, error: 'high-error', rms, perPoint };
  // A good fit with an implausible lens has slid along an f/distance ambiguity: not a usable camera.
  const longSide = Math.max(image.width, image.height);
  if (cam.f < MIN_F_FACTOR * longSide || cam.f > MAX_F_FACTOR * longSide) return { ok: false, error: 'degenerate' };
  return { ok: true, camera: perspCamera(cam, image), rms, perPoint };
}

// ---------- orthographic wrappers (plan 2 calibration) ----------

function orthoCamera(image: ImageRef, project: (p: Vec3) => Px, onPlane: (px: Px) => Vec3, look: Vec3, three: () => THREE.Camera): ImageCamera {
  return {
    kind: 'ortho',
    image,
    project,
    ray(px) {
      const q = onPlane(px);
      return { origin: [q[0] - look[0] * ORTHO_RAY_BACK, q[1] - look[1] * ORTHO_RAY_BACK, q[2] - look[2] * ORTHO_RAY_BACK], dir: look };
    },
    three,
  };
}

/** Plan 2 side calibration as an ImageCamera: looks along -Z for shownSide 'R', +Z for 'L'. */
export function sideCamera(calib: SideCalib, length: number, image: ImageRef, shownSide: 'L' | 'R'): ImageCamera {
  const f = sideFrame(calib, length);
  return orthoCamera(
    image,
    (p) => f.toPx(p[0], p[1]),
    (px) => {
      const { x, y } = f.toVehicle(px);
      return [x, y, 0];
    },
    [0, 0, shownSide === 'R' ? -1 : 1],
    () => sideOverlayCamera(calib, length, image, shownSide),
  );
}

/** Plan 2 front/rear calibration as an ImageCamera: looks along -X for 'front', +X for 'rear'. */
export function endCamera(calib: FrontCalib, width: number, image: ImageRef, view: 'front' | 'rear'): ImageCamera {
  const f = endFrame(calib, width, view);
  return orthoCamera(
    image,
    (p) => f.toPx(p[2], p[1]),
    (px) => {
      const { z, y } = f.toVehicle(px);
      return [0, y, z];
    },
    [view === 'front' ? -1 : 1, 0, 0],
    () => endOverlayCamera(calib, width, image, view),
  );
}
