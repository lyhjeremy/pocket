// Main-thread side of the OCR worker: turns a File into pixels and asks the worker to read it.
import type { Pixels } from '../ocr/paddle';

let worker: Worker | null = null;
let seq = 0;

function getWorker(): Worker {
  worker ??= new Worker(new URL('../workers/ocr.worker.ts', import.meta.url), { type: 'module' });
  return worker;
}

export function wasmSupported(): boolean {
  return typeof WebAssembly === 'object' && typeof WebAssembly.instantiate === 'function';
}

function ask(msg: { pixels?: Pixels }, onProgress?: (d: number, t: number) => void): Promise<string> {
  const w = getWorker();
  const id = ++seq;
  return new Promise((resolve, reject) => {
    const h = (ev: MessageEvent) => {
      if (ev.data.id !== id) return;
      if (ev.data.progress) return onProgress?.(ev.data.progress.done, ev.data.progress.total);
      w.removeEventListener('message', h);
      if (ev.data.error) reject(new Error(ev.data.error));
      else resolve(ev.data.text ?? '');
    };
    w.addEventListener('message', h);
    w.postMessage({ id, ...msg }, msg.pixels ? [msg.pixels.data.buffer] : []);
  });
}

export function warmOcr(): Promise<string> {
  return ask({});
}

export async function filePixels(file: Blob, maxSide = 2000): Promise<Pixels> {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' } as ImageBitmapOptions);
  const s = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * s);
  const h = Math.round(bmp.height * s);
  const c = new OffscreenCanvas(w, h);
  const g = c.getContext('2d')!;
  g.drawImage(bmp, 0, 0, w, h);
  bmp.close();
  const d = g.getImageData(0, 0, w, h);
  return { data: d.data, width: w, height: h };
}

export async function readImage(file: Blob, onProgress?: (d: number, t: number) => void): Promise<string> {
  return ask({ pixels: await filePixels(file) }, onProgress);
}

export async function readCanvas(c: HTMLCanvasElement | OffscreenCanvas, onProgress?: (d: number, t: number) => void): Promise<string> {
  const g = c.getContext('2d') as CanvasRenderingContext2D;
  const d = g.getImageData(0, 0, c.width, c.height);
  return ask({ pixels: { data: d.data, width: c.width, height: c.height } }, onProgress);
}
