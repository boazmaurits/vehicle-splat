import { z } from 'zod';

export type Vec2 = [number, number];
export type Vec3 = [number, number, number];
export type Side = 'L' | 'R';
export const LIGHT_NAMES = ['headlights', 'tail', 'brake', 'indicatorL', 'indicatorR', 'door', 'signBacklight'] as const;
export type LightName = (typeof LIGHT_NAMES)[number];

const num = z.number().finite();
const pos = z.number().finite().positive();
const Vec2S = z.tuple([num, num]);
const Vec3S = z.tuple([num, num, num]);
const SideS = z.enum(['L', 'R']);
/**
 * Ids that end up in node names (door_{id}, sign_{id}). glTF loaders sanitise other characters (spaces, '.', ':',
 * '/', brackets), which would break name lookups after a glb roundtrip, and splat files key on these names.
 */
const IdS = z
  .string()
  .min(1)
  .regex(/^[A-Za-z0-9_-]+$/, { message: 'id may only contain letters A-Z a-z, digits 0-9, "_" and "-" (it is used in node names)' });

const SpecsS = z.object({ length: pos, width: pos, floorHeight: z.number().finite().nonnegative(), height: pos });
const NoseStationS = z.object({ t: z.number().min(0).max(1), widthScale: z.number().min(0), heightScale: z.number().min(0) });
const NoseS = z.object({ length: pos, stations: z.array(NoseStationS).min(2) });
const RunningGearS = z.object({ kind: z.literal('bogie'), x: num });
const DoorS = z.object({ id: IdS, side: SideS, x: num, width: pos, height: pos, leaves: z.union([z.literal(1), z.literal(2)]) });
const PlaneS = z.object({ position: Vec3S, size: Vec2S, side: z.enum(['L', 'R', 'front', 'rear']) });
const LightS = PlaneS.extend({ name: z.enum(LIGHT_NAMES), color: z.string() });
const SignS = PlaneS.extend({ id: IdS, cols: z.number().int().positive(), rows: z.number().int().positive() });
const SectionS = z.object({
  length: pos,
  runningGear: z.array(RunningGearS),
  doors: z.array(DoorS),
  lights: z.array(LightS),
  signs: z.array(SignS),
  fleetNumbers: z.array(PlaneS),
  nose: NoseS.optional(),
  pantograph: z.object({ x: num }).optional(),
});

export type Specs = z.infer<typeof SpecsS>;
export type NoseStation = z.infer<typeof NoseStationS>;
export type NoseDef = z.infer<typeof NoseS>;
export type RunningGear = z.infer<typeof RunningGearS>;
export type DoorDef = z.infer<typeof DoorS>;
export type PlaneDef = z.infer<typeof PlaneS>;
export type LightDef = z.infer<typeof LightS>;
export type SignDef = z.infer<typeof SignS>;
export type SectionDef = z.infer<typeof SectionS>;

const EPS = 0.001;

export interface VehicleType {
  schemaVersion: 1;
  id: string;
  name: string;
  specs: Specs;
  /** right-half outline (z >= 0, y), from bottom centre to roof centre */
  crossSection: Vec2[];
  /** bellows length between bodies */
  jointGap: number;
  /** front to rear */
  sections: SectionDef[];
}

export const VehicleTypeSchema = z
  .object({
    schemaVersion: z.literal(1),
    id: z.string().min(1),
    name: z.string().min(1),
    specs: SpecsS,
    crossSection: z.array(Vec2S).min(2),
    jointGap: z.number().finite().nonnegative(),
    sections: z.array(SectionS).min(1),
  })
  .superRefine((t, ctx) => {
    const issue = (path: (string | number)[], message: string) => ctx.addIssue({ code: 'custom', path, message });

    const total = t.sections.reduce((s, x) => s + x.length, 0) + t.jointGap * (t.sections.length - 1);
    if (Math.abs(total - t.specs.length) > EPS) {
      issue(['sections'], `section lengths + joints = ${total}, expected specs.length ${t.specs.length}`);
    }

    if (t.crossSection.some(([zz]) => zz < 0)) issue(['crossSection'], 'crossSection points must have z >= 0');
    const maxZ = Math.max(...t.crossSection.map((p) => p[0]));
    const maxY = Math.max(...t.crossSection.map((p) => p[1]));
    if (Math.abs(2 * maxZ - t.specs.width) > EPS) {
      issue(['crossSection'], `crossSection width ${2 * maxZ} does not match specs.width ${t.specs.width}`);
    }
    if (Math.abs(maxY - t.specs.height) > EPS) {
      issue(['crossSection'], `crossSection height ${maxY} does not match specs.height ${t.specs.height}`);
    }

    const last = t.sections.length - 1;
    const doorIds = new Set<string>();
    const signIds = new Set<string>();
    let pantographs = 0;
    t.sections.forEach((s, i) => {
      if (s.pantograph && ++pantographs > 1) issue(['sections', i, 'pantograph'], 'at most one pantograph per vehicle');
      if (s.nose && s.nose.length > s.length + 1e-9) {
        issue(['sections', i, 'nose'], `nose length ${s.nose.length} exceeds the section length ${s.length}`);
      }
      s.runningGear.forEach((g, k) => {
        if (Math.abs(g.x) > s.length / 2 + 1e-9) {
          issue(['sections', i, 'runningGear', k], `running gear at x=${g.x} is outside the section`);
        }
      });
      s.signs.forEach((sg, j) => {
        if (signIds.has(sg.id)) issue(['sections', i, 'signs', j], `duplicate sign id '${sg.id}'`);
        signIds.add(sg.id);
      });
      s.doors.forEach((d, j) => {
        if (doorIds.has(d.id)) issue(['sections', i, 'doors', j], `duplicate door id '${d.id}'`);
        doorIds.add(d.id);
        if (Math.abs(d.x) + d.width / 2 > s.length / 2 + 1e-9) {
          issue(['sections', i, 'doors', j], `door '${d.id}' extends outside the section`);
        }
        if (s.nose) {
          // nose is at the front of section 0 (also for a single-section vehicle), else at the rear of the last section
          const front = i === 0;
          const edge = front ? d.x + d.width / 2 : -(d.x - d.width / 2);
          if (edge > s.length / 2 - s.nose.length + 1e-9) {
            issue(['sections', i, 'doors', j], `door '${d.id}' overlaps the nose taper`);
          }
        }
      });
      if (s.nose && i !== 0 && i !== last) {
        issue(['sections', i, 'nose'], 'nose is only allowed on the first or last section');
      }
    });
  }) satisfies z.ZodType<VehicleType>;

export interface ValidationIssue {
  path: string;
  message: string;
}
