import { describe, it, expect } from 'vitest';
import { gvb15g } from '@vs/vehicle-type';
import { buildRig } from '@vs/rig-builder';
import * as THREE from 'three';
import { createVehicle } from '../src';
import { rasterizeDestination, ROUTE_BLOCK_COLS } from '../src/dotmatrix';

const lit = (a: Uint8Array) => a.reduce((s, v) => s + v, 0);

function mockCanvasFactory() {
  const calls: string[] = [];
  const canvases: { width: number; height: number; getContext: () => unknown }[] = [];
  const ctx = new Proxy({} as Record<string, unknown>, {
    get: (t, k: string) => (k in t ? t[k] : (...args: unknown[]) => void calls.push(`${k}(${args.join(',')})`)),
    set: (t, k: string, v) => ((t[k] = v), true),
  });
  const create = () => {
    const c = { width: 0, height: 0, getContext: () => ctx };
    canvases.push(c);
    return c as unknown as HTMLCanvasElement;
  };
  return { create, calls, canvases };
}

describe('rasterizeDestination', () => {
  it('lights dots for "25 Amstelveen Westwijk"', () => {
    const d = rasterizeDestination({ route: '25', lines: ['Amstelveen', 'Westwijk'] }, 84, 16);
    expect(d.length).toBe(84 * 16);
    expect(lit(d)).toBeGreaterThan(0);
    let left = 0;
    for (let y = 0; y < 16; y++) for (let x = 0; x < ROUTE_BLOCK_COLS; x++) left += d[y * 84 + x];
    expect(left).toBeGreaterThan(0);
  });

  it('overflow truncates whole glyphs: nothing lit past the last glyph that fits', () => {
    // 'W' is 5 wide with its first column lit; condensed (spacing 0) 4 fit in 22 columns, the 5th would start at 20.
    const cols = 22, rows = 7;
    const d = rasterizeDestination({ lines: ['WWWWWWWWWW'] }, cols, rows);
    let lastLit = -1;
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) if (d[y * cols + x]) lastLit = Math.max(lastLit, x);
    expect(lastLit).toBe(19); // a clipped 5th glyph would light column 20
    expect(d).toEqual(rasterizeDestination({ lines: ['WWWW'] }, cols, rows));
  });

  it('handles overflow, accents and empty', () => {
    const cols = 84, rows = 16;
    const d = rasterizeDestination({ route: '25', lines: ['Café Ünterbaan Extremely Long Destination Name'] }, cols, rows);
    expect(d.length).toBe(cols * rows);
    expect(lit(d)).toBeGreaterThan(0);
    // truncation happened: the same line on a sign wide enough for all of it lights more dots
    const wide = rasterizeDestination({ route: '25', lines: ['Café Ünterbaan Extremely Long Destination Name'] }, 400, rows);
    expect(lit(d)).toBeLessThan(lit(wide));
    expect(lit(rasterizeDestination({ lines: [] }, cols, rows))).toBe(0);
    // accents fold to ASCII
    expect(rasterizeDestination({ lines: ['é'] }, cols, rows)).toEqual(rasterizeDestination({ lines: ['e'] }, cols, rows));
  });
});

describe('Vehicle signs', () => {
  const make = () => {
    const m = mockCanvasFactory();
    return { m, v: createVehicle(buildRig(gvb15g), gvb15g, { createCanvas: m.create }) };
  };

  it('setFleetNumber clears previous value', () => {
    const { m, v } = make();
    v.setFleetNumber('13');
    const clear = m.calls.findIndex((c) => c.startsWith('clearRect'));
    const text = m.calls.findIndex((c) => c.startsWith('fillText(13'));
    expect(clear).toBeGreaterThanOrEqual(0);
    expect(text).toBeGreaterThan(clear);
    const mesh = v.object3d.getObjectByName('fleet_0') as THREE.Mesh;
    const mat = mesh.material as THREE.MeshStandardMaterial;
    expect(mat.map).toBeInstanceOf(THREE.CanvasTexture);
    expect(mat.transparent).toBe(true);
    const ver = mat.map!.version;
    v.setFleetNumber('14');
    expect(mat.map!.version).toBeGreaterThan(ver);
  });

  it('setDestination renders amber dots to the sign material', () => {
    const { m, v } = make();
    v.setDestination({ route: '25', lines: ['Amstelveen'] }, 'front');
    const mat = (v.object3d.getObjectByName('sign_front') as THREE.Mesh).material as THREE.MeshStandardMaterial;
    expect(mat.map).toBe(mat.emissiveMap);
    expect(mat.map).not.toBeNull();
    expect(m.canvases[0].width).toBe(112 * 8);
    expect(m.canvases[0].height).toBe(16 * 8);
    expect(m.calls.some((c) => c.startsWith('arc('))).toBe(true);
  });

  it('setDestination without signId updates all destination signs', () => {
    const { m, v } = make();
    v.setDestination({ lines: ['X'] });
    expect(m.canvases.length).toBeGreaterThan(1);
  });

  it('setDestination with unknown signId throws', () => {
    const { v } = make();
    expect(() => v.setDestination({ lines: ['X'] }, 'nope')).toThrow();
  });

  it('signBacklight drives the destination-sign glow (default lit), before or after the first destination', () => {
    const { v } = make();
    const mat = (id: string) => (v.object3d.getObjectByName(id) as THREE.Mesh).material as THREE.MeshStandardMaterial;
    v.setDestination({ lines: ['X'] });
    expect(mat('sign_front').emissiveIntensity).toBe(1);
    v.setLight('signBacklight', false);
    for (const id of ['sign_front', 'sign_side_L', 'sign_rear']) expect(mat(id).emissiveIntensity).toBeCloseTo(0.05);
    v.setLight('signBacklight', true, 2);
    expect(mat('sign_front').emissiveIntensity).toBe(2);
    v.setLight('signBacklight', true);
    expect(mat('sign_front').emissiveIntensity).toBe(1);
    // off before the first destination is drawn stays off
    const { v: w } = make();
    w.setLight('signBacklight', false);
    w.setDestination({ lines: ['X'] });
    expect(((w.object3d.getObjectByName('sign_front') as THREE.Mesh).material as THREE.MeshStandardMaterial).emissiveIntensity).toBeCloseTo(0.05);
    // the fleet number is not backlit
    v.setFleetNumber('1');
    expect(mat('fleet_0').emissiveIntensity).not.toBe(2);
  });

  it('constructing without createCanvas does not touch document', () => {
    expect(() => createVehicle(buildRig(gvb15g), gvb15g)).not.toThrow();
  });
});
