/**
 * GVB 15G (Amsterdam articulated tram) — PLACEHOLDER preset.
 *
 * All values are rough estimates read off the reference image. They exist so the
 * rig and loader have realistic data to work with; Plan 2's tracing replaces them.
 * Do not treat any number here as a measurement.
 *
 * Frame: +X forward, +Y up, +Z right, metres. Plane positions are section-local
 * (origin at the section's longitudinal centre, centreline, top of rail y = 0).
 * Along a plane's side normal its position is only a hint: the rig builder projects
 * every light/sign/fleet plane onto the shell surface. There are no signBacklight
 * lights: the backlight is the destination sign's own glow (driven by the loader).
 */
import type { DoorDef, LightDef, SectionDef, SignDef, PlaneDef, VehicleType, Vec2, Vec3 } from '../schema';

const DOOR_W = 1.3;
const DOOR_H = 2.05;
const HALF_W = 1.2;
const FLOOR_H = 0.31;

const door = (id: string, side: 'L' | 'R', x: number): DoorDef => ({
  id,
  side,
  x,
  width: DOOR_W,
  height: DOOR_H,
  leaves: 2,
});

/** Doors for both sides at the given section-local x positions (front to rear); ids numbered from `first`. */
function doorsFor(xs: number[], first: number): DoorDef[] {
  const out: DoorDef[] = [];
  xs.forEach((x, i) => {
    out.push(door(`L${first + i}`, 'L', x));
    out.push(door(`R${first + i}`, 'R', x));
  });
  return out;
}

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

const frontSign: SignDef = { id: 'front', cols: 112, rows: 16, position: [3.4, 2.75, 0], size: [1.8, 0.26], side: 'front' };
const sideL: SignDef = { id: 'side_L', cols: 84, rows: 16, position: [0, 2.7, -HALF_W], size: [1.8, 0.34], side: 'L' };
const sideR: SignDef = { id: 'side_R', cols: 84, rows: 16, position: [0, 2.7, HALF_W], size: [1.8, 0.34], side: 'R' };
const rearSign: SignDef = { id: 'rear', cols: 84, rows: 16, position: [-1.9, 2.75, 0], size: [1.4, 0.26], side: 'rear' };

const s0Doors = doorsFor([-0.2], 1);
const s1Doors = doorsFor([1.6, -1.6], 2);
const s3Doors = doorsFor([1.6, -1.6], 4);
const s4Doors = doorsFor([0.4], 6);

const fleet = (position: Vec3, side: PlaneDef['side']): PlaneDef => ({ position, size: [0.5, 0.2], side });

const cab: SectionDef = {
  length: 7.4,
  runningGear: [{ kind: 'bogie', x: 0.9 }],
  doors: s0Doors,
  lights: [
    ...pair('headlights', '#fffbe8', 3.65, 0.8, 'front', [0.22, 0.14]),
    { name: 'indicatorL', color: '#ffa000', position: [3.62, 1.0, -0.8], size: [0.12, 0.1], side: 'front' },
    { name: 'indicatorR', color: '#ffa000', position: [3.62, 1.0, 0.8], size: [0.12, 0.1], side: 'front' },
    ...doorLights(s0Doors),
  ],
  signs: [frontSign],
  fleetNumbers: [fleet([3.6, 1.3, 0], 'front')],
  nose: {
    length: 2.2,
    stations: [
      { t: 0, widthScale: 1, heightScale: 1 },
      { t: 0.5, widthScale: 0.97, heightScale: 0.98 },
      { t: 1, widthScale: 0.8, heightScale: 0.95 },
    ],
  },
};

const middle1: SectionDef = {
  length: 6.4,
  runningGear: [],
  doors: s1Doors,
  lights: doorLights(s1Doors),
  signs: [],
  fleetNumbers: [],
};

const middle2: SectionDef = {
  length: 3.4,
  runningGear: [{ kind: 'bogie', x: 0 }],
  doors: [],
  lights: [],
  signs: [sideL, sideR],
  fleetNumbers: [],
  pantograph: { x: 0 },
};

const middle3: SectionDef = {
  length: 6.4,
  runningGear: [],
  doors: s3Doors,
  lights: doorLights(s3Doors),
  signs: [],
  fleetNumbers: [],
};

const rear: SectionDef = {
  length: 4.0,
  runningGear: [{ kind: 'bogie', x: -0.6 }],
  doors: s4Doors,
  lights: [
    ...pair('tail', '#ff1a1a', -1.95, 0.9, 'rear', [0.16, 0.12]),
    ...pair('brake', '#ff0000', -1.95, 1.1, 'rear', [0.16, 0.12]),
    ...doorLights(s4Doors),
  ],
  signs: [rearSign],
  fleetNumbers: [fleet([-1.95, 1.3, 0], 'rear')],
  nose: {
    length: 1.4,
    stations: [
      { t: 0, widthScale: 1, heightScale: 1 },
      { t: 1, widthScale: 0.9, heightScale: 0.9 },
    ],
  },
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
  [1.173, 3.034],
  [1.097, 3.147],
  [0.984, 3.223],
  [0.85, 3.25],
  [0.6, 3.33],
  [0.3, 3.41],
  [0, 3.45],
];

export const gvb15g: VehicleType = {
  schemaVersion: 1,
  id: 'gvb-15g',
  name: 'GVB 15G',
  specs: { length: 30.0, width: 2.4, floorHeight: FLOOR_H, height: 3.45 },
  crossSection,
  jointGap: 0.6,
  sections: [cab, middle1, middle2, middle3, rear],
};
