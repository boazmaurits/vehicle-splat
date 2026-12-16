import { describe, expect, it } from 'vitest';
import type { FrontCalib, ImageRef, Px, SideCalib } from '../src/draft';
import { endFrame, sideFrame } from '../src/calibrate';
import { endOverlayCamera, projectToPx, sideOverlayCamera } from '../src/overlay';

const IMG: ImageRef = { key: 's', width: 2576, height: 1449, name: 'side.png' };
const FIMG: ImageRef = { key: 'f', width: 2720, height: 1530, name: 'front.png' };
const L = 30;
const W = 2.4;
const TOL = 0.5;

function expectPx(got: Px, want: Px) {
  expect(Math.abs(got[0] - want[0]), `u ${got[0]} vs ${want[0]}`).toBeLessThanOrEqual(TOL);
  expect(Math.abs(got[1] - want[1]), `v ${got[1]} vs ${want[1]}`).toBeLessThanOrEqual(TOL);
}

// The 15G fixture: front on the left, level image.
const FRONT_LEFT: SideCalib = { front: [52, 966], rear: [2530, 966], rail: [[400, 966], [2100, 966]] };
const FRONT_RIGHT: SideCalib = { front: [2530, 966], rear: [52, 966], rail: [[400, 966], [2100, 966]] };
// Tilted rail through (400, 966) and (2100, 1028); the end clicks lie on that rail line.
const slope = 62 / 1700;
const onRail = (u: number): Px => [u, 966 + (u - 400) * slope];
const TILTED: SideCalib = { front: onRail(52), rear: onRail(2530), rail: [[400, 966], [2100, 1028]] };

describe('sideOverlayCamera', () => {
  const s = L / 2478;
  for (const shown of ['L', 'R'] as const) {
    it(`front on the left (shownSide ${shown}): ends, rail at the ends and roof at x=0 land on the image pixels`, () => {
      const cam = sideOverlayCamera(FRONT_LEFT, L, IMG, shown);
      expectPx(projectToPx(cam, IMG, [L / 2, 0, 0]), [52, 966]);
      expectPx(projectToPx(cam, IMG, [-L / 2, 0, 0]), [2530, 966]);
      // The roof at x = 0: the middle of the ends, 3.6 m above the rail.
      expectPx(projectToPx(cam, IMG, [0, 3.6, 0]), [1291, 966 - 3.6 / s]);
      // Depth (z) does not move the projection.
      expectPx(projectToPx(cam, IMG, [0, 3.6, 1.2]), [1291, 966 - 3.6 / s]);
      expectPx(projectToPx(cam, IMG, [0, 3.6, -1.2]), [1291, 966 - 3.6 / s]);
    });
    it(`front on the right (shownSide ${shown}): +X appears on the image's right`, () => {
      const cam = sideOverlayCamera(FRONT_RIGHT, L, IMG, shown);
      expectPx(projectToPx(cam, IMG, [L / 2, 0, 0]), [2530, 966]);
      expectPx(projectToPx(cam, IMG, [-L / 2, 0, 0]), [52, 966]);
      expectPx(projectToPx(cam, IMG, [10, 2, 0]), [1291 + 10 / s, 966 - 2 / s]);
    });
  }

  it('tilted rail: the ends land on the (on-rail) end clicks, and off-axis points follow the frame', () => {
    const cam = sideOverlayCamera(TILTED, L, IMG, 'R');
    expectPx(projectToPx(cam, IMG, [L / 2, 0, 0]), TILTED.front);
    expectPx(projectToPx(cam, IMG, [-L / 2, 0, 0]), TILTED.rear);
    const f = sideFrame(TILTED, L);
    for (const [x, y] of [[0, 3.6], [12, 3.2], [-9, 0.31], [L / 2, 3.6], [-L / 2, 3.6]] as const) {
      expectPx(projectToPx(cam, IMG, [x, y, 0.7]), f.toPx(x, y));
    }
  });

  it('a tilted image with the front on the right', () => {
    const c: SideCalib = { front: onRail(2530), rear: onRail(52), rail: [[2100, 1028], [400, 966]] };
    const cam = sideOverlayCamera(c, L, IMG, 'L');
    expectPx(projectToPx(cam, IMG, [L / 2, 0, 0]), c.front);
    expectPx(projectToPx(cam, IMG, [-L / 2, 0, 0]), c.rear);
    const f = sideFrame(c, L);
    for (const [x, y] of [[0, 3.6], [11, 2.5], [-13, 1]] as const) expectPx(projectToPx(cam, IMG, [x, y, 0]), f.toPx(x, y));
  });
});

const FRONT: FrontCalib = { left: [958, 1197], right: [1762, 1197], rail: [[958, 1514], [1762, 1514]] };
const fslope = 30 / 1200;
const fRail = (u: number): Px => [u, 1514 + (u - 900) * fslope];
const FRONT_TILTED: FrontCalib = { left: fRail(958), right: fRail(1762), rail: [[900, 1514], [2100, 1544]] };

describe('endOverlayCamera', () => {
  const s = W / (1762 - 958);
  it('front view: vehicle right (+Z) on the image left, the roof centre above the middle', () => {
    const cam = endOverlayCamera(FRONT, W, FIMG, 'front');
    const yWide = (1514 - 1197) * s;
    expectPx(projectToPx(cam, FIMG, [L / 2, yWide, W / 2]), FRONT.left);
    expectPx(projectToPx(cam, FIMG, [L / 2, yWide, -W / 2]), FRONT.right);
    expectPx(projectToPx(cam, FIMG, [0, 0, W / 2]), [958, 1514]);
    expectPx(projectToPx(cam, FIMG, [-L / 2, 3.6, 0]), [1360, 1514 - 3.6 / s]);
  });
  it('rear view: vehicle right (+Z) on the image right', () => {
    const cam = endOverlayCamera(FRONT, W, FIMG, 'rear');
    const yWide = (1514 - 1197) * s;
    expectPx(projectToPx(cam, FIMG, [-L / 2, yWide, W / 2]), FRONT.right);
    expectPx(projectToPx(cam, FIMG, [-L / 2, yWide, -W / 2]), FRONT.left);
    expectPx(projectToPx(cam, FIMG, [0, 3.6, 0]), [1360, 1514 - 3.6 / s]);
  });
  for (const view of ['front', 'rear'] as const) {
    it(`tilted ${view} view: the rail at the extremes lands on the clicks, off-axis points follow the frame`, () => {
      const cam = endOverlayCamera(FRONT_TILTED, W, FIMG, view);
      const k = view === 'front' ? 1 : -1;
      expectPx(projectToPx(cam, FIMG, [0, 0, k * (W / 2)]), FRONT_TILTED.left);
      expectPx(projectToPx(cam, FIMG, [0, 0, -k * (W / 2)]), FRONT_TILTED.right);
      const f = endFrame(FRONT_TILTED, W, view);
      for (const [z, y] of [[0, 3.6], [1, 3.2], [-0.8, 0.5]] as const) expectPx(projectToPx(cam, FIMG, [3, y, z]), f.toPx(z, y));
    });
  }
});
