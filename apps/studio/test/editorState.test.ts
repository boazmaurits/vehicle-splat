import { describe, expect, it } from 'vitest';
import { presets } from '@vs/vehicle-type';
import { deriveLayout, draftFromType, draftToType, endFrame, newDetailDraft, newDraft, rearGuidesFromType, sideFrame, type FrontCalib, type SideCalib, type TypeDraft } from '@vs/type-editor-core';
import { checkFrontCalib, checkSideCalib, drawDefault, editorReducer, layoutAddDefault, endRotatedToRaw, needsRecalibChoice, replaceGuidesFromBase, sideRotatedToRaw, wayBDraft } from '../src/editor/editorState';

const SIDE: SideCalib = { front: [52, 966], rear: [2530, 966], rail: [[400, 966], [2100, 966]] };
const SIDE_TILTED: SideCalib = { front: [52, 940], rear: [2530, 1030], rail: [[400, 966], [2100, 1028]] };

function calibrated(): TypeDraft {
  return editorReducer(newDraft('t', 'T'), { type: 'setCalib', view: 'side', calib: SIDE });
}

describe('editorReducer', () => {
  it('addDoor then toggleLeaves overrides leaves', () => {
    // 75 px at 30/2478 m/px = 0.91 m: a single door by width.
    let d = editorReducer(calibrated(), { type: 'addDoor', u0: 265, u1: 340 });
    expect(d.side.doors).toEqual([{ u0: 265, u1: 340 }]);
    expect(deriveLayout(d).layout.sections[0].doors[0].leaves).toBe(1);
    d = editorReducer(d, { type: 'toggleLeaves', index: 0 });
    expect(d.side.doors[0].leavesOverride).toBe(2);
    expect(deriveLayout(d).layout.sections[0].doors[0].leaves).toBe(2);
    // Toggling again returns to the width rule.
    d = editorReducer(d, { type: 'toggleLeaves', index: 0 });
    expect(d.side.doors[0].leavesOverride).toBeUndefined();
    expect(deriveLayout(d).layout.sections[0].doors[0].leaves).toBe(1);
  });

  it('toggleLeaves on a wide door overrides to single', () => {
    let d = editorReducer(calibrated(), { type: 'addDoor', u0: 925, u1: 1047 });
    d = editorReducer(d, { type: 'toggleLeaves', index: 0 });
    expect(d.side.doors[0].leavesOverride).toBe(1);
  });

  it('setOutline marks touched.outline', () => {
    const d0 = newDraft('t', 'T');
    const pts: [number, number][] = [[10, 20], [30, 40]];
    const d = editorReducer(d0, { type: 'setOutline', view: 'front', points: pts });
    expect(d.front.outline).toEqual(pts);
    expect(d.touched.outline).toBe(true);
    expect(d0.touched.outline).toBe(false);
  });

  it('setNose marks touched.nose and setRect records the plane group', () => {
    let d = editorReducer(newDraft('t', 'T'), { type: 'setNose', end: 'front', points: [[1, 2], [3, 4]] });
    expect(d.touched.nose).toBe(true);
    expect(d.side.noseFront).toEqual([[1, 2], [3, 4]]);
    d = editorReducer(d, { type: 'setRect', key: 'headlight', rect: [[0, 0], [5, 5]] });
    d = editorReducer(d, { type: 'setRect', key: 'rear:sign', rect: [[0, 0], [9, 3]] });
    d = editorReducer(d, { type: 'setRect', key: 'sideSign', rect: [[1, 1], [8, 2]] });
    d = editorReducer(d, { type: 'setRect', key: 'headlight', rect: [[1, 1], [6, 6]] });
    expect(d.front.headlight).toEqual([[1, 1], [6, 6]]);
    expect(d.rear.sign).toEqual({ rect: [[0, 0], [9, 3]], cols: 112, rows: 16 });
    expect(d.side.sideSign).toEqual({ rect: [[1, 1], [8, 2]], cols: 84, rows: 16 });
    expect(d.touched.planes).toEqual(['headlight', 'rear:sign', 'sideSign']);
  });

  it('moveJoint keeps the pair order-independent', () => {
    let d = editorReducer(calibrated(), { type: 'addJoint', pair: [635, 688] });
    const gap = deriveLayout(d).layout.jointGap;
    // Drag the left edge past the right edge: the pair is just the two edges, in any order.
    d = editorReducer(d, { type: 'moveJoint', index: 0, edge: 0, u: 741 });
    expect(d.side.joints[0]).toEqual([741, 688]);
    expect(deriveLayout(d).layout.jointGap).toBeCloseTo(gap, 9);
    const flipped = editorReducer(calibrated(), { type: 'addJoint', pair: [688, 741] });
    expect(deriveLayout(d).layout.sections.map((s) => s.length)).toEqual(deriveLayout(flipped).layout.sections.map((s) => s.length));
  });

  it('adds, moves and removes layout guides without mutating the input', () => {
    const d0 = calibrated();
    let d = editorReducer(d0, { type: 'addBogie', u: 475 });
    d = editorReducer(d, { type: 'addBogie', u: 2085 });
    d = editorReducer(d, { type: 'moveBogie', index: 1, u: 2080 });
    d = editorReducer(d, { type: 'removeBogie', index: 0 });
    d = editorReducer(d, { type: 'setPantograph', u: 1288 });
    d = editorReducer(d, { type: 'setV', line: 'floor', v: 940 });
    d = editorReducer(d, { type: 'setV', line: 'roof', v: 668 });
    d = editorReducer(d, { type: 'setV', line: 'doorTop', v: 737 });
    d = editorReducer(d, { type: 'addDoor', u0: 1, u1: 2 });
    d = editorReducer(d, { type: 'moveDoorEdge', index: 0, edge: 'u1', u: 9 });
    d = editorReducer(d, { type: 'setShownSide', side: 'L' });
    d = editorReducer(d, { type: 'setMirror', on: false });
    expect(d.side).toMatchObject({
      bogies: [2080],
      pantograph: 1288,
      floorV: 940,
      roofV: 668,
      doorTopV: 737,
      doors: [{ u0: 1, u1: 9 }],
      shownSide: 'L',
      mirrorSides: false,
    });
    d = editorReducer(d, { type: 'removeDoor', index: 0 });
    d = editorReducer(d, { type: 'setPantograph', u: undefined });
    d = editorReducer(d, { type: 'setV', line: 'roof', v: undefined });
    expect(d.side.doors).toEqual([]);
    expect('pantograph' in d.side).toBe(false);
    expect('roofV' in d.side).toBe(false);
    expect(d0.side.bogies).toEqual([]);
    expect(d.touched).toEqual({ outline: false, nose: false, planes: [] });
  });

  it('setKnown ignores non-positive or non-finite values', () => {
    let d = editorReducer(newDraft('t', 'T'), { type: 'setKnown', known: { length: 31.5 } });
    expect(d.known.length).toBe(31.5);
    d = editorReducer(d, { type: 'setKnown', known: { width: Number.NaN, floorHeight: -1 } });
    expect(d.known).toEqual({ length: 31.5, width: 2.4, floorHeight: 0.31 });
  });

  it('load replaces the draft without touching anything', () => {
    const t = presets[0];
    const wayB = draftFromType(t, SIDE, { left: [100, 900], right: [700, 900], rail: [[100, 950], [700, 950]] }, {});
    const d = editorReducer(newDraft('x', 'X'), { type: 'load', draft: wayB });
    expect(d).toBe(wayB);
    expect(d.touched).toEqual({ outline: false, nose: false, planes: [] });
  });
});

