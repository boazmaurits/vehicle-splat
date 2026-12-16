import { gvb15g, sectionOffsets, type LightDef, type PlaneDef, type SignDef } from '@vs/vehicle-type';
import { endFrame, sideFrame } from '../../src/calibrate';
import { newDraft, type FrontCalib, type Rect, type SideCalib, type TypeDraft } from '../../src/draft';

/**
 * Synthetic clicks generated from the gvb15g preset itself (toPx of its own numbers), so that
 * deriving a type from them reproduces the preset up to float noise.
 */
const SIDE_CALIB: SideCalib = { front: [52, 966], rear: [2530, 966], rail: [[400, 966], [2100, 966]] };
export const FRONT_CALIB: FrontCalib = { left: [200, 1000], right: [1400, 1000], rail: [[200, 1000], [1400, 1000]] };

const T = gvb15g;
const L = T.specs.length;
const W = T.specs.width;
const FLOOR = T.specs.floorHeight;
const H = T.specs.height;

const sf = () => sideFrame(SIDE_CALIB, L);
export const frontFrame = () => endFrame(FRONT_CALIB, W, 'front');

/** Side guides measured off gvb15g: joints, R-side doors, bogies, pantograph, floor/roof/door top. */
export function gvb15gExactSideDraft(): TypeDraft {
  const d = newDraft('gvb-15g', 'GVB 15G');
  const f = sf();
  const u = (x: number) => f.toPx(x, 0)[0];
  const v = (y: number) => f.toPx(0, y)[1];
  const off = sectionOffsets(T);
  const joints: [number, number][] = [];
  for (let i = 0; i < T.sections.length - 1; i++) {
    const rearEdge = off[i] - T.sections[i].length / 2;
    joints.push([u(rearEdge), u(rearEdge - T.jointGap)]);
  }
  const doors = T.sections.flatMap((s, i) =>
    s.doors.filter((x) => x.side === 'R').map((x) => ({ u0: u(off[i] + x.x + x.width / 2), u1: u(off[i] + x.x - x.width / 2) })),
  );
  const bogies = T.sections.flatMap((s, i) => s.runningGear.map((g) => u(off[i] + g.x)));
  const pi = T.sections.findIndex((s) => s.pantograph);
  const doorH = T.sections[0].doors[0].height;
  d.sideCalib = SIDE_CALIB;
  d.side = {
    ...d.side,
    shownSide: 'R',
    mirrorSides: true,
    joints,
    doors,
    bogies,
    pantograph: u(off[pi] + T.sections[pi].pantograph!.x),
    floorV: v(FLOOR),
    roofV: v(H),
    doorTopV: v(FLOOR + doorH),
  };
  return d;
}

const light = (name: LightDef['name']) => T.sections.flatMap((s) => s.lights).find((l) => l.name === name)!;
const endRect = (z: number, y: number, size: [number, number]): Rect => {
  const f = frontFrame();
  return [f.toPx(z - size[0] / 2, y - size[1] / 2), f.toPx(z + size[0] / 2, y + size[1] / 2)];
};

/** Adds front-image clicks (outline, rectangles), nose clicks and a side sign, all from gvb15g. */
export function withGvb15gEndClicks(d: TypeDraft, outline: [number, number][] = T.crossSection): TypeDraft {
  const f = frontFrame();
  const head = light('headlights');
  const ind = light('indicatorR');
  const sign = T.sections[0].signs.find((s) => s.side === 'front') as SignDef;
  const fleet = T.sections[0].fleetNumbers[0] as PlaneDef;
  d.frontCalib = FRONT_CALIB;
  d.front = {
    outline: outline.map(([z, y]) => f.toPx(z, y)),
    headlight: endRect(head.position[2], head.position[1], head.size),
    indicator: endRect(ind.position[2], ind.position[1], ind.size),
    sign: { rect: endRect(sign.position[2], sign.position[1], sign.size), cols: sign.cols, rows: sign.rows },
    fleet: endRect(fleet.position[2], fleet.position[1], fleet.size),
  };
  // Nose: roofline clicks on the side image; heightScale is (y - floor) / (H - floor).
  const s = sf();
  const nose = T.sections[0].nose!;
  d.side.noseFront = nose.stations.map((st) => s.toPx(L / 2 - nose.length * (1 - st.t), FLOOR + st.heightScale * (H - FLOOR)));
  // Side sign on the shown side (R), in the centre section.
  const off = sectionOffsets(T);
  const ss = T.sections[2].signs.find((x) => x.side === 'R')!;
  const cx = off[2] + ss.position[0];
  d.side.sideSign = {
    rect: [s.toPx(cx - ss.size[0] / 2, ss.position[1] - ss.size[1] / 2), s.toPx(cx + ss.size[0] / 2, ss.position[1] + ss.size[1] / 2)],
    cols: ss.cols,
    rows: ss.rows,
  };
  return d;
}
