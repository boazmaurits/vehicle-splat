import { useCallback, useEffect, useRef, useState } from 'react';
import type { Px } from '@vs/type-editor-core';
import { maskContour, simplify } from './segment';

export type SegmenterState = { status: 'idle' | 'loading' | 'ready' | 'error'; progress?: number; error?: string };

const SIMPLIFY_TOL_PX = 2;

const defaultWorker = () => new Worker(new URL('./segmentWorker.ts', import.meta.url), { type: 'module' });

/**
 * In-browser click-to-outline suggestions. The worker (and the model download) starts on the first
 * suggest() call. suggest resolves null on any failure; after a load failure the state stays 'error'.
 */
export function useSegmenter(opts?: { createWorker?: () => Worker }): { state: SegmenterState; suggest(image: Blob, click: Px): Promise<Px[] | null> } {
  const [state, setState] = useState<SegmenterState>({ status: 'idle' });
  const worker = useRef<Worker | null>(null);
  const nextId = useRef(1);
  const ready = useRef<Promise<Worker> | null>(null);
  const createWorker = useRef(opts?.createWorker ?? defaultWorker);
  createWorker.current = opts?.createWorker ?? defaultWorker;

  useEffect(() => () => { worker.current?.terminate(); worker.current = null; ready.current = null; }, []);

  const ensure = useCallback((): Promise<Worker> => {
    ready.current ??= new Promise<Worker>((resolve, reject) => {
      const fail = (error: string) => { setState({ status: 'error', error }); reject(new Error(error)); };
      let w: Worker;
      try { w = createWorker.current(); } catch (e) { fail(e instanceof Error ? e.message : String(e)); return; }
      worker.current = w;
      setState({ status: 'loading' });
      const onMessage = (e: MessageEvent) => {
        const m = e.data;
        if (m?.type === 'progress') setState({ status: 'loading', progress: m.progress });
        else if (m?.type === 'ready') { w.removeEventListener('message', onMessage); setState({ status: 'ready' }); resolve(w); }
        else if (m?.type === 'error') { w.removeEventListener('message', onMessage); fail(String(m.error)); }
      };
      w.addEventListener('message', onMessage);
      w.addEventListener('error', () => fail('segmentation worker failed'));
      w.postMessage({ type: 'load' });
    });
    return ready.current;
  }, []);

  const suggest = useCallback(async (image: Blob, click: Px): Promise<Px[] | null> => {
    try {
      const w = await ensure();
      const id = nextId.current++;
      const res = await new Promise<{ mask: Uint8Array; width: number; height: number }>((resolve, reject) => {
        const onMessage = (e: MessageEvent) => {
          const m = e.data;
          if (m?.id !== id) return; // another request's reply
          if (m.type === 'mask') { cleanup(); resolve(m); }
          else if (m.type === 'error') { cleanup(); reject(new Error(String(m.error))); }
        };
        const onError = () => { cleanup(); reject(new Error('segmentation worker failed')); };
        const cleanup = () => { w.removeEventListener('message', onMessage); w.removeEventListener('error', onError); };
        w.addEventListener('message', onMessage);
        w.addEventListener('error', onError);
        w.postMessage({ type: 'segment', id, image, point: click });
      });
      const contour = simplify(maskContour(res.mask, res.width, res.height), SIMPLIFY_TOL_PX);
      return contour.length >= 3 ? contour : null;
    } catch {
      return null;
    }
  }, [ensure]);

  return { state, suggest };
}
