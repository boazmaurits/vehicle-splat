import { presets, type VehicleType } from '@vs/vehicle-type';

export interface VehicleOption {
  source: 'preset' | 'stored';
  id: string;
  label: string;
  type: VehicleType;
}

/** Presets first, then browser-stored types; a stored type sharing a preset's id is suffixed "(in browser)". */
export function listVehicleOptions(stored: VehicleType[]): VehicleOption[] {
  const presetIds = new Set(presets.map((p) => p.id));
  return [
    ...presets.map((t) => ({ source: 'preset' as const, id: t.id, label: t.name, type: t })),
    ...stored.map((t) => ({ source: 'stored' as const, id: t.id, label: presetIds.has(t.id) ? `${t.name} (in browser)` : t.name, type: t })),
  ];
}
