// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { gvb15g } from '@vs/vehicle-type';
import { buildRig, exportGlb, vehicleJson } from '@vs/rig-builder';
import { loadVehicle } from '../src';
import { nearWallHits } from './doorRays';

const mockFetch = (files: Record<string, () => Response>) =>
  (async (url: string) => (files[url] ? files[url]() : new Response('nope', { status: 404 }))) as unknown as typeof fetch;

async function loadFixture(type = gvb15g) {
  const glb = await exportGlb(buildRig(type));
  const fetch = mockFetch({
    'http://x/v/vehicle.json': () => Response.json(vehicleJson(type, 'rig')),
    'http://x/v/vehicle.glb': () => new Response(glb),
  });
  return loadVehicle('http://x/v', { fetch });
}

describe('loadVehicle', () => {
  it('rejects invalid vehicle.json', async () => {
    const bad = vehicleJson({ ...gvb15g, specs: { ...gvb15g.specs, length: 31 } }, 'rig');
    const fetch = mockFetch({ 'http://x/v/vehicle.json': () => Response.json(bad) });
    await expect(loadVehicle('http://x/v/', { fetch })).rejects.toThrow(/sections/);
  });

  it('rejects on HTTP error with the URL', async () => {
    await expect(loadVehicle('http://x/v', { fetch: mockFetch({}) })).rejects.toThrow('http://x/v/vehicle.json');
  });

  it('returns working vehicle', async () => {
    const glb = await exportGlb(buildRig(gvb15g));
    const fetch = mockFetch({
      'http://x/v/vehicle.json': () => Response.json(vehicleJson(gvb15g, 'rig')),
      'http://x/v/vehicle.glb': () => new Response(glb),
    });
    const v = await loadVehicle('http://x/v', { fetch });
    expect(v.bodyCount).toBe(5);
    expect(() => v.setDoor('R1', 1)).not.toThrow();
  });

  it('glb path: sign and fleet materials get their polygonOffset back', async () => {
    const v = await loadFixture();
    for (const name of ['sign_front', 'sign_side_R', 'sign_rear', 'fleet_0', 'fleet_1']) {
      const m = (v.object3d.getObjectByName(name) as THREE.Mesh).material as THREE.MeshStandardMaterial;
      expect(m.polygonOffset, name).toBe(true);
      expect(m.polygonOffsetFactor, name).toBeLessThan(0);
      expect(m.polygonOffsetUnits, name).toBeLessThan(0);
    }
  });

  it('glb path: an open door shows the interior through the shell aperture', async () => {
    const v = await loadFixture();
    expect(nearWallHits(v, 'R3', false)).toEqual([]);
    v.setDoor('R3', 1);
    expect(nearWallHits(v, 'R3', true)).toEqual([]);
  });
});
