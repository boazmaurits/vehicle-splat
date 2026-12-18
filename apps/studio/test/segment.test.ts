// @vitest-environment jsdom
import { createElement, act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import type { Px } from '@vs/type-editor-core';
import { contourSection, maskContour, simplify } from '../src/detail/segment';
import { useSegmenter, type SegmenterState } from '../src/detail/useSegmenter';

function rectMask(w: number, h: number, rects: [number, number, number, number][]): Uint8Array {
  const m = new Uint8Array(w * h);
  for (const [x0, y0, x1, y1] of rects) for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) m[y * w + x] = 1;
  return m;
}
const sorted = (pts: Px[]) => pts.map(p => `${p[0]},${p[1]}`).sort();

describe('segment: contour', () => {
  it('contour of a filled rectangle mask is its 4 corners after simplify', () => {
    const c = simplify(maskContour(rectMask(20, 15, [[3, 2, 13, 9]]), 20, 15), 0.5);
    expect(sorted(c)).toEqual(sorted([[3, 2], [13, 2], [13, 9], [3, 9]]));
  });
  it('contour picks the largest region', () => {
    const c = simplify(maskContour(rectMask(30, 20, [[1, 1, 4, 4], [10, 5, 25, 18]]), 30, 20), 0.5);
    expect(sorted(c)).toEqual(sorted([[10, 5], [25, 5], [25, 18], [10, 18]]));
  });
  it('contour ignores holes (outer contour only)', () => {
    const c = simplify(maskContour(rectMask(20, 20, [[2, 2, 18, 18]]).map((v, i) => (i % 20 >= 8 && i % 20 < 12 && i >= 160 && i < 240 ? 0 : v)), 20, 20), 0.5);
    expect(sorted(c)).toEqual(sorted([[2, 2], [18, 2], [18, 18], [2, 18]]));
  });
  it('empty mask gives an empty contour', () => {
    expect(maskContour(new Uint8Array(9), 3, 3)).toEqual([]);
  });
});

describe('segment: contourSection', () => {
  const sq: Px[] = [[0, 0], [10, 0], [10, 10], [0, 10]];
  it('contourSection returns the short and long arcs', () => {
    // a near (0,0), b near (10,0): short arc is the top edge, long arc goes round the other three sides
    expect(contourSection(sq, [0.5, -0.5], [9.5, 0.2], false)).toEqual([[0, 0], [10, 0]]);
    expect(contourSection(sq, [0.5, -0.5], [9.5, 0.2], true)).toEqual([[0, 0], [0, 10], [10, 10], [10, 0]]);
  });
  it('same nearest vertex gives a single point', () => {
    expect(contourSection(sq, [0, 0], [0.1, 0.1], false)).toEqual([[0, 0]]);
  });
});

type Listener = (e: { data: unknown }) => void;
class FakeWorker {
  listeners: Listener[] = [];
  errListeners: (() => void)[] = [];
  constructor(private script: (msg: any, w: FakeWorker) => void) {}
  addEventListener(t: string, l: any) { (t === 'message' ? this.listeners : this.errListeners).push(l); }
  removeEventListener(t: string, l: any) { const a = t === 'message' ? this.listeners : this.errListeners; const i = a.indexOf(l); if (i >= 0) a.splice(i, 1); }
  postMessage(msg: unknown) { queueMicrotask(() => this.script(msg, this)); }
  reply(data: unknown) { for (const l of [...this.listeners]) l({ data }); }
  terminate() {}
}

async function harness(createWorker: () => Worker) {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  let api!: ReturnType<typeof useSegmenter>;
  function C() { api = useSegmenter({ createWorker }); return null; }
  const root = createRoot(document.createElement('div'));
  await act(async () => { root.render(createElement(C)); });
  return { get api() { return api; }, root };
}

describe('useSegmenter', () => {
  it('is idle and does not create a worker until suggest is called', async () => {
    let created = 0;
    const h = await harness(() => { created++; return new FakeWorker(() => {}) as unknown as Worker; });
    expect(h.api.state.status).toBe('idle');
    expect(created).toBe(0);
  });

  it('useSegmenter reports error and suggest resolves null when the worker fails', async () => {
    const h = await harness(() => new FakeWorker((msg, w) => { if (msg.type === 'load') w.reply({ type: 'error', error: 'offline' }); }) as unknown as Worker);
    let r: Px[] | null | undefined;
    await act(async () => { r = await h.api.suggest(new Blob(['x']), [5, 5]); });
    expect(r).toBeNull();
    expect(h.api.state).toEqual({ status: 'error', error: 'offline' } satisfies SegmenterState);
  });

  it('suggest resolves null when the worker constructor throws', async () => {
    const h = await harness(() => { throw new Error('no worker'); });
    let r: Px[] | null | undefined;
    await act(async () => { r = await h.api.suggest(new Blob(['x']), [5, 5]); });
    expect(r).toBeNull();
    expect(h.api.state.status).toBe('error');
  });

  it('loads on first suggest, reports progress, and returns the simplified mask contour', async () => {
    const mask = rectMask(20, 15, [[3, 2, 13, 9]]);
    const h = await harness(() => new FakeWorker((msg, w) => {
      if (msg.type === 'load') { w.reply({ type: 'progress', progress: 40 }); w.reply({ type: 'ready' }); }
      if (msg.type === 'segment') w.reply({ type: 'mask', id: msg.id, mask, width: 20, height: 15 });
    }) as unknown as Worker);
    let r: Px[] | null | undefined;
    await act(async () => { r = await h.api.suggest(new Blob(['x']), [5, 5]); });
    expect(sorted(r!)).toEqual(sorted([[3, 2], [13, 2], [13, 9], [3, 9]]));
    expect(h.api.state.status).toBe('ready');
  });

  it('a segment error resolves null without disabling the segmenter', async () => {
    const h = await harness(() => new FakeWorker((msg, w) => {
      if (msg.type === 'load') w.reply({ type: 'ready' });
      if (msg.type === 'segment') w.reply({ type: 'error', id: msg.id, error: 'bad image' });
    }) as unknown as Worker);
    let r: Px[] | null | undefined;
    await act(async () => { r = await h.api.suggest(new Blob(['x']), [5, 5]); });
    expect(r).toBeNull();
    expect(h.api.state.status).toBe('ready');
  });

  it('overlapping suggest calls each get their own mask, whatever the reply order', async () => {
    const pending: any[] = [];
    const h = await harness(() => new FakeWorker((msg, w) => {
      if (msg.type === 'load') w.reply({ type: 'ready' });
      if (msg.type === 'segment') pending.push({ msg, w });
    }) as unknown as Worker);
    let r1: Px[] | null | undefined, r2: Px[] | null | undefined;
    await act(async () => {
      const p1 = h.api.suggest(new Blob(['a']), [1, 1]).then(r => { r1 = r; });
      const p2 = h.api.suggest(new Blob(['b']), [2, 2]).then(r => { r2 = r; });
      await new Promise(r => setTimeout(r, 0));
      expect(pending.length).toBe(2);
      const reply = (p: any, rect: [number, number, number, number]) => p.w.reply({ type: 'mask', id: p.msg.id, mask: rectMask(20, 15, [rect]), width: 20, height: 15 });
      reply(pending[1], [10, 5, 15, 10]); // second request answered first
      reply(pending[0], [3, 2, 13, 9]);
      await Promise.all([p1, p2]);
    });
    expect(sorted(r1!)).toEqual(sorted([[3, 2], [13, 2], [13, 9], [3, 9]]));
    expect(sorted(r2!)).toEqual(sorted([[10, 5], [15, 5], [15, 10], [10, 10]]));
  });
});
