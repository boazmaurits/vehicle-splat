import { z } from 'zod';
import { DETAIL_TOL, IdS, VehicleDetailS, type EndSilhouette, type VehicleDetail } from './detail';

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
  /** frozen detail-shape data in end-local coordinates (see detail.ts) */
  detail?: VehicleDetail;
}

/**
 * d where the end region at `end` of section i starts: the silhouette start (front on section 0, rear on the last
 * section, so a single-section vehicle has both), else the nose length (a nose is at the front of section 0, else at
 * the rear); undefined if none. `end` defaults to the front for section 0, else the rear.
 */
export function endRegionStart(type: VehicleType, i: number, end: 'front' | 'rear' = i === 0 ? 'front' : 'rear'): number | undefined {
  const sil = type.detail?.silhouette;
  const last = type.sections.length - 1;
  if (sil) {
    if (end === 'front') return i === 0 ? sil.front.start : undefined;
    return i === last ? (sil.rear ?? sil.front).start : undefined;
  }
  return end === (i === 0 ? 'front' : 'rear') ? type.sections[i]?.nose?.length : undefined;
}

/** The ends of section i that have an end region: silhouette ends (both on a single section), else its nose end. */
export function regionEnds(type: VehicleType, i: number): ('front' | 'rear')[] {
  const last = type.sections.length - 1;
  if (type.detail?.silhouette) return [...(i === 0 ? ['front' as const] : []), ...(i === last ? ['rear' as const] : [])];
  return type.sections[i]?.nose ? [i === 0 ? 'front' : 'rear'] : [];
}

const ascending = (pts: number[]) => pts.every((v, k) => k === 0 || v >= pts[k - 1]);

/** Half-width of the right-half outline at height y (largest z over the segments spanning y). */
function halfWidthAt(outline: Vec2[], y: number): number | undefined {
  let best: number | undefined;
  for (let k = 1; k < outline.length; k++) {
    const [z0, y0] = outline[k - 1];
    const [z1, y1] = outline[k];
    if (y < Math.min(y0, y1) - 1e-12 || y > Math.max(y0, y1) + 1e-12) continue;
    const zz = y1 === y0 ? Math.max(z0, z1) : z0 + ((z1 - z0) * (y - y0)) / (y1 - y0);
    if (best === undefined || zz > best) best = zz;
  }
  return best;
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
    detail: VehicleDetailS.optional(),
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
        for (const end of regionEnds(t as VehicleType, i)) {
          const regionStart = endRegionStart(t as VehicleType, i, end);
          if (regionStart === undefined) continue;
          const edge = end === 'front' ? d.x + d.width / 2 : -(d.x - d.width / 2);
          if (edge > s.length / 2 - regionStart + 1e-9) {
            issue(['sections', i, 'doors', j], `door '${d.id}' overlaps the ${t.detail?.silhouette ? 'end region' : 'nose taper'}`);
          }
        }
      });
      if (s.nose && i !== 0 && i !== last) {
        issue(['sections', i, 'nose'], 'nose is only allowed on the first or last section');
      }
    });

    if (t.detail) checkDetail(t as VehicleType, issue);
  }) satisfies z.ZodType<VehicleType>;

type IssueFn = (path: (string | number)[], message: string) => void;

