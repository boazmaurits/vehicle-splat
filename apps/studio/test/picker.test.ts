import { describe, it, expect } from 'vitest';
import { presets, type VehicleType } from '@vs/vehicle-type';
import { listVehicleOptions } from '../src/preview/vehicleOptions';

describe('listVehicleOptions', () => {
  it('puts presets first and labels stored duplicates', () => {
    const dup: VehicleType = { ...presets[0], name: 'My edit' };
    const other: VehicleType = { ...presets[0], id: 'custom-1', name: 'Custom' };
    const opts = listVehicleOptions([other, dup]);
    expect(opts.slice(0, presets.length).map((o) => o.type)).toEqual(presets);
    expect(opts[0].label).toBe(presets[0].name);
    expect(opts).toHaveLength(presets.length + 2);
    expect(opts[presets.length]).toMatchObject({ id: 'custom-1', label: 'Custom', type: other });
    const d = opts[presets.length + 1];
    expect(d.id).toBe(presets[0].id);
    expect(d.label).toBe('My edit (in browser)');
    expect(d.type).toBe(dup);
  });
  it('returns just the presets for an empty stored list', () => {
    expect(listVehicleOptions([]).map((o) => o.id)).toEqual(presets.map((p) => p.id));
  });
});

describe('option source', () => {
  it('tags presets and stored types', () => {
    const o = listVehicleOptions([{ ...presets[0], id: 'x', name: 'X' }]);
    expect(o.map((v) => v.source)).toEqual([...presets.map(() => 'preset'), 'stored']);
  });
});
