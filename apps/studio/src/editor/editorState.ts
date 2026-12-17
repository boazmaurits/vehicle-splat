/**
 * Pure editor state: the reducer over `TypeDraft` and the calibration guard. No React here, so
 * it runs in node tests.
 *
 * Pixel spaces: calibration clicks, outline, nose points and rectangles are raw image pixels;
 * the scalar side guides (joints, doors, bogies, pantograph, floor/roof/door-top lines) are in the
 * tilt-corrected (rotated) side image, as `deriveLayout` reads them.
 */
import {
  DOUBLE_DOOR_MIN,
  FRONT_SIGN_SIZE,
  SIDE_SIGN_SIZE,
  draftFromType,
  endFrame,
  fleetGroup,
  lightGroup,
  signGroup,
  rearGuidesFromType,
  sideFrame,
  type EndGroup,
  type EndGuides,
  type FrontCalib,
  type ImageRef,
  type Px,
  type Rect,
  type SideCalib,
  type TypeDraft,
} from '@vs/type-editor-core';

/** Plane groups that a rectangle can set (the `touched.planes` keys of derive.ts). */
export type RectKey = EndGroup | `rear:${EndGroup}` | 'sideSign';
export type ImageView = 'side' | 'front' | 'rear';

export type EditorAction =
  | { type: 'load'; draft: TypeDraft }
  | { type: 'setImage'; view: ImageView; image: ImageRef | undefined }
  | { type: 'setCalib'; view: 'side'; calib: SideCalib | undefined }
  | { type: 'setCalib'; view: 'front' | 'rear'; calib: FrontCalib | undefined }
  | { type: 'setKnown'; known: Partial<TypeDraft['known']> }
  | { type: 'addJoint'; pair: [number, number] }
  | { type: 'moveJoint'; index: number; edge: 0 | 1; u: number }
  | { type: 'removeJoint'; index: number }
  | { type: 'addDoor'; u0: number; u1: number }
  | { type: 'moveDoorEdge'; index: number; edge: 'u0' | 'u1'; u: number }
  | { type: 'toggleLeaves'; index: number }
  | { type: 'removeDoor'; index: number }
  | { type: 'addBogie'; u: number }
  | { type: 'moveBogie'; index: number; u: number }
  | { type: 'removeBogie'; index: number }
  | { type: 'setPantograph'; u: number | undefined }
  | { type: 'setV'; line: 'floor' | 'roof' | 'doorTop'; v: number | undefined }
  | { type: 'setShownSide'; side: 'L' | 'R' }
  | { type: 'setMirror'; on: boolean }
  | { type: 'setOutline'; view: 'front' | 'rear'; points: Px[] | undefined }
  | { type: 'setNose'; end: 'front' | 'rear'; points: Px[] | undefined }
  | { type: 'setRect'; key: RectKey; rect: Rect | undefined }
  | { type: 'setWidthScaleTip'; value: number }
  | { type: 'setRearNoseSame'; on: boolean }
  | { type: 'setRearSame'; on: boolean }
  | { type: 'setSignSize'; key: SignKey; cols: number; rows: number }
  /** Way B: place every layout, nose and outline guide from the base again (see `replaceGuidesFromBase`). */
  | { type: 'replaceGuides' };

/** Actions that move a layout, nose or outline guide (or the known sizes): they set `guidesEdited`. */
const GUIDE_EDITS = new Set<EditorAction['type']>([
  'setKnown', 'addJoint', 'moveJoint', 'removeJoint', 'addDoor', 'moveDoorEdge', 'toggleLeaves', 'removeDoor',
  'addBogie', 'moveBogie', 'removeBogie', 'setPantograph', 'setV', 'setShownSide', 'setMirror', 'setOutline', 'setNose',
]);

/** Rectangles that carry a dot resolution. */
export type SignKey = 'sign' | 'rear:sign' | 'sideSign';
/** Range of the nose widthScale slider at the tip. */
export const WIDTH_SCALE_MIN = 0.5;
export const WIDTH_SCALE_MAX = 1;

const V_KEY = { floor: 'floorV', roof: 'roofV', doorTop: 'doorTopV' } as const;