describe('calibration guard', () => {
  it('accepts a sane side calibration and rejects degenerate ones', () => {
    expect(checkSideCalib(SIDE)).toBeUndefined();
    expect(checkSideCalib({ ...SIDE, rear: SIDE.front })).toMatch(/end/i);
    expect(checkSideCalib({ ...SIDE, rail: [[400, 966], [400, 966]] })).toMatch(/rail/i);
    expect(checkSideCalib({ ...SIDE, rear: [90, 966] })).toMatch(/50 px/);
    // Stacked vertically: far apart in raw distance, but no length along the rail.
    expect(checkSideCalib({ ...SIDE, rear: [60, 400] })).toMatch(/50 px/);
  });
  it('guards the front calibration the same way', () => {
    const f = { left: [100, 900] as [number, number], right: [700, 900] as [number, number], rail: [[100, 950], [700, 950]] as [[number, number], [number, number]] };
    expect(checkFrontCalib(f)).toBeUndefined();
    expect(checkFrontCalib({ ...f, right: f.left })).toMatch(/extreme/i);
    expect(checkFrontCalib({ ...f, rail: [[5, 5], [5, 5]] })).toMatch(/rail/i);
    expect(checkFrontCalib({ ...f, right: [130, 900] })).toMatch(/50 px/);
  });
});

