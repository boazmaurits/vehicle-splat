import { newDraft, type TypeDraft } from '../../src/draft';

/** Side-image numbers for the GVB 15G, from spec section 10 (natural image pixels). */
export function gvb15gSideFixture(): TypeDraft {
  const d = newDraft('gvb-15g', 'GVB 15G');
  d.sideCalib = { front: [52, 966], rear: [2530, 966], rail: [[400, 966], [2100, 966]] };
  d.side = {
    ...d.side,
    shownSide: 'R',
    mirrorSides: true,
    joints: [[635, 688], [1086, 1138], [1438, 1492], [1888, 1940]],
    doors: [
      { u0: 265, u1: 340 },
      { u0: 925, u1: 1047 },
      { u0: 1528, u1: 1650 },
      { u0: 2237, u1: 2310 },
    ],
    bogies: [475, 1282, 2085],
    pantograph: 1288,
    floorV: 940,
    roofV: 668,
    doorTopV: 737,
  };
  return d;
}