const replaceAt = <T>(xs: T[], i: number, f: (x: T) => T): T[] => xs.map((x, k) => (k === i ? f(x) : x));
const removeAt = <T>(xs: T[], i: number): T[] => xs.filter((_, k) => k !== i);
/** Set or delete an optional key without leaving `key: undefined` behind. */
function withOpt<T extends object, K extends keyof T>(o: T, key: K, value: T[K] | undefined): T {
  const out = { ...o };
  if (value === undefined) delete out[key];
  else out[key] = value;
  return out;
}
const touchPlane = (t: TypeDraft['touched'], key: string): TypeDraft['touched'] =>
  t.planes.includes(key) ? t : { ...t, planes: [...t.planes, key] };
const positive = (v: number | undefined): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;

/** Door leaves by the width rule (no override); 1 when the side image is not calibrated. */
function autoLeaves(d: TypeDraft, u0: number, u1: number): 1 | 2 {
  if (!d.sideCalib) return 1;
  const width = Math.abs(u1 - u0) * sideFrame(d.sideCalib, d.known.length).s;
  return width > DOUBLE_DOOR_MIN ? 2 : 1;
}

export function editorReducer(d: TypeDraft, a: EditorAction): TypeDraft {
  const next = reduce(d, a);
  return next !== d && GUIDE_EDITS.has(a.type) && next.guidesEdited !== true ? { ...next, guidesEdited: true } : next;
}

/**
 * Way B: does a calibration change need the user's choice between re-placing the guides from the
 * type and keeping their pixels? Only when a guide was edited (or the draft predates the flag).
 */
export function needsRecalibChoice(d: TypeDraft): boolean {
  return !!d.base && !!d.sideCalib && !!d.frontCalib && d.guidesEdited !== false;
}

