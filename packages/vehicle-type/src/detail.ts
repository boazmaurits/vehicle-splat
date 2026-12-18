import { z } from 'zod';
import type { Vec2, Vec3 } from './schema';

/** Tolerance (1 mm) for detail data against the specs and for the silhouette meeting the cross-section. */
export const DETAIL_TOL = 0.001;

const num = z.number().finite();
const Vec2S = z.tuple([num, num]);
const Vec3S = z.tuple([num, num, num]);
/**
 * Ids that end up in node names (door_{id}, sign_{id}, part_{id}). glTF loaders sanitise other characters (spaces, '.',
 * ':', '/', brackets), which would break name lookups after a glb roundtrip, and splat files key on these names.
 */
export const IdS = z
  .string()
  .min(1)
  .regex(/^[A-Za-z0-9_-]+$/, { message: 'id may only contain letters A-Z a-z, digits 0-9, "_" and "-" (it is used in node names)' });

/** All coordinates are end-local: d = distance inward from the vehicle extreme, y = height, z >= 0 right half. */
export interface EndSilhouette {
  /** d where the end region begins (0 < start <= end section length) */
  start: number;
  /** (d, y), d ascending from 0 to start, centre plane */
  sideTop: Vec2[];
  sideBottom: Vec2[];
  /** per height y: (d, halfWidth), d ascending 0..start */
  plan: { y: number; half: Vec2[] }[];
  /** (z, y) half outline at d = 0, bottom centre -> roof centre */
  endOutline: Vec2[];
  /** optional intermediate (z, y) half outlines, 0 < d < start */
  sections: { d: number; outline: Vec2[] }[];
}
/** rear absent = mirror of front */
export interface DetailSilhouette {
  front: EndSilhouette;
  rear?: EndSilhouette;
}
export interface SweepPartDef {
  id: string;
  /** a bumper snaps to the silhouette at freeze; a hood overhangs it */
  kind: 'bumper' | 'hood';
  end: 'front' | 'rear';
  rearCopy: boolean;
  /** closed (d, y) shape in the centre plane, sharp = vertex indices */
  profile: { pts: Vec2[]; sharp: number[] };
  /** (d, z) from z = 0 outward */
  path: Vec2[];
}
export interface PatchPartDef {
  id: string;
  kind: 'frontPanel';
  end: 'front' | 'rear';
  rearCopy: boolean;
  /** (d, y, z) curves, z from 0 outward, ordered bottom -> top */
  curves: { pts: Vec3[]; sharp: boolean }[];
  thickness: number;
}
export type DetailPartDef = SweepPartDef | PatchPartDef;
export interface VehicleDetail {
  silhouette?: DetailSilhouette;
  parts: DetailPartDef[];
}

const EndS = z.enum(['front', 'rear']);
const EndSilhouetteS = z.object({
  start: z.number().finite().positive(),
  sideTop: z.array(Vec2S).min(2),
  sideBottom: z.array(Vec2S).min(2),
  plan: z.array(z.object({ y: num, half: z.array(Vec2S).min(2) })),
  endOutline: z.array(Vec2S).min(2),
  sections: z.array(z.object({ d: num, outline: z.array(Vec2S).min(2) })),
});
const SweepPartS = z.object({
  id: IdS,
  kind: z.enum(['bumper', 'hood']),
  end: EndS,
  rearCopy: z.boolean(),
  profile: z.object({ pts: z.array(Vec2S).min(3), sharp: z.array(z.number().int().nonnegative()) }),
  path: z.array(Vec2S).min(2),
});
const PatchPartS = z.object({
  id: IdS,
  kind: z.literal('frontPanel'),
  end: EndS,
  rearCopy: z.boolean(),
  curves: z.array(z.object({ pts: z.array(Vec3S).min(2), sharp: z.boolean() })).min(2),
  thickness: z.number().finite().positive(),
});

export const VehicleDetailS = z.object({
  silhouette: z.object({ front: EndSilhouetteS, rear: EndSilhouetteS.optional() }).optional(),
  parts: z.array(z.discriminatedUnion('kind', [SweepPartS, PatchPartS])),
}) satisfies z.ZodType<VehicleDetail>;
