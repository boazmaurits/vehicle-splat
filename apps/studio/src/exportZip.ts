import { zipSync, strToU8 } from 'fflate';
import type { VehicleType } from '@vs/vehicle-type';
import { buildRig, exportGlb, vehicleJson } from '@vs/rig-builder';

/** Zip with `{typeId}/vehicle.glb` and `{typeId}/vehicle.json` (rig mode; `splats/` arrives in a later plan). */
export async function buildExportZip(type: VehicleType): Promise<Uint8Array> {
  const glb = new Uint8Array(await exportGlb(buildRig(type)));
  const json = strToU8(JSON.stringify(vehicleJson(type, 'rig'), null, 2));
  return zipSync({ [`${type.id}/vehicle.glb`]: glb, [`${type.id}/vehicle.json`]: json });
}
