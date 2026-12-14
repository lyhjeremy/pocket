// Runs the browser OCR code in Node on the seed receipt photos and checks the key fields are read.
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { PNG } from 'pngjs';
import * as ort from 'onnxruntime-web';
import { PaddleOcr, type OrtLike } from '../app/src/ocr/paddle';

const app = new URL('../app/public/', import.meta.url);
// Seed receipt photos stay outside the repo; set POCKET_SEEDS to the folder that holds receipts/.
const seeds = `${process.env.POCKET_SEEDS ?? '/nonexistent'}/receipts/`;
const have = existsSync(seeds + 'hk_receipt_photo.png');

describe.skipIf(!have)('PaddleOCR in onnxruntime-web', () => {
  it('reads the seed receipts', async () => {
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.wasmPaths = new URL('../node_modules/onnxruntime-web/dist/', import.meta.url).pathname;
    const ocr = await PaddleOcr.create(ort as unknown as OrtLike, readFileSync(new URL('models/ocr/det.onnx', app)), readFileSync(new URL('models/ocr/rec.onnx', app)), readFileSync(new URL('models/ocr/keys.txt', app), 'utf8'));
    const want: Record<string, RegExp[]> = {
      hk_receipt_photo: [/374/, /2026-11-21/],
      sh_receipt_photo: [/210/, /2026-10-08/],
      jp_receipt_photo: [/4.?340/],
    };
    for (const [name, pats] of Object.entries(want)) {
      const png = PNG.sync.read(readFileSync(seeds + name + '.png'));
      const t0 = performance.now();
      const { text } = await ocr.read({ data: png.data, width: png.width, height: png.height });
      console.log(name, Math.round(performance.now() - t0), 'ms\n' + text);
      for (const p of pats) expect(text, name).toMatch(p);
    }
  }, 180000);
});
