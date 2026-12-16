import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { gvb15g, sectionOffsets } from '@vs/vehicle-type';
import { buildBody, shellApertures } from '../src/body';
import { refineCrossSection } from '../src/loft';

const bodies = () => gvb15g.sections.map((_, i) => buildBody(gvb15g, i));
const bboxOf = (objs: THREE.Object3D[]) => {
  const box = new THREE.Box3();
  for (const o of objs) {
    o.updateMatrixWorld(true);
    box.union(new THREE.Box3().setFromObject(o));
  }
  return box;
};

describe('buildBody', () => {
  it('bodies span exactly specs.length', () => {
    const box = bboxOf(bodies());
    expect(box.max.x - box.min.x).toBeCloseTo(30.0, 3);
  });

  it('width and height match specs', () => {
    const box = bboxOf(bodies());
    expect(box.max.z - box.min.z).toBeCloseTo(2.4, 3);
    expect(box.max.y).toBeCloseTo(gvb15g.specs.height, 3);
  });

  it('floor top at floorHeight', () => {
    gvb15g.sections.forEach((_, i) => {
      const b = buildBody(gvb15g, i);
      const floor = b.getObjectByName(`floor_${i}`)!;
      expect(floor).toBeInstanceOf(THREE.Mesh);
      b.updateMatrixWorld(true);
      expect(new THREE.Box3().setFromObject(floor).max.y).toBeCloseTo(0.31, 3);
    });
  });

  it('nose narrows towards the front', () => {
    const b = buildBody(gvb15g, 0);
    const shell = b.getObjectByName('shell_0') as THREE.Mesh;
    const pos = shell.geometry.getAttribute('position');
    let maxX = -Infinity;
    for (let k = 0; k < pos.count; k++) maxX = Math.max(maxX, pos.getX(k));
    let minZ = Infinity, maxZ = -Infinity;
    for (let k = 0; k < pos.count; k++) {
      if (pos.getX(k) >= maxX - 0.05) {
        minZ = Math.min(minZ, pos.getZ(k));
        maxZ = Math.max(maxZ, pos.getZ(k));
      }
    }
    const last = gvb15g.sections[0].nose!.stations.at(-1)!;
    expect(maxZ - minZ).toBeLessThan(2.4 * last.widthScale + 0.01);
    expect(maxZ - minZ).toBeGreaterThan(1.0);
  });

  it('rear nose narrows at the rear extreme', () => {
    const i = gvb15g.sections.length - 1;
    const shell = buildBody(gvb15g, i).getObjectByName(`shell_${i}`) as THREE.Mesh;
    const pos = shell.geometry.getAttribute('position');
    let minX = Infinity;
    for (let k = 0; k < pos.count; k++) minX = Math.min(minX, pos.getX(k));
    let minZ = Infinity, maxZ = -Infinity;
    for (let k = 0; k < pos.count; k++) {
      if (pos.getX(k) <= minX + 0.05) {
        minZ = Math.min(minZ, pos.getZ(k));
        maxZ = Math.max(maxZ, pos.getZ(k));
      }
    }
    const last = gvb15g.sections[i].nose!.stations.at(-1)!;
    expect(maxZ - minZ).toBeLessThan(2.4 * last.widthScale + 0.01);
  });

  it('mid-nose ring z-extent matches the interpolated widthScale', () => {
    const nose = gvb15g.sections[0].nose!;
    const mid = nose.stations.find((s) => s.t === 0.5)!;
    const shell = buildBody(gvb15g, 0).getObjectByName('shell_0') as THREE.Mesh;
    const pos = shell.geometry.getAttribute('position');
    const xMid = gvb15g.sections[0].length / 2 - nose.length / 2;
    let minZ = Infinity, maxZ = -Infinity;
    for (let k = 0; k < pos.count; k++) {
      if (Math.abs(pos.getX(k) - xMid) < 1e-4) {
        minZ = Math.min(minZ, pos.getZ(k));
        maxZ = Math.max(maxZ, pos.getZ(k));
      }
    }
    expect(Number.isFinite(minZ)).toBe(true);
    expect(maxZ - minZ).toBeCloseTo(2.4 * mid.widthScale, 2);
  });

  it('underframe vertices (y <= floorHeight) keep their y at the nose extreme', () => {
    const fh = gvb15g.specs.floorHeight;
    const under = new Set(gvb15g.crossSection.map((p) => p[1]).filter((y) => y <= fh).map((y) => y.toFixed(4)));
    const shell = buildBody(gvb15g, 0).getObjectByName('shell_0') as THREE.Mesh;
    const pos = shell.geometry.getAttribute('position');
    let maxX = -Infinity;
    for (let k = 0; k < pos.count; k++) maxX = Math.max(maxX, pos.getX(k));
    let n = 0;
    for (let k = 0; k < pos.count; k++) {
      if (Math.abs(pos.getX(k) - maxX) < 1e-6 && pos.getY(k) <= fh) {
        expect(under.has(pos.getY(k).toFixed(4))).toBe(true);
        n++;
      }
    }
    expect(n).toBeGreaterThan(0);
  });

  it('floor stays inside the shell in nose sections', () => {
    const { floorHeight } = gvb15g.specs;
    for (const i of [0, gvb15g.sections.length - 1]) {
      // the loft refines the cross-section at the door aperture heights
      const cs = refineCrossSection(gvb15g.crossSection, shellApertures(gvb15g, i).flatMap((a) => [a.y0, a.y1]));
      const m = 2 * cs.length - 2; // closed ring size (both centreline points appear once); right half (bottom -> roof) is the first cs.length vertices
      const b = buildBody(gvb15g, i);
      const floor = (b.getObjectByName(`floor_${i}`) as THREE.Mesh).geometry.getAttribute('position');
      const shell = (b.getObjectByName(`shell_${i}`) as THREE.Mesh).geometry.getAttribute('position');
      const rings = Math.floor((shell.count - 2 * (m + 1)) / m);
      // wall half-width of ring r at height y (right half polyline)
      const wallAt = (r: number, y: number): number => {
        for (let k = 0; k < cs.length - 1; k++) {
          const a = r * m + k, c = r * m + k + 1;
          const ya = shell.getY(a), yc = shell.getY(c);
          if (y >= ya && y <= yc && yc > ya) return shell.getZ(a) + ((shell.getZ(c) - shell.getZ(a)) * (y - ya)) / (yc - ya);
        }
        return Infinity;
      };
      for (let k = 0; k < floor.count; k++) {
        let best = 0;
        for (let r = 1; r < rings; r++) {
          if (Math.abs(shell.getX(r * m) - floor.getX(k)) < Math.abs(shell.getX(best * m) - floor.getX(k))) best = r;
        }
        const slack = 0.02; // ring spacing vs. taper
        for (const y of [floorHeight - 0.05, floorHeight]) {
          expect(Math.abs(floor.getZ(k))).toBeLessThan(wallAt(best, y) + slack);
        }
      }
    }
  });

  it('body origin at centre, top of rail', () => {
    const offs = sectionOffsets(gvb15g);
    bodies().forEach((b, i) => {
      expect(b.name).toBe(`body_${i}`);
      expect(b.position.y).toBe(0);
      expect(b.position.x).toBe(offs[i]);
      expect(b.getObjectByName(`shell_${i}`)).toBeInstanceOf(THREE.Mesh);
    });
  });

  it('shell normals point outwards on the side walls', () => {
    const shell = buildBody(gvb15g, 1).getObjectByName('shell_1') as THREE.Mesh;
    const pos = shell.geometry.getAttribute('position');
    const nor = shell.geometry.getAttribute('normal');
    let checked = 0;
    for (let k = 0; k < pos.count; k++) {
      if (Math.abs(pos.getZ(k)) > 1.19 && pos.getY(k) > 1 && pos.getY(k) < 2.5 && Math.abs(nor.getZ(k)) > 0.5) {
        expect(Math.sign(nor.getZ(k))).toBe(Math.sign(pos.getZ(k)));
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(0);
  });
});
