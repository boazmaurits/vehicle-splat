import type { VehicleType } from '@vs/vehicle-type';

/** Run a build step on a type; a throw becomes an error message (so a bad stored type cannot blank Preview). */
export function safeBuild<T>(type: VehicleType, build: (t: VehicleType) => T): { value: T } | { error: string } {
  try {
    return { value: build(type) };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}
