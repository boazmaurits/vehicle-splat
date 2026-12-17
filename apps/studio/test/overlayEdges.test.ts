import { describe, expect, it } from 'vitest';
import { gvb15g } from '@vs/vehicle-type';
import { draftToType, newDraft, endOverlayCamera, projectToPx, sideCamera, sideOverlayCamera, solvePinhole, type ImageRef, type SideCalib } from '@vs/type-editor-core';
import { CALIB_POINTS, POSES } from '../../../packages/type-editor-core/test/helpers/cameras';
import { projectSegments, rigEdges, viewSegments } from '../src/editor/overlayEdges';

const IMG: ImageRef = { key: 's', width: 2576, height: 1449, name: 'side.png' };
const SIDE: SideCalib = { front: [52, 966], rear: [2530, 966], rail: [[400, 966], [2100, 966]] };
const H = gvb15g.specs.height;
const W = gvb15g.specs.width;

/** Segments (xyz pairs) that cross x = x0 at height y within tol. */
function crossingAt(segs: Float32Array, x0: number, y: number, tol: number): number {
  let n = 0;
  for (let k = 0; k < segs.length; k += 6) {
    const [ax, ay, , bx, by] = segs.subarray(k, k + 6);
    if ((ax - x0) * (bx - x0) <= 0 && Math.abs(ay - y) <= tol && Math.abs(by - y) <= tol) n++;
  }
  return n;
}

describe('overlay edges', () => {
  const edges = rigEdges(gvb15g);
  const cam = sideOverlayCamera(SIDE, gvb15g.specs.length, IMG, 'R');

  it('the smooth roof is outlined in the side view only through its silhouette', () => {
    // The preset's cross-section is smooth: no crease runs along the roof top.
    expect(crossingAt(edges.fixed, 0.9, H, 0.02)).toBe(0);
    expect(crossingAt(viewSegments(edges, cam), 0.9, H, 0.02)).toBeGreaterThan(0);
  });

  it('the front view outlines the full width as a silhouette', () => {
    const fcam = endOverlayCamera({ left: [958, 1197], right: [1762, 1197], rail: [[958, 1514], [1762, 1514]] }, W, IMG, 'front');
    const segs = viewSegments(edges, fcam);
    let wide = 0;
    for (let k = 0; k < segs.length; k += 3) if (Math.abs(Math.abs(segs[k + 2]) - W / 2) < 0.01) wide++;
    expect(wide).toBeGreaterThan(0);
  });

  it('a flat roof (the default box cross-section) is still outlined in the side view', () => {
    // A new type without an outline uses DEFAULT_CROSS_SECTION, whose roof top is flat: its faces
    // are edge-on in the side view (n·d = 0), so the roof line comes from the flat/arc boundary.
    const t = draftToType({ ...newDraft('box', 'Box'), sideCalib: SIDE }).type;
    const e = rigEdges(t);
    const c = sideOverlayCamera(SIDE, t.specs.length, IMG, 'R');
    expect(crossingAt(viewSegments(e, c), 0.9, t.specs.height, 0.02)).toBeGreaterThan(0);
  });

  it('projects with the camera into natural pixels', () => {
    const segs = new Float32Array([gvb15g.specs.length / 2, 0, 0, 0, H, 0]);
    const px = projectSegments(segs, sideCamera(SIDE, gvb15g.specs.length, IMG, 'R'));
    expect(px).toHaveLength(2);
    expect(px[0][0]).toBeCloseTo(projectToPx(cam, IMG, [15, 0, 0])[0], 3);
    expect(px[1][1]).toBeCloseTo(projectToPx(cam, IMG, [0, H, 0])[1], 3);
  });

  it('a perspective camera lands silhouette corners on the photo', () => {
    const cam = POSES.threeQuarterFront();
    const solved = solvePinhole(CALIB_POINTS.map((c) => ({ pointId: c.id, p: c.p, px: cam.project(c.p) })), cam.image);
    if (!solved.ok) throw new Error(solved.error);
    const corners: [number, number, number][] = [[15, 0.3, 1.2], [15, 3.5, -1.0], [-15, 0.3, 1.2], [5, 2.2, 1.2]];
    const segs = new Float32Array(corners.flat());
    const px = projectSegments(segs, solved.camera);
    corners.forEach((c, k) => {
      const want = cam.project(c);
      expect(Math.hypot(px[k][0] - want[0], px[k][1] - want[1])).toBeLessThan(1);
    });
  });
});
