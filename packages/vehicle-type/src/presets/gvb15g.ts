/**
 * GVB 15G (Amsterdam articulated tram) — PLACEHOLDER preset.
 *
 * Layout measured 2026-12-16 from a straight side-on image (2478 px = 30.00 m, ~1.2 cm/px):
 * symmetric bidirectional tram, a single-leaf door behind each cab, one double door in
 * sections 1 and 3, none in the centre section. Height (3.60 m) and the cross-section,
 * nose and lamp/sign positions are still estimates.
 * See docs/superpowers/specs/2026-12-16-15g-preset-measured-design.md.
 *
 * Frame: +X forward, +Y up, +Z right, metres. Plane positions are section-local
 * (origin at the section's longitudinal centre, centreline, top of rail y = 0).
 * Along a plane's side normal its position is only a hint: the rig builder projects
 * every light/sign/fleet plane onto the shell surface. There are no signBacklight
 * lights: the backlight is the destination sign's own glow (driven by the loader).
 */
import type { DoorDef, LightDef, SectionDef, SignDef, PlaneDef, VehicleType, Vec2, Vec3 } from '../schema';

const DOOR_H = 2.35;
const HALF_W = 1.2;
const FLOOR_H = 0.31;

/** A door on both sides at section-local x; ids L{n} / R{n} (numbered front to rear). */
const doorPair = (n: number, x: number, width: number, leaves: 1 | 2): DoorDef[] =>
  (['L', 'R'] as const).map((side) => ({ id: `${side}${n}`, side, x, width, height: DOOR_H, leaves }));

const SINGLE_W = 0.9;
const DOUBLE_W = 1.45;

/** One door light above each door (15 cm above the opening), on the matching side. */
const doorLights = (doors: DoorDef[]): LightDef[] =>
  doors.map((d) => ({
    name: 'door',
    color: '#fff4d6',
    position: [d.x, FLOOR_H + DOOR_H + 0.15, d.side === 'R' ? HALF_W : -HALF_W],
    size: [0.3, 0.1],
    side: d.side,
  }));

const pair = (name: LightDef['name'], color: string, x: number, y: number, side: 'front' | 'rear', size: [number, number]): LightDef[] =>
  [-0.8, 0.8].map((z) => ({ name, color, position: [x, y, z] as Vec3, size, side }));

const frontSign: SignDef = { id: 'front', cols: 112, rows: 16, position: [3.43, 2.75, 0], size: [1.8, 0.26], side: 'front' };
const sideL: SignDef = { id: 'side_L', cols: 84, rows: 16, position: [0, 2.7, -HALF_W], size: [1.8, 0.34], side: 'L' };
const sideR: SignDef = { id: 'side_R', cols: 84, rows: 16, position: [0, 2.7, HALF_W], size: [1.8, 0.34], side: 'R' };
const CAB_L = 7.07;
const MID_L = 4.82;
const CENTRE_L = 3.66;
const rearSign: SignDef = { id: 'rear', cols: 112, rows: 16, position: [-(CAB_L / 2) + 0.1, 2.75, 0], size: [1.8, 0.26], side: 'rear' };

const s0Doors = doorPair(1, 0.5, SINGLE_W, 1);
const s1Doors = doorPair(2, -1.2, DOUBLE_W, 2);
const s3Doors = doorPair(3, 1.2, DOUBLE_W, 2);
const s4Doors = doorPair(4, -0.5, SINGLE_W, 1);

const cabNose = {
  length: 2.2,
  stations: [
    { t: 0, widthScale: 1, heightScale: 1 },
    { t: 0.5, widthScale: 0.97, heightScale: 0.98 },
    { t: 1, widthScale: 0.8, heightScale: 0.95 },
  ],
};

const fleet = (position: Vec3, side: PlaneDef['side']): PlaneDef => ({ position, size: [0.5, 0.2], side });

const cab: SectionDef = {
  length: CAB_L,
  runningGear: [{ kind: 'bogie', x: -1.6 }],
  doors: s0Doors,
  lights: [
    ...pair('headlights', '#fffbe8', CAB_L / 2, 0.8, 'front', [0.22, 0.14]),
    { name: 'indicatorL', color: '#ffa000', position: [CAB_L / 2, 1.0, -0.8], size: [0.12, 0.1], side: 'front' },
    { name: 'indicatorR', color: '#ffa000', position: [CAB_L / 2, 1.0, 0.8], size: [0.12, 0.1], side: 'front' },
    ...doorLights(s0Doors),
  ],
  signs: [frontSign],
  fleetNumbers: [fleet([CAB_L / 2, 1.3, 0], 'front')],
  nose: cabNose,
};

const middle1: SectionDef = {
  length: MID_L,
  runningGear: [],
  doors: s1Doors,
  lights: doorLights(s1Doors),
  signs: [],
  fleetNumbers: [],
};

const middle2: SectionDef = {
  length: CENTRE_L,
  runningGear: [{ kind: 'bogie', x: 0 }],
  doors: [],
  lights: [],
  signs: [sideL, sideR],
  fleetNumbers: [],
  pantograph: { x: 0 },
};

const middle3: SectionDef = {
  length: MID_L,
  runningGear: [],
  doors: s3Doors,
  lights: doorLights(s3Doors),
  signs: [],
  fleetNumbers: [],
};

const rear: SectionDef = {
  length: CAB_L,
  runningGear: [{ kind: 'bogie', x: 1.6 }],
  doors: s4Doors,
  lights: [
    ...pair('tail', '#ff1a1a', -CAB_L / 2, 0.9, 'rear', [0.16, 0.12]),
    ...pair('brake', '#ff0000', -CAB_L / 2, 1.1, 'rear', [0.16, 0.12]),
    ...doorLights(s4Doors),
  ],
  signs: [rearSign],
  fleetNumbers: [fleet([-CAB_L / 2, 1.3, 0], 'rear')],
  nose: cabNose,
};

/** Right half outline, bottom centre -> roof centre. Skirt, 1.2 half-width wall, 0.35 roof shoulder. */
const crossSection: Vec2[] = [
  [0, 0.25],
  [0.9, 0.25],
  [1.15, 0.28],
  [1.2, 0.4],
  [1.2, 1.0],
  [1.2, 1.6],
  [1.2, 2.2],
  [1.2, 2.9],
  [1.2, 3.05],
  [1.173, 3.184],
  [1.097, 3.297],
  [0.984, 3.373],
  [0.85, 3.4],
  [0.6, 3.48],
  [0.3, 3.56],
  [0, 3.6],
];

export const gvb15g: VehicleType = {
  schemaVersion: 1,
  id: 'gvb-15g',
  name: 'GVB 15G',
  specs: { length: 30.0, width: 2.4, floorHeight: FLOOR_H, height: 3.6 },
  crossSection,
  jointGap: 0.64,
  sections: [cab, middle1, middle2, middle3, rear],
};