function reduce(d: TypeDraft, a: EditorAction): TypeDraft {
  const side = (s: Partial<TypeDraft['side']>): TypeDraft => ({ ...d, side: { ...d.side, ...s } });
  switch (a.type) {
    case 'load':
      return a.draft;
    case 'setImage':
      return { ...d, images: withOpt(d.images, a.view, a.image) };
    case 'setCalib': {
      const key = a.view === 'side' ? 'sideCalib' : a.view === 'front' ? 'frontCalib' : 'rearCalib';
      const next = withOpt(d, key, a.calib as never);
      if (a.view === 'rear') return next.base && next.rearCalib ? placeRearFromBase(next) : next;
      // An unedited way-B draft (set up, both calibrations in): re-place the guides from the base,
      // so a corrected click realigns the overlay and the type stays the same.
      if (d.base && d.sideCalib && d.frontCalib && d.guidesEdited === false && next.sideCalib && next.frontCalib) {
        return replaceGuidesFromBase(next);
      }
      return next;
    }
    case 'replaceGuides':
      return d.base && d.sideCalib && d.frontCalib ? replaceGuidesFromBase(d) : d;
    case 'setKnown': {
      const k = { ...d.known };
      for (const key of ['length', 'width', 'floorHeight'] as const) if (positive(a.known[key])) k[key] = a.known[key];
      return { ...d, known: k };
    }
    case 'addJoint':
      return side({ joints: [...d.side.joints, [a.pair[0], a.pair[1]]] });
    case 'moveJoint':
      return side({
        joints: replaceAt(d.side.joints, a.index, (j) => (a.edge === 0 ? [a.u, j[1]] : [j[0], a.u])),
      });
    case 'removeJoint':
      return side({ joints: removeAt(d.side.joints, a.index) });
    case 'addDoor':
      return side({ doors: [...d.side.doors, { u0: a.u0, u1: a.u1 }] });
    case 'moveDoorEdge':
      return side({ doors: replaceAt(d.side.doors, a.index, (g) => ({ ...g, [a.edge]: a.u })) });
    case 'toggleLeaves':
      // Width rule -> the other leaf count -> back to the width rule.
      return side({
        doors: replaceAt(d.side.doors, a.index, (g) => {
          if (g.leavesOverride !== undefined) return { u0: g.u0, u1: g.u1 };
          return { ...g, leavesOverride: autoLeaves(d, g.u0, g.u1) === 2 ? 1 : 2 };
        }),
      });
    case 'removeDoor':
      return side({ doors: removeAt(d.side.doors, a.index) });
    case 'addBogie':
      return side({ bogies: [...d.side.bogies, a.u] });
    case 'moveBogie':
      return side({ bogies: replaceAt(d.side.bogies, a.index, () => a.u) });
    case 'removeBogie':
      return side({ bogies: removeAt(d.side.bogies, a.index) });
    case 'setPantograph':
      return { ...d, side: withOpt(d.side, 'pantograph', a.u) };
    case 'setV':
      return { ...d, side: withOpt(d.side, V_KEY[a.line], a.v) };
    case 'setShownSide':
      return side({ shownSide: a.side });
    case 'setMirror':
      return side({ mirrorSides: a.on });
    case 'setOutline':
      return { ...d, [a.view]: withOpt(d[a.view], 'outline', a.points), touched: { ...d.touched, outline: true } };
    case 'setNose': {
      const key = a.end === 'front' ? 'noseFront' : 'noseRear';
      return { ...d, side: withOpt(d.side, key, a.points), touched: { ...d.touched, nose: true } };
    }
    case 'setRect': {
      if (!a.rect && d.base) return revertRect(d, a.key);
      const touched = touchPlane(d.touched, a.key);
      if (a.key === 'sideSign') {
        const sign = a.rect && { cols: SIDE_SIGN_SIZE.cols, rows: SIDE_SIGN_SIZE.rows, ...d.side.sideSign, rect: a.rect };
        return { ...d, side: withOpt(d.side, 'sideSign', sign), touched };
      }
      const [view, group] = a.key.startsWith('rear:') ? (['rear', a.key.slice(5)] as const) : (['front', a.key] as const);
      const g = group as EndGroup;
      const end = d[view];
      const value = g === 'sign' ? a.rect && { cols: FRONT_SIGN_SIZE.cols, rows: FRONT_SIGN_SIZE.rows, ...end.sign, rect: a.rect } : a.rect;
      return { ...d, [view]: withOpt(end, g, value as never), touched };
    }
    // Nose options are nose edits: with a base they replace the base noses (touched.nose).
    case 'setWidthScaleTip': {
      if (!Number.isFinite(a.value)) return d;
      const v = Math.min(WIDTH_SCALE_MAX, Math.max(WIDTH_SCALE_MIN, a.value));
      return { ...d, side: { ...d.side, widthScaleTip: v }, touched: { ...d.touched, nose: true } };
    }
    case 'setRearNoseSame':
      return { ...d, side: { ...d.side, rearNoseSameAsFront: a.on }, touched: { ...d.touched, nose: true } };
    case 'setRearSame':
      return { ...d, rearSameAsFront: a.on };
    case 'setSignSize': {
      const ok = (n: number) => Number.isInteger(n) && n > 0;
      if (!ok(a.cols) || !ok(a.rows)) return d;
      if (a.key === 'sideSign') {
        return d.side.sideSign ? { ...d, side: { ...d.side, sideSign: { ...d.side.sideSign, cols: a.cols, rows: a.rows } } } : d;
      }
      const view = a.key === 'sign' ? 'front' : 'rear';
      const sign = d[view].sign;
      return sign ? { ...d, [view]: { ...d[view], sign: { ...sign, cols: a.cols, rows: a.rows } } } : d;
    }
  }
}

const END_GROUPS: EndGroup[] = ['headlight', 'indicator', 'sign', 'fleet'];

/**
 * Way B with a rear calibration: the untouched rear rectangles are placed from the base type's
 * rear planes (so Planes and Check show them where the type has them); a touched rectangle keeps
 * its pixels.
 */
function placeRearFromBase(d: TypeDraft): TypeDraft {
  const placed = rearGuidesFromType(d.base!, d.rearCalib!);
  let rear: EndGuides = { ...d.rear };
  for (const g of END_GROUPS) if (!d.touched.planes.includes(`rear:${g}`)) rear = withOpt(rear, g, placed[g] as never);
  return { ...d, rear };
}