describe('sideRotatedToRaw', () => {
  it('inverts sideFrame.rotate on a tilted image', () => {
    const f = sideFrame(SIDE_TILTED, 30);
    const toRaw = sideRotatedToRaw(SIDE_TILTED, 30);
    for (const p of [[52, 940], [1300, 700], [2530, 1030], [400, 966]] as [number, number][]) {
      const back = toRaw(f.rotate(p));
      expect(back[0]).toBeCloseTo(p[0], 6);
      expect(back[1]).toBeCloseTo(p[1], 6);
    }
  });
});

describe('endRotatedToRaw', () => {
  it('inverts endFrame.rotate on a tilted front image', () => {
    const c = { left: [300, 880] as [number, number], right: [1500, 910] as [number, number], rail: [[350, 1000], [1450, 1030]] as [[number, number], [number, number]] };
    for (const view of ['front', 'rear'] as const) {
      const f = endFrame(c, 2.4, view);
      const toRaw = endRotatedToRaw(c, 2.4, view);
      for (const p of [[300, 880], [900, 400], [1450, 1030]] as [number, number][]) {
        const back = toRaw(f.rotate(p));
        expect(back[0]).toBeCloseTo(p[0], 6);
        expect(back[1]).toBeCloseTo(p[1], 6);
      }
    }
  });
});

describe('editorReducer: nose and planes options', () => {
  it('setWidthScaleTip clamps to 0.5..1 and marks the nose touched', () => {
    let d = editorReducer(newDraft('t', 'T'), { type: 'setWidthScaleTip', value: 0.65 });
    expect(d.side.widthScaleTip).toBe(0.65);
    expect(d.touched.nose).toBe(true);
    d = editorReducer(d, { type: 'setWidthScaleTip', value: 0.2 });
    expect(d.side.widthScaleTip).toBe(0.5);
    d = editorReducer(d, { type: 'setWidthScaleTip', value: 3 });
    expect(d.side.widthScaleTip).toBe(1);
    const same = editorReducer(d, { type: 'setWidthScaleTip', value: Number.NaN });
    expect(same).toBe(d);
  });

  it('setRearNoseSame toggles the rear cab and marks the nose touched', () => {
    const d = editorReducer(newDraft('t', 'T'), { type: 'setRearNoseSame', on: false });
    expect(d.side.rearNoseSameAsFront).toBe(false);
    expect(d.touched.nose).toBe(true);
  });

  it('setRearSame toggles the rear planes without touching anything', () => {
    const d0 = newDraft('t', 'T');
    const d = editorReducer(d0, { type: 'setRearSame', on: false });
    expect(d.rearSameAsFront).toBe(false);
    expect(d.touched).toEqual(d0.touched);
  });

  it('setSignSize changes cols/rows of a drawn sign only, with positive integers', () => {
    const d0 = editorReducer(newDraft('t', 'T'), { type: 'setRect', key: 'sign', rect: [[0, 0], [10, 5]] });
    const d = editorReducer(d0, { type: 'setSignSize', key: 'sign', cols: 96, rows: 8 });
    expect(d.front.sign).toEqual({ rect: [[0, 0], [10, 5]], cols: 96, rows: 8 });
    expect(editorReducer(d, { type: 'setSignSize', key: 'sign', cols: 0, rows: 8 })).toBe(d);
    expect(editorReducer(d, { type: 'setSignSize', key: 'sign', cols: 9.5, rows: 8 })).toBe(d);
    // No side sign drawn yet: nothing to resize.
    expect(editorReducer(d, { type: 'setSignSize', key: 'sideSign', cols: 50, rows: 8 })).toBe(d);
    const s = editorReducer(editorReducer(d, { type: 'setRect', key: 'sideSign', rect: [[1, 1], [9, 4]] }), { type: 'setSignSize', key: 'sideSign', cols: 50, rows: 8 });
    expect(s.side.sideSign).toMatchObject({ cols: 50, rows: 8 });
    const r = editorReducer(editorReducer(d, { type: 'setRect', key: 'rear:sign', rect: [[1, 1], [9, 4]] }), { type: 'setSignSize', key: 'rear:sign', cols: 64, rows: 12 });
    expect(r.rear.sign).toMatchObject({ cols: 64, rows: 12 });
  });
});