function checkDetail(t: VehicleType, issue: IssueFn): void {
  const detail = t.detail!;
  const { width, height } = t.specs;
  const last = t.sections.length - 1;
  const halfW = width / 2;

  const checkPoint = (path: (string | number)[], endLen: number, d: number | undefined, y: number | undefined, zz: number | undefined) => {
    if (d !== undefined && (d < -DETAIL_TOL || d > endLen + DETAIL_TOL)) issue(path, `d=${d} is outside the end section (length ${endLen})`);
    if (zz !== undefined && zz > halfW + DETAIL_TOL) issue(path, `z=${zz} exceeds specs.width/2 ${halfW}`);
    if (zz !== undefined && zz < -DETAIL_TOL) issue(path, `z=${zz} must be >= 0`);
    if (y !== undefined && (y < -DETAIL_TOL || y > height + DETAIL_TOL)) issue(path, `y=${y} exceeds specs.height ${height} or is below 0`);
  };

  // one section carries both end regions: they may meet but not overlap
  const sil = detail.silhouette;
  if (sil && last === 0) {
    const front = sil.front.start, rear = (sil.rear ?? sil.front).start, len = t.sections[0].length;
    if (front + rear > len + DETAIL_TOL) {
      issue(['detail', 'silhouette'], `the front end region (${front} m) and the rear end region (${rear} m) overlap: together they exceed the single section's length of ${len} m`);
    }
  }

  const ends: ['front' | 'rear', EndSilhouette | undefined][] = [
    ['front', detail.silhouette?.front],
    ['rear', detail.silhouette?.rear],
  ];
  for (const [end, sil] of ends) {
    if (!sil) continue;
    const base = ['detail', 'silhouette', end];
    const endLen = t.sections[end === 'front' ? 0 : last].length;
    if (sil.start > endLen + DETAIL_TOL) issue([...base, 'start'], `start ${sil.start} exceeds the end section length ${endLen}`);

    // side and plan curves run over the whole end region, d = 0 .. start
    const checkExtent = (path: (string | number)[], name: string, pts: Vec2[]) => {
      const d0 = pts[0]?.[0], d1 = pts[pts.length - 1]?.[0];
      if (d0 !== undefined && Math.abs(d0) > DETAIL_TOL) issue(path, `${name} must start at d = 0 (starts at d=${d0})`);
      if (d1 !== undefined && Math.abs(d1 - sil.start) > DETAIL_TOL) issue(path, `${name} must end at d = start ${sil.start} (ends at d=${d1})`);
    };
    const lists: [string, Vec2[]][] = [['sideTop', sil.sideTop], ['sideBottom', sil.sideBottom]];
    for (const [name, pts] of lists) {
      if (!ascending(pts.map((p) => p[0]))) issue([...base, name], `${name} d values must be ascending`);
      checkExtent([...base, name], name, pts);
      pts.forEach(([d, y], k) => checkPoint([...base, name, k], endLen, d, y, undefined));
    }
    sil.plan.forEach((pl, k) => {
      if (!ascending(pl.half.map((p) => p[0]))) issue([...base, 'plan', k], 'plan d values must be ascending');
      checkExtent([...base, 'plan', k], 'plan half', pl.half);
      checkPoint([...base, 'plan', k, 'y'], endLen, undefined, pl.y, undefined);
      pl.half.forEach(([d, hw], m) => checkPoint([...base, 'plan', k, 'half', m], endLen, d, undefined, hw));
    });
    // (z, y) outlines run from the centre plane back to it, so the mirrored ring closes without a step
    const checkCentred = (path: (string | number)[], name: string, pts: Vec2[]) => {
      const z0 = pts[0]?.[0], z1 = pts[pts.length - 1]?.[0];
      if (z0 !== undefined && Math.abs(z0) > DETAIL_TOL) issue(path, `${name} must start at z = 0 (starts at z=${z0})`);
      if (z1 !== undefined && Math.abs(z1) > DETAIL_TOL) issue(path, `${name} must end at z = 0 (ends at z=${z1})`);
    };
    checkCentred([...base, 'endOutline'], 'endOutline', sil.endOutline);
    sil.endOutline.forEach(([zz, y], k) => checkPoint([...base, 'endOutline', k], endLen, undefined, y, zz));
    if (!ascending(sil.sections.map((x) => x.d))) issue([...base, 'sections'], 'section d values must be ascending');
    sil.sections.forEach((x, k) => {
      if (x.d <= 0 || x.d >= sil.start) issue([...base, 'sections', k], `section d=${x.d} must be between 0 and start ${sil.start}`);
      checkCentred([...base, 'sections', k, 'outline'], 'section outline', x.outline);
      x.outline.forEach(([zz, y], m) => checkPoint([...base, 'sections', k, 'outline', m], endLen, undefined, y, zz));
    });

    // the silhouette must meet the cross-section at start
    const ys = t.crossSection.map((p) => p[1]);
    const top = sil.sideTop[sil.sideTop.length - 1];
    const bottom = sil.sideBottom[sil.sideBottom.length - 1];
    if (top && Math.abs(top[1] - Math.max(...ys)) > DETAIL_TOL) {
      issue([...base, 'sideTop'], `sideTop ends at y=${top[1]}, which does not meet the cross-section roof ${Math.max(...ys)}`);
    }
    if (bottom && Math.abs(bottom[1] - Math.min(...ys)) > DETAIL_TOL) {
      issue([...base, 'sideBottom'], `sideBottom ends at y=${bottom[1]}, which does not meet the cross-section bottom ${Math.min(...ys)}`);
    }
    sil.plan.forEach((pl, k) => {
      const end = pl.half[pl.half.length - 1];
      const hw = halfWidthAt(t.crossSection, pl.y);
      if (!end) return;
      if (hw === undefined) issue([...base, 'plan', k], `plan height y=${pl.y} is outside the cross-section`);
      else if (Math.abs(end[1] - hw) > DETAIL_TOL) {
        issue([...base, 'plan', k], `plan half-width ${end[1]} at y=${pl.y} does not meet the cross-section half-width ${hw}`);
      }
    });
  }

  const partIds = new Set<string>();
  detail.parts.forEach((p, k) => {
    const base = ['detail', 'parts', k];
    if (partIds.has(p.id)) issue([...base, 'id'], `duplicate part id '${p.id}'`);
    if (p.id.endsWith('_rear')) issue([...base, 'id'], `part id '${p.id}' may not end in '_rear': rear copies are named part_{id}_rear`);
    partIds.add(p.id);
    const endLen = t.sections[p.end === 'front' ? 0 : last].length;
    if (p.kind !== 'frontPanel') {
      p.profile.pts.forEach(([d, y], m) => checkPoint([...base, 'profile', 'pts', m], endLen, d, y, undefined));
      p.profile.sharp.forEach((v, m) => {
        if (v >= p.profile.pts.length) issue([...base, 'profile', 'sharp', m], `sharp index ${v} is outside the profile`);
      });
      const z0 = p.path[0]?.[1];
      if (z0 !== undefined && Math.abs(z0) > DETAIL_TOL) issue([...base, 'path'], `path must start at z = 0 (starts at z=${z0})`);
      p.path.forEach(([d, zz], m) => checkPoint([...base, 'path', m], endLen, d, undefined, zz));
    } else {
      p.curves.forEach((c, m) => {
        const z0 = c.pts[0]?.[2];
        if (z0 !== undefined && Math.abs(z0) > DETAIL_TOL) issue([...base, 'curves', m], `curve must start at z = 0 (starts at z=${z0})`);
        c.pts.forEach(([d, y, zz], n) => checkPoint([...base, 'curves', m, 'pts', n], endLen, d, y, zz));
      });
    }
  });
}

export interface ValidationIssue {
  path: string;
  message: string;
}