/**
 * Way B: "remove" a rectangle = back to the opened type. The group is no longer touched (so the
 * base planes pass through) and its rectangle is placed from the base again where the image is
 * calibrated.
 */
function revertRect(d: TypeDraft, key: RectKey): TypeDraft {
  const touched = { ...d.touched, planes: d.touched.planes.filter((k) => k !== key) };
  const fresh = d.sideCalib && d.frontCalib ? draftFromType(d.base!, d.sideCalib, d.frontCalib, d.images, d.side.shownSide, d.rearCalib) : undefined;
  if (key === 'sideSign') return { ...d, side: withOpt(d.side, 'sideSign', fresh?.side.sideSign), touched };
  if (key.startsWith('rear:')) {
    const g = key.slice(5) as EndGroup;
    const placed = d.rearCalib ? rearGuidesFromType(d.base!, d.rearCalib)[g] : undefined;
    return { ...d, rear: withOpt(d.rear, g, placed as never), touched };
  }
  const g = key as EndGroup;
  return { ...d, front: withOpt(d.front, g, fresh?.front[g] as never), touched };
}

/** Does the draft's base type have planes in this rectangle's group? */
function hasBasePlane(d: TypeDraft, key: RectKey): boolean {
  const rs = d.rearSameAsFront;
  return !!d.base?.sections.some(
    (s) => s.lights.some((l) => lightGroup(l, rs) === key) || s.signs.some((g) => signGroup(g, rs) === key) || s.fleetNumbers.some((p) => fleetGroup(p, rs) === key),
  );
}

export type LayoutTool = 'joint' | 'door' | 'bogie' | 'pantograph' | 'floor' | 'roof' | 'doorTop';

/**
 * Layout: should "Add" start on for this tool? Only when the draft has no guides of its kind yet,
 * so a stray click cannot move the pantograph or a line, or add a joint, by accident.
 */
export function layoutAddDefault(d: TypeDraft, tool: LayoutTool): boolean {
  const g = d.side;
  switch (tool) {
    case 'joint': return g.joints.length === 0;
    case 'door': return g.doors.length === 0;
    case 'bogie': return g.bogies.length === 0;
    case 'pantograph': return g.pantograph === undefined;
    case 'floor': return g.floorV === undefined;
    case 'roof': return g.roofV === undefined;
    case 'doorTop': return g.doorTopV === undefined;
  }
}

/**
 * Planes: should "Draw rectangle" start on for this group? Only when there is nothing yet (no
 * rectangle, no base plane); otherwise a plain drag pans, so it cannot replace the group by accident.
 */
export function drawDefault(d: TypeDraft, key: RectKey): boolean {
  const end = key === 'sideSign' ? undefined : key.startsWith('rear:') ? d.rear : d.front;
  const g = key.startsWith('rear:') ? key.slice(5) : key;
  const rect = key === 'sideSign' ? d.side.sideSign : end?.[g as EndGroup];
  return !rect && !hasBasePlane(d, key);
}

/**
 * Way B: every layout, nose and outline guide placed from the base type for the current
 * calibrations (`draftFromType`), keeping what is not a guide: id, name, images, `touched`, the
 * touched rectangles' pixels, the rear calibration and rear choice, the shown side and the nose
 * options, and the detail shape draft. The result counts as unedited again.
 */
export function replaceGuidesFromBase(d: TypeDraft): TypeDraft {
  const fresh = draftFromType(d.base!, d.sideCalib!, d.frontCalib!, d.images, d.side.shownSide, d.rearCalib);
  const touched = (k: RectKey) => d.touched.planes.includes(k);
  let front: EndGuides = { ...fresh.front };
  let rear: EndGuides = d.rearCalib ? { ...rearGuidesFromType(d.base!, d.rearCalib) } : { ...d.rear };
  for (const g of END_GROUPS) {
    if (touched(g)) front = withOpt(front, g, d.front[g] as never);
    if (touched(`rear:${g}`) || !d.rearCalib) rear = withOpt(rear, g, d.rear[g] as never);
  }
  const sideSign = touched('sideSign') ? d.side.sideSign : fresh.side.sideSign;
  return {
    ...fresh,
    id: d.id,
    name: d.name,
    updated: d.updated,
    images: d.images,
    side: withOpt({ ...fresh.side, widthScaleTip: d.side.widthScaleTip, rearNoseSameAsFront: d.side.rearNoseSameAsFront }, 'sideSign', sideSign),
    front,
    rear,
    rearSameAsFront: d.rearSameAsFront,
    touched: d.touched,
    guidesEdited: false,
    ...(d.detail ? { detail: d.detail } : {}),
  };
}