describe('editorReducer: way-B rear image', () => {
  const FRONT_C = { left: [958, 1197], right: [1762, 1197], rail: [[958, 1514], [1762, 1514]] } as FrontCalib;
  const REAR_C = { left: [300, 1100], right: [1500, 1100], rail: [[300, 1100], [1500, 1100]] } as FrontCalib;
  const gvb = presets.find((p) => p.id === 'gvb-15g')!;

  it('a rear calibration places the untouched rear rectangles from the base; touched ones keep their pixels', () => {
    const d0 = draftFromType(gvb, SIDE, FRONT_C, {});
    expect(d0.rearSameAsFront).toBe(false);
    expect(d0.rear).toEqual({});
    const mine: [[number, number], [number, number]] = [[10, 10], [40, 30]];
    const d1 = editorReducer(d0, { type: 'setRect', key: 'rear:headlight', rect: mine });
    const d = editorReducer(d1, { type: 'setCalib', view: 'rear', calib: REAR_C });
    const placed = rearGuidesFromType(gvb, REAR_C);
    expect(d.rearCalib).toEqual(REAR_C);
    expect(d.rear.headlight).toEqual(mine);
    expect(d.rear.indicator).toEqual(placed.indicator);
    expect(d.rear.sign).toEqual(placed.sign);
    expect(d.rear.fleet).toEqual(placed.fleet);
    // Untouched rear groups still pass through exactly.
    const t = draftToType({ ...d, touched: { ...d.touched, planes: [] } }).type;
    expect(t).toEqual(gvb);
  });

  it('a rear calibration without a base changes only the calibration', () => {
    const d0 = newDraft('t', 'T');
    const d = editorReducer(d0, { type: 'setCalib', view: 'rear', calib: REAR_C });
    expect(d.rear).toEqual({});
  });
});

