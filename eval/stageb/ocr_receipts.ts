// Reads every PNG in eval/stageb/receipts-img/ with the app's PaddleOCR code (onnxruntime-web, wasm) and
// writes the text next to it as .txt. Same models and decoding as the browser.
// Usage: cd ~/code/pocket && npx tsx eval/stageb/ocr_receipts.ts [dir]
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { PNG } from 'pngjs';
import * as ort from 'onnxruntime-web';
import { PaddleOcr, type OrtLike } from '../../app/src/ocr/paddle';

const root = new URL('../../', import.meta.url);
const dir = process.argv[2] ?? new URL('eval/stageb/receipts-img/', root).pathname;
ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = new URL('node_modules/onnxruntime-web/dist/', root).pathname;
const models = new URL('app/public/models/ocr/', root);
const ocr = await PaddleOcr.create(
  ort as unknown as OrtLike,
  readFileSync(new URL('det.onnx', models)),
  readFileSync(new URL('rec.onnx', models)),
  readFileSync(new URL('keys.txt', models), 'utf8'),
);
const files = readdirSync(dir).filter((f) => f.endsWith('.png')).sort();
for (const f of files) {
  const png = PNG.sync.read(readFileSync(`${dir}/${f}`));
  const t0 = performance.now();
  const { text } = await ocr.read({ data: png.data, width: png.width, height: png.height });
  writeFileSync(`${dir}/${f.replace(/\.png$/, '.txt')}`, text);
  console.log(f, Math.round(performance.now() - t0), 'ms');
}
