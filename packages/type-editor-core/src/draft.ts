import type { VehicleType } from '@vs/vehicle-type';
import type { DetailDraft } from './detailDraft';
import {
  DEFAULT_FLOOR_HEIGHT,
  DEFAULT_LENGTH,
  DEFAULT_NOSE_WIDTH_SCALE_TIP,
  DEFAULT_WIDTH,
} from './defaults';

export type Px = [number, number];
/** Two opposite corners, any order. */
export type Rect = [Px, Px];
export interface ImageRef { key: string; width: number; height: number; name: string }
export interface SideCalib { front: Px; rear: Px; rail: [Px, Px] }
export interface FrontCalib { left: Px; right: Px; rail: [Px, Px] }
export interface DoorGuide { u0: number; u1: number; leavesOverride?: 1 | 2 }
export interface SignGuide { rect: Rect; cols: number; rows: number }
export interface SideGuides {
  shownSide: 'L' | 'R';
  mirrorSides: boolean;
  /** bellows edges (u px), any order */
  joints: [number, number][];
  doors: DoorGuide[];
  bogies: number[];
  pantograph?: number;
  /** v px, measured on the rotated image */
  floorV?: number;
  roofV?: number;
  doorTopV?: number;
  noseFront?: Px[];
  noseRear?: Px[];
  rearNoseSameAsFront: boolean;
  widthScaleTip: number;
  sideSign?: SignGuide;
}
/** Front or rear image. */
export interface EndGuides {
  /** one half, bottom centre -> roof centre */
  outline?: Px[];
  headlight?: Rect;
  indicator?: Rect;
  sign?: SignGuide;
  fleet?: Rect;
}
export interface TypeDraft {
  version: 1;
  id: string;
  name: string;
  known: { length: number; width: number; floorHeight: number };
  images: { side?: ImageRef; front?: ImageRef; rear?: ImageRef };
  sideCalib?: SideCalib;
  frontCalib?: FrontCalib;
  rearCalib?: FrontCalib;
  side: SideGuides;
  front: EndGuides;
  rear: EndGuides;
  rearSameAsFront: boolean;
  /** way B: passthrough source */
  base?: VehicleType;
  /** planes: 'headlight'|'indicator'|'sign'|'fleet'|'sideSign'|'rear:*' */
  touched: { outline: boolean; nose: boolean; planes: string[] };
  /**
   * Way B: false while every layout, nose and outline guide (and the known sizes) is still where
   * `draftFromType` placed it; a calibration change then re-places the guides from the base.
   * Missing in older drafts, which counts as edited.
   */
  guidesEdited?: boolean;
  /** Detail shape state; absent in older drafts. */
  detail?: DetailDraft;
  updated: number;
}

export function newDraft(id: string, name: string): TypeDraft {
  return {
    version: 1,
    id,
    name,
    known: { length: DEFAULT_LENGTH, width: DEFAULT_WIDTH, floorHeight: DEFAULT_FLOOR_HEIGHT },
    images: {},
    side: {
      shownSide: 'R',
      mirrorSides: true,
      joints: [],
      doors: [],
      bogies: [],
      rearNoseSameAsFront: true,
      widthScaleTip: DEFAULT_NOSE_WIDTH_SCALE_TIP,
    },
    front: {},
    rear: {},
    rearSameAsFront: true,
    touched: { outline: false, nose: false, planes: [] },
    updated: Date.now(),
  };
}
