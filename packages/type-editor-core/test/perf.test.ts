import { describe, expect, it } from 'vitest';
import type * as THREE from 'three';
import { buildRig } from '@vs/rig-builder';
import { gvb15g } from '@vs/vehicle-type';
import { draftToType } from '../src/derive';
import { detailReducer, newDetailDraft, type StageId } from '../src/detailDraft';
import { solveBumper, solveFrontPanel, solveSilhouette } from '../src/detailSolve';
import type { FrontCalib, SideCalib } from '../src/draft';
import { draftFromType } from '../src/inverse';
import { clicksFor, photos, type Clicks } from './fixtures/synthetic-front';

const SIDE: SideCalib = { front: [52, 966], rear: [2530, 966], rail: [[400, 966], [2100, 966]] };
const FRONT: FrontCalib = { left: [200, 1000], right: [1400, 1000], rail: [[200, 1000], [1400, 1000]] };
/** Full derive of the detailed type (silhouette, bumper, panel and hood) built from hand-like clicks (R19). */
const BUDGET_MS = 1500;

/** Every click moved by a deterministic ±0.5 px, as hand tracing is: no traced vertex is exactly collinear. */
function jittered(c: Clicks): Clicks {
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5;
  return { ...c, curves: c.curves.map((cv) => ({ ...cv, points: cv.points.map((p) => ({ obs: p.obs.map((o) => ({ ...o, px: [o.px[0] + rnd(), o.px[1] + rnd()] as [number, number] })) })) })) };
}

describe('performance budget (R19)', () => {
  it(`a full derive of a hand-traced front takes under ${BUDGET_MS} ms`, () => {
    const d = draftFromType(gvb15g, SIDE, FRONT, { side: { key: 's', width: 2576, height: 1200, name: 'side.png' } });
    d.detail = { ...newDetailDraft(gvb15g), photos: photos() };
    const trace = (s: StageId, c: Clicks) => {
      for (const curve of c.curves) d.detail = detailReducer(d.detail!, { type: 'setCurve', stage: s, curve });
      for (const [key, value] of Object.entries(c.params)) d.detail = detailReducer(d.detail!, { type: 'setParam', stage: s, key, value });
    };
    trace('silhouette', jittered(clicksFor('silhouette')));
    const sil = solveSilhouette(d, draftToType(d).type);
    if (!sil.ok) throw new Error(sil.errors.join('; '));
    d.detail = detailReducer(d.detail!, { type: 'freeze', stage: 'silhouette', frozen: { silhouette: sil.value } });
    trace('bumper', jittered(clicksFor('bumper')));
    const b = solveBumper(d, draftToType(d).type);
    if (!b.ok) throw new Error(b.errors.join('; '));
    d.detail = detailReducer(d.detail!, { type: 'freeze', stage: 'bumper', frozen: { parts: [b.value] } });
    trace('frontPanel', jittered(clicksFor('frontPanel')));
    const p = solveFrontPanel(d, draftToType(d).type);
    if (!p.ok) throw new Error(p.errors.join('; '));
    d.detail = detailReducer(d.detail!, { type: 'freeze', stage: 'frontPanel', frozen: { parts: [p.value.panel, p.value.hood!] } });

    // best of 3: the suite runs test files in parallel, and the budget is for this machine, not for its contention
    let ms = Infinity;
    let r = draftToType(d);
    for (let k = 0; k < 3; k++) {
      const t0 = performance.now();
      r = draftToType(d);
      ms = Math.min(ms, performance.now() - t0);
    }
    expect(r.ok).toBe(true);
    const verts = (buildRig(r.type).getObjectByName('shell_0') as THREE.Mesh).geometry.getAttribute('position').count;
    console.info(`R19 full derive ${ms.toFixed(0)} ms, shell_0 ${verts} vertices`);
    expect(ms).toBeLessThan(BUDGET_MS);
  }, 60_000);
});
