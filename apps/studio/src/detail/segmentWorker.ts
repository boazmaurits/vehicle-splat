// Licences (checked 2026-12-17):
//   @huggingface/transformers 4.3.2 (npm `license` field): Apache-2.0
//   model Xenova/slimsam-77-uniform (Hugging Face model card, cardData.license): apache-2.0
// Model weights are fetched at runtime from the Hugging Face CDN and are never committed or bundled.
// Protocol: {type:'load'} -> {type:'progress', progress}* -> {type:'ready'} | {type:'error', error}
//           {type:'segment', id, image, point} -> {type:'mask', id, mask, width, height} | {type:'error', id, error}
//           (id is echoed back so overlapping requests can be told apart)
import { AutoProcessor, RawImage, SamModel, env } from '@huggingface/transformers';
// The onnxruntime wasm runtime ships with the build (same origin). By default transformers.js fetches it from
// cdn.jsdelivr.net, but the model download must be the only new network request. onnxruntime-web's `exports`
// map blocks deep imports, hence the relative path into the hoisted package. (Same variant as the CDN default.)
import ortMjs from '../../../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.mjs?url';
import ortWasm from '../../../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.wasm?url';

const MODEL_ID = 'Xenova/slimsam-77-uniform';
// GitHub Pages sends no COOP/COEP headers, so SharedArrayBuffer (multi-threaded WASM) is unavailable.
env.backends.onnx.wasm!.numThreads = 1;
env.backends.onnx.wasm!.wasmPaths = { mjs: ortMjs, wasm: ortWasm };

type Request =
  | { type: 'load' }
  | { type: 'segment'; id: number; image: ImageBitmap | Blob; point: [number, number] };

const ctx = self as unknown as { postMessage(m: unknown, t?: Transferable[]): void; onmessage: ((e: MessageEvent<Request>) => void) | null };

let loading: Promise<{ model: any; processor: any }> | null = null;
function load() {
  loading ??= (async () => {
    const progress_callback = (p: { status?: string; progress?: number }) => {
      if (p.status === 'progress' && typeof p.progress === 'number') ctx.postMessage({ type: 'progress', progress: p.progress });
    };
    const [model, processor] = await Promise.all([
      SamModel.from_pretrained(MODEL_ID, { dtype: 'q8', progress_callback } as any),
      AutoProcessor.from_pretrained(MODEL_ID, { progress_callback } as any),
    ]);
    return { model, processor };
  })();
  return loading;
}

async function toRawImage(image: ImageBitmap | Blob) {
  if (image instanceof Blob) return RawImage.fromBlob(image);
  const c = new OffscreenCanvas(image.width, image.height);
  c.getContext('2d')!.drawImage(image, 0, 0);
  return RawImage.fromBlob(await c.convertToBlob());
}

ctx.onmessage = async (e: MessageEvent<Request>) => {
  const msg = e.data;
  try {
    if (msg.type === 'load') {
      await load();
      ctx.postMessage({ type: 'ready' });
    } else if (msg.type === 'segment') {
      const { model, processor } = await load();
      const image = await toRawImage(msg.image);
      const inputs = await processor(image, { input_points: [[[msg.point[0], msg.point[1]]]] });
      const out = await model(inputs);
      const masks = await processor.post_process_masks(out.pred_masks, inputs.original_sizes, inputs.reshaped_input_sizes);
      const m = masks[0]; // [1, 3, H, W]
      const scores = out.iou_scores.data as Float32Array;
      let best = 0;
      for (let i = 1; i < 3; i++) if (scores[i]! > scores[best]!) best = i;
      const [, , height, width] = m.dims as number[];
      const plane = width! * height!;
      const mask = new Uint8Array(plane);
      const d = m.data as ArrayLike<number>;
      for (let i = 0; i < plane; i++) mask[i] = d[best * plane + i] ? 1 : 0;
      ctx.postMessage({ type: 'mask', id: msg.id, mask, width, height }, [mask.buffer]);
    }
  } catch (err) {
    ctx.postMessage({ type: 'error', id: msg.type === 'segment' ? msg.id : undefined, error: err instanceof Error ? err.message : String(err) });
  }
};
