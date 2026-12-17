import type { Vec3 } from '@vs/vehicle-type';
import type { SolveResult } from '@vs/type-editor-core';

/** Relative spread below which the placed points count as one line (as in `solvePinhole`). */
const LINE_TOL = 1e-6;

/** Do the points lie on one line? Distance from the line through the two farthest points, relative to their distance. */
export function collinear(ps: Vec3[]): boolean {
  let a = ps[0];
  let b = ps[0];
  let far = 0;
  for (const p of ps) for (const q of ps) {
    const dd = Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
    if (dd > far) [a, b, far] = [p, q, dd];
  }
  if (!(far > 0)) return true;
  const u: Vec3 = [(b[0] - a[0]) / far, (b[1] - a[1]) / far, (b[2] - a[2]) / far];
  return ps.every((p) => {
    const d: Vec3 = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
    const t = d[0] * u[0] + d[1] * u[1] + d[2] * u[2];
    return Math.hypot(d[0] - t * u[0], d[1] - t * u[1], d[2] - t * u[2]) <= LINE_TOL * far;
  });
}

/**
 * A calibration result in plain words, or null for a good camera. `placed` are the pairs the
 * solve used (their known 3D points); `labels` names skeleton points by id.
 */
export function calibMessage(res: SolveResult, placed: { pointId: string; p: Vec3 }[], labels: Map<string, string>): string | null {
  if (res.ok) return null;
  switch (res.error) {
    case 'too-few-points':
      return 'Place at least 6 points';
    case 'degenerate':
      return collinear(placed.map((q) => q.p))
        ? 'Points lie on one line'
        : "These points can't fix the camera — add points off the side plane (roof edge, far rail, other side)";
    case 'high-error': {
      const err = res.suspect !== undefined ? res.perPoint?.find((e) => e.pointId === res.suspect)?.errPx : undefined;
      if (res.suspect !== undefined && err !== undefined) {
        return `Point ${labels.get(res.suspect) ?? res.suspect} does not fit (${Math.round(err)} px)`;
      }
      return `Calibration error ${(res.rms ?? NaN).toFixed(1)} px — check your points`;
    }
  }
}