describe('editorReducer: way-B recalibration', () => {
  const FRONT_C = { left: [958, 1197], right: [1762, 1197], rail: [[958, 1514], [1762, 1514]] } as FrontCalib;
  const gvb = presets.find((p) => p.id === 'gvb-15g')!;
  const moved: SideCalib = { ...SIDE, front: [57, 966] };

  it('draftFromType starts with guidesEdited false', () => {
    expect(draftFromType(gvb, SIDE, FRONT_C, {}).guidesEdited).toBe(false);
  });

  it('a calibration change on an unedited way-B draft re-places the guides: the type stays unchanged', () => {
    const d0 = draftFromType(gvb, SIDE, FRONT_C, {});
    const d = editorReducer(d0, { type: 'setCalib', view: 'side', calib: moved });
    expect(d.sideCalib).toEqual(moved);
    expect(d.side.joints).not.toEqual(d0.side.joints);
    expect(draftToType(d).type).toEqual(gvb);
    expect(draftToType(d).warnings).toEqual([]);
    const f = editorReducer(d0, { type: 'setCalib', view: 'front', calib: { ...FRONT_C, right: [1770, 1197] } });
    expect(draftToType(f).type).toEqual(gvb);
  });

  it('the re-place keeps touched, touched rectangles, the rear image and the nose options', () => {
    let d = draftFromType(gvb, SIDE, FRONT_C, { rear: { key: 'r', width: 10, height: 10, name: 'r' } });
    const mine: [[number, number], [number, number]] = [[1100, 1097], [1213, 1177]];
    d = editorReducer(d, { type: 'setRect', key: 'headlight', rect: mine });
    d = editorReducer(d, { type: 'setWidthScaleTip', value: 0.7 });
    d = editorReducer(d, { type: 'setRearSame', on: true });
    const r = editorReducer(d, { type: 'setCalib', view: 'side', calib: moved });
    expect(r.touched).toEqual(d.touched);
    expect(r.front.headlight).toEqual(mine);
    expect(r.side.widthScaleTip).toBe(0.7);
    expect(r.rearSameAsFront).toBe(true);
    expect(r.images).toEqual(d.images);
    expect(r.guidesEdited).toBe(false);
  });

  it('after a guide edit the calibration change keeps the guide pixels; replaceGuides re-places them', () => {
    const d0 = draftFromType(gvb, SIDE, FRONT_C, {});
    const e = editorReducer(d0, { type: 'moveBogie', index: 0, u: d0.side.bogies[0] + 10 });
    expect(e.guidesEdited).toBe(true);
    const k = editorReducer(e, { type: 'setCalib', view: 'side', calib: moved });
    expect(k.side.joints).toEqual(e.side.joints);
    expect(k.side.bogies).toEqual(e.side.bogies);
    const r = editorReducer(k, { type: 'replaceGuides' });
    expect(r.guidesEdited).toBe(false);
    expect(draftToType(r).type).toEqual(gvb);
  });

  it('re-placing the guides keeps the detail draft (C1)', () => {
    const d0 = draftFromType(gvb, SIDE, FRONT_C, {});
    const detail = { ...newDetailDraft(gvb), stages: { silhouette: { status: 'frozen' as const, needsCheck: false, curves: {}, params: { start: 2.1 } } } };
    const withDetail: TypeDraft = { ...d0, detail };
    expect(replaceGuidesFromBase(withDetail).detail).toBe(detail);
    // an unedited way-B draft re-places its guides on a calibration change
    expect(editorReducer(withDetail, { type: 'setCalib', view: 'side', calib: moved }).detail).toBe(detail);
    expect(editorReducer(withDetail, { type: 'replaceGuides' }).detail).toBe(detail);
    // without detail, no detail key appears
    expect('detail' in replaceGuidesFromBase(d0)).toBe(false);
  });

  it('completing way B keeps the detail draft (C1)', () => {
    const base = draftFromType(gvb, SIDE, FRONT_C, {});
    const detail = newDetailDraft(gvb);
    const d = wayBDraft({ ...base, id: 'x', name: 'X', detail }, SIDE, FRONT_C);
    expect(d.detail).toBe(detail);
    expect([d.id, d.name]).toEqual(['x', 'X']);
    expect('detail' in wayBDraft(base, SIDE, FRONT_C)).toBe(false);
  });

  it('an old draft without guidesEdited is treated as edited (keeps pixels)', () => {
    const { guidesEdited: _, ...old } = draftFromType(gvb, SIDE, FRONT_C, {});
    const k = editorReducer(old as TypeDraft, { type: 'setCalib', view: 'side', calib: moved });
    expect(k.side.joints).toEqual(old.side.joints);
  });

  it('layout, nose, outline and known-size actions set guidesEdited; rectangles and nose options do not', () => {
    const d0 = draftFromType(gvb, SIDE, FRONT_C, {});
    const edits: Parameters<typeof editorReducer>[1][] = [
      { type: 'addJoint', pair: [100, 120] },
      { type: 'moveJoint', index: 0, edge: 0, u: 300 },
      { type: 'removeJoint', index: 0 },
      { type: 'addDoor', u0: 100, u1: 200 },
      { type: 'moveDoorEdge', index: 0, edge: 'u0', u: 300 },
      { type: 'toggleLeaves', index: 0 },
      { type: 'removeDoor', index: 0 },
      { type: 'addBogie', u: 500 },
      { type: 'moveBogie', index: 0, u: 500 },
      { type: 'removeBogie', index: 0 },
      { type: 'setPantograph', u: 900 },
      { type: 'setV', line: 'roof', v: 600 },
      { type: 'setShownSide', side: 'L' },
      { type: 'setMirror', on: false },
      { type: 'setNose', end: 'front', points: [[1, 1]] },
      { type: 'setOutline', view: 'front', points: [[1, 1]] },
      { type: 'setKnown', known: { length: 31 } },
    ];
    for (const a of edits) expect(editorReducer(d0, a).guidesEdited, a.type).toBe(true);
    const keeps: Parameters<typeof editorReducer>[1][] = [
      { type: 'setRect', key: 'headlight', rect: [[1, 1], [9, 9]] },
      { type: 'setWidthScaleTip', value: 0.7 },
      { type: 'setRearNoseSame', on: false },
      { type: 'setRearSame', on: true },
      { type: 'setImage', view: 'rear', image: { key: 'r', width: 1, height: 1, name: 'r' } },
    ];
    for (const a of keeps) expect(editorReducer(d0, a).guidesEdited, a.type).toBe(false);
  });

  it('needsRecalibChoice: only for an edited way-B draft with both calibrations', () => {
    const d0 = draftFromType(gvb, SIDE, FRONT_C, {});
    expect(needsRecalibChoice(d0)).toBe(false);
    expect(needsRecalibChoice(editorReducer(d0, { type: 'addBogie', u: 500 }))).toBe(true);
    expect(needsRecalibChoice(editorReducer(newDraft('t', 'T'), { type: 'addBogie', u: 500 }))).toBe(false);
  });
});

