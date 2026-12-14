// Runs text reading off the main thread. Models and the runtime are served from this site.
import * as ort from 'onnxruntime-web/wasm';
import { PaddleOcr, type Pixels } from '../ocr/paddle';

const BASE = import.meta.env.BASE_URL;
ort.env.wasm.numThreads = 1;

let ready: Promise<PaddleOcr> | null = null;

async function load(): Promise<PaddleOcr> {
  const [det, rec, keys] = await Promise.all([
    fetch(`${BASE}models/ocr/det.onnx`).then((r) => r.arrayBuffer()),
    fetch(`${BASE}models/ocr/rec.onnx`).then((r) => r.arrayBuffer()),
    fetch(`${BASE}models/ocr/keys.txt`).then((r) => r.text()),
  ]);
  return PaddleOcr.create(ort as never, det, rec, keys);
}

self.onmessage = async (ev: MessageEvent<{ id: number; pixels?: Pixels; warm?: boolean }>) => {
  const { id, pixels } = ev.data;
  try {
    ready ??= load();
    const ocr = await ready;
    if (!pixels) {
      postMessage({ id, ready: true });
      return;
    }
    const out = await ocr.read(pixels, (done, total) => postMessage({ id, progress: { done, total } }));
    postMessage({ id, text: out.text });
  } catch (e) {
    ready = null;
    postMessage({ id, error: (e as Error).message });
  }
};
