// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { unzipSync, strFromU8 } from 'fflate';
import { gvb15g } from '@vs/vehicle-type';
import { buildExportZip } from '../src/exportZip';

describe('buildExportZip', () => {
  it('export zip contains glb and json', async () => {
    const files = unzipSync(await buildExportZip(gvb15g));
    expect(Object.keys(files).sort()).toEqual([`${gvb15g.id}/vehicle.glb`, `${gvb15g.id}/vehicle.json`]);
    expect(JSON.parse(strFromU8(files[`${gvb15g.id}/vehicle.json`])).mode).toBe('rig');
    expect(files[`${gvb15g.id}/vehicle.glb`].byteLength).toBeGreaterThan(1000);
  });
});