/**
 * Way B completed: every guide placed from the base type for the two calibrations, keeping the
 * draft's id, name and detail shape work (the type editor never owns the detail draft).
 */
export function wayBDraft(draft: TypeDraft, side: SideCalib, front: FrontCalib): TypeDraft {
  const d = draftFromType(draft.base!, side, front, draft.images);
  return { ...d, id: draft.id, name: draft.name, ...(draft.detail ? { detail: draft.detail } : {}) };
}

/** Minimum distance (natural px, along the rail) between the two end or extreme clicks. */
export const MIN_CALIB_SPAN = 50;

const same = (p: Px, q: Px) => p[0] === q[0] && p[1] === q[1];

function checkRail(rail: [Px, Px]): string | undefined {
  if (same(rail[0], rail[1])) return 'The two rail points are identical; click two points far apart on the rail.';
  if (Math.hypot(rail[1][0] - rail[0][0], rail[1][1] - rail[0][1]) < MIN_CALIB_SPAN) {
    return `The two rail points are less than ${MIN_CALIB_SPAN} px apart; click them far apart.`;
  }
  return undefined;
}

/** Why a side calibration is unusable (would give no or infinite scale), or undefined when fine. */
export function checkSideCalib(c: SideCalib): string | undefined {
  if (same(c.front, c.rear)) return 'The front and rear end clicks are identical.';
  const r = checkRail(c.rail);
  if (r) return r;
  const f = sideFrame(c, 1);
  const span = Math.abs(f.rotate(c.rear)[0] - f.rotate(c.front)[0]);
  if (!(span >= MIN_CALIB_SPAN)) return `The end clicks are less than ${MIN_CALIB_SPAN} px apart along the rail.`;
  return undefined;
}

/** Why a front (or rear) calibration is unusable, or undefined when fine. */
export function checkFrontCalib(c: FrontCalib): string | undefined {
  if (same(c.left, c.right)) return 'The left and right extreme clicks are identical.';
  const r = checkRail(c.rail);
  if (r) return r;
  const f = endFrame(c, 1, 'front');
  const span = Math.abs(f.rotate(c.right)[0] - f.rotate(c.left)[0]);
  if (!(span >= MIN_CALIB_SPAN)) return `The extreme clicks are less than ${MIN_CALIB_SPAN} px apart along the rail.`;
  return undefined;
}

/**
 * Rotated (tilt-corrected) side pixel -> raw image pixel: the inverse of `sideFrame.rotate`, done
 * through vehicle space and `toPx`.
 */
export function sideRotatedToRaw(c: SideCalib, length: number): (p: Px) => Px {
  const f = sideFrame(c, length);
  const uF = f.rotate(c.front)[0];
  const uR = f.rotate(c.rear)[0];
  const sign = Math.sign(uR - uF) || 1;
  const vRail = f.rotate(c.rail[1])[1];
  return ([u, v]) => f.toPx(length / 2 - (u - uF) * f.s * sign, (vRail - v) * f.s);
}

/** Rotated (tilt-corrected) front/rear pixel -> raw image pixel, through `endFrame.toPx`. */
export function endRotatedToRaw(c: FrontCalib, width: number, view: 'front' | 'rear'): (p: Px) => Px {
  const f = endFrame(c, width, view);
  const uc = (f.rotate(c.left)[0] + f.rotate(c.right)[0]) / 2;
  const vRail = f.rotate(c.rail[1])[1];
  const k = view === 'front' ? -1 : 1;
  return ([u, v]) => f.toPx(k * (u - uc) * f.s, (vRail - v) * f.s);
}
