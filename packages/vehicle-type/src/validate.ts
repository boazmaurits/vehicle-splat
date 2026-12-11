import { VehicleTypeSchema, type VehicleType, type ValidationIssue } from './schema';

export function validateType(
  t: unknown,
): { ok: true; type: VehicleType } | { ok: false; issues: ValidationIssue[] } {
  const r = VehicleTypeSchema.safeParse(t);
  if (r.success) return { ok: true, type: r.data as VehicleType };
  return {
    ok: false,
    issues: r.error.issues.map((i) => ({ path: i.path.map(String).join('.'), message: i.message })),
  };
}

/** Vehicle-frame x of each section's centre at rest (+X forward; front extreme at +L/2). */
export function sectionOffsets(t: VehicleType): number[] {
  const out: number[] = [];
  let front = t.specs.length / 2;
  for (const s of t.sections) {
    out.push(front - s.length / 2);
    front -= s.length + t.jointGap;
  }
  return out;
}