describe('editorReducer: planes on a way-B draft', () => {
  const FRONT_C = { left: [958, 1197], right: [1762, 1197], rail: [[958, 1514], [1762, 1514]] } as FrontCalib;
  const gvb = presets.find((p) => p.id === 'gvb-15g')!;

  it('removing a rectangle on a base draft reverts the group to the base (untouched, re-placed)', () => {
    const d0 = draftFromType(gvb, SIDE, FRONT_C, {});
    const placed = d0.front.headlight;
    const d1 = editorReducer(d0, { type: 'setRect', key: 'headlight', rect: [[1, 1], [50, 50]] });
    expect(d1.touched.planes).toEqual(['headlight']);
    const d2 = editorReducer(d1, { type: 'setRect', key: 'headlight', rect: undefined });
    expect(d2.touched.planes).toEqual([]);
    expect(d2.front.headlight).toEqual(placed);
    expect(draftToType(d2).type).toEqual(gvb);
    const s = editorReducer(editorReducer(d0, { type: 'setRect', key: 'sideSign', rect: [[1, 1], [50, 50]] }), { type: 'setRect', key: 'sideSign', rect: undefined });
    expect(s.touched.planes).toEqual([]);
    expect(s.side.sideSign).toEqual(d0.side.sideSign);
  });

  it('without a base, removing a rectangle deletes it and keeps the group touched', () => {
    const d = editorReducer(editorReducer(newDraft('t', 'T'), { type: 'setRect', key: 'headlight', rect: [[1, 1], [50, 50]] }), { type: 'setRect', key: 'headlight', rect: undefined });
    expect(d.front.headlight).toBeUndefined();
    expect(d.touched.planes).toEqual(['headlight']);
  });

  it('drawDefault: off when the group has a rectangle or a base plane, on otherwise', () => {
    const d0 = draftFromType(gvb, SIDE, FRONT_C, {});
    expect(drawDefault(d0, 'headlight')).toBe(false);
    // Rear groups have base planes (no rear image yet, so no rectangles).
    expect(drawDefault(d0, 'rear:headlight')).toBe(false);
    const n = newDraft('t', 'T');
    expect(drawDefault(n, 'headlight')).toBe(true);
    expect(drawDefault(editorReducer(n, { type: 'setRect', key: 'headlight', rect: [[1, 1], [50, 50]] }), 'headlight')).toBe(false);
    const noFleet = structuredClone(gvb);
    for (const s of noFleet.sections) s.fleetNumbers = [];
    expect(drawDefault(draftFromType(noFleet, SIDE, FRONT_C, {}), 'fleet')).toBe(true);
  });
});

describe('layoutAddDefault', () => {
  it('off for a tool whose guides exist, on otherwise', () => {
    const n = calibrated();
    for (const t of ['joint', 'door', 'bogie', 'pantograph', 'floor', 'roof', 'doorTop'] as const) expect(layoutAddDefault(n, t), t).toBe(true);
    const gvb = presets.find((p) => p.id === 'gvb-15g')!;
    const d = draftFromType(gvb, SIDE, { left: [958, 1197], right: [1762, 1197], rail: [[958, 1514], [1762, 1514]] }, {});
    for (const t of ['joint', 'door', 'bogie', 'pantograph', 'floor', 'roof', 'doorTop'] as const) expect(layoutAddDefault(d, t), t).toBe(false);
    expect(layoutAddDefault(editorReducer(n, { type: 'addBogie', u: 500 }), 'bogie')).toBe(false);
    expect(layoutAddDefault(editorReducer(n, { type: 'addBogie', u: 500 }), 'joint')).toBe(true);
  });
});
