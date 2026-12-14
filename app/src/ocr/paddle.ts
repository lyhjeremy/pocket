// PaddleOCR (PP-OCRv3) text reading on onnxruntime-web, without OpenCV.
// Detection finds text regions; recognition reads each region with CTC decoding.
// Images stay on the device: the caller passes pixels and gets text back.

export interface Pixels {
  data: Uint8ClampedArray | Uint8Array; // RGBA
  width: number;
  height: number;
}

export interface OrtLike {
  Tensor: new (type: 'float32', data: Float32Array, dims: number[]) => unknown;
  InferenceSession: { create(model: ArrayBuffer | Uint8Array, opts?: unknown): Promise<SessionLike> };
}

export interface SessionLike {
  inputNames: readonly string[];
  outputNames: readonly string[];
  run(feeds: Record<string, unknown>): Promise<Record<string, { data: Float32Array | ArrayLike<number>; dims: readonly number[] }>>;
}

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  score: number;
}

export interface Line {
  text: string;
  score: number;
  box: Box;
}

const DET_MEAN = [0.485, 0.456, 0.406];
const DET_STD = [0.229, 0.224, 0.225];

/** Bilinear resize of an RGBA buffer. */
export function resize(src: Pixels, w: number, h: number): Pixels {
  const out = new Uint8ClampedArray(w * h * 4);
  const sx = src.width / w;
  const sy = src.height / h;
  for (let y = 0; y < h; y++) {
    const fy = Math.min(src.height - 1, Math.max(0, (y + 0.5) * sy - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(src.height - 1, y0 + 1);
    const wy = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = Math.min(src.width - 1, Math.max(0, (x + 0.5) * sx - 0.5));
      const x0 = Math.floor(fx);
      const x1 = Math.min(src.width - 1, x0 + 1);
      const wx = fx - x0;
      for (let c = 0; c < 3; c++) {
        const a = src.data[(y0 * src.width + x0) * 4 + c];
        const b = src.data[(y0 * src.width + x1) * 4 + c];
        const d = src.data[(y1 * src.width + x0) * 4 + c];
        const e = src.data[(y1 * src.width + x1) * 4 + c];
        out[(y * w + x) * 4 + c] = (a * (1 - wx) + b * wx) * (1 - wy) + (d * (1 - wx) + e * wx) * wy;
      }
      out[(y * w + x) * 4 + 3] = 255;
    }
  }
  return { data: out, width: w, height: h };
}

export function crop(src: Pixels, b: Box): Pixels {
  const x0 = Math.max(0, Math.floor(b.x0));
  const y0 = Math.max(0, Math.floor(b.y0));
  const x1 = Math.min(src.width, Math.ceil(b.x1));
  const y1 = Math.min(src.height, Math.ceil(b.y1));
  const w = Math.max(1, x1 - x0);
  const h = Math.max(1, y1 - y0);
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) out.set(src.data.subarray(((y0 + y) * src.width + x0) * 4, ((y0 + y) * src.width + x0 + w) * 4), y * w * 4);
  return { data: out, width: w, height: h };
}

/** Picks detection input size: long side at most `maxSide`, min side scaled up toward 736, both multiples of 32. */
export function detSize(w: number, h: number, maxSide = 1280): { w: number; h: number; scale: number } {
  let scale = 1;
  if (Math.min(w, h) < 736) scale = 736 / Math.min(w, h);
  if (Math.max(w, h) * scale > maxSide) scale = maxSide / Math.max(w, h);
  const rw = Math.max(32, Math.round((w * scale) / 32) * 32);
  const rh = Math.max(32, Math.round((h * scale) / 32) * 32);
  return { w: rw, h: rh, scale };
}

function toDetTensor(img: Pixels): Float32Array {
  const { width: w, height: h, data } = img;
  const out = new Float32Array(3 * w * h);
  // BGR channel order, as the Paddle models were trained on OpenCV images.
  const order = [2, 1, 0];
  for (let c = 0; c < 3; c++) {
    const src = order[c];
    const mean = DET_MEAN[c];
    const std = DET_STD[c];
    for (let i = 0; i < w * h; i++) out[c * w * h + i] = (data[i * 4 + src] / 255 - mean) / std;
  }
  return out;
}

/** DB post-processing with axis-aligned boxes: threshold, dilate, connected components, score, unclip. */
export function boxesFromProb(prob: ArrayLike<number>, w: number, h: number, thresh = 0.3, boxThresh = 0.5, unclip = 1.6): Box[] {
  const bin = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) if (prob[i] > thresh) bin[i] = 1;
  // 2x2 dilation.
  const dil = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (bin[i] || (x > 0 && bin[i - 1]) || (y > 0 && bin[i - w]) || (x > 0 && y > 0 && bin[i - w - 1])) dil[i] = 1;
    }
  const seen = new Uint8Array(w * h);
  const boxes: Box[] = [];
  const stack: number[] = [];
  for (let start = 0; start < w * h; start++) {
    if (!dil[start] || seen[start]) continue;
    let x0 = w, y0 = h, x1 = 0, y1 = 0, n = 0;
    stack.push(start);
    seen[start] = 1;
    while (stack.length) {
      const i = stack.pop()!;
      const x = i % w;
      const y = (i - x) / w;
      n++;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      const nb = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1];
      for (const j of nb) if (j >= 0 && dil[j] && !seen[j]) {
        seen[j] = 1;
        stack.push(j);
      }
    }
    const bw = x1 - x0 + 1;
    const bh = y1 - y0 + 1;
    if (Math.min(bw, bh) < 3 || n < 10) continue;
    let s = 0;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) s += prob[y * w + x];
    const score = s / (bw * bh);
    if (score < boxThresh) continue;
    const d = (bw * bh * unclip) / (2 * (bw + bh));
    boxes.push({ x0: Math.max(0, x0 - d), y0: Math.max(0, y0 - d), x1: Math.min(w, x1 + 1 + d), y1: Math.min(h, y1 + 1 + d), score });
  }
  return boxes;
}

export function ctcDecode(data: ArrayLike<number>, steps: number, classes: number, keys: string[]): { text: string; score: number } {
  let text = '';
  let last = -1;
  let total = 0;
  let count = 0;
  for (let t = 0; t < steps; t++) {
    let best = 0;
    let bestP = -Infinity;
    const off = t * classes;
    for (let c = 0; c < classes; c++) {
      const p = data[off + c];
      if (p > bestP) {
        bestP = p;
        best = c;
      }
    }
    if (best !== 0 && best !== last) {
      text += best - 1 < keys.length ? keys[best - 1] : ' ';
      total += bestP;
      count++;
    }
    last = best;
  }
  return { text, score: count ? total / count : 0 };
}

function toRecTensor(img: Pixels, targetW: number): Float32Array {
  const h = 48;
  const ratio = img.width / img.height;
  const rw = Math.min(targetW, Math.max(1, Math.ceil(h * ratio)));
  const r = resize(img, rw, h);
  const out = new Float32Array(3 * h * targetW); // zero padding on the right
  const order = [2, 1, 0];
  for (let c = 0; c < 3; c++)
    for (let y = 0; y < h; y++)
      for (let x = 0; x < rw; x++) out[c * h * targetW + y * targetW + x] = (r.data[(y * rw + x) * 4 + order[c]] / 255 - 0.5) / 0.5;
  return out;
}

/** Groups boxes into reading-order lines: top to bottom, then left to right. */
export function toLines(items: Line[]): string {
  const sorted = [...items].sort((a, b) => a.box.y0 - b.box.y0);
  const rows: Line[][] = [];
  for (const it of sorted) {
    const cy = (it.box.y0 + it.box.y1) / 2;
    const hgt = it.box.y1 - it.box.y0;
    const row = rows.find((r) => {
      const ry = (r[0].box.y0 + r[0].box.y1) / 2;
      return Math.abs(ry - cy) < Math.min(hgt, r[0].box.y1 - r[0].box.y0) * 0.5;
    });
    if (row) row.push(it);
    else rows.push([it]);
  }
  return rows.map((r) => r.sort((a, b) => a.box.x0 - b.box.x0).map((x) => x.text).join(' ')).join('\n');
}

export class PaddleOcr {
  private constructor(
    private ort: OrtLike,
    private det: SessionLike,
    private rec: SessionLike,
    private keys: string[],
  ) {}

  static async create(ort: OrtLike, det: ArrayBuffer | Uint8Array, rec: ArrayBuffer | Uint8Array, keysText: string): Promise<PaddleOcr> {
    const opts = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' };
    const [d, r] = await Promise.all([ort.InferenceSession.create(det, opts), ort.InferenceSession.create(rec, opts)]);
    return new PaddleOcr(ort, d, r, keysText.split(/\r?\n/));
  }

  async read(img: Pixels, onProgress?: (done: number, total: number) => void): Promise<{ text: string; lines: Line[] }> {
    const ds = detSize(img.width, img.height);
    const small = resize(img, ds.w, ds.h);
    const detOut = await this.det.run({ [this.det.inputNames[0]]: new this.ort.Tensor('float32', toDetTensor(small), [1, 3, ds.h, ds.w]) });
    const prob = detOut[this.det.outputNames[0]];
    const boxes = boxesFromProb(prob.data, ds.w, ds.h);
    const sx = img.width / ds.w;
    const sy = img.height / ds.h;
    const lines: Line[] = [];
    let k = 0;
    for (const b of boxes) {
      const box = { x0: b.x0 * sx, y0: b.y0 * sy, x1: b.x1 * sx, y1: b.y1 * sy, score: b.score };
      const piece = crop(img, box);
      const targetW = Math.max(320, Math.ceil(48 * (piece.width / piece.height)));
      const tw = Math.min(targetW, 48 * 40);
      const out = await this.rec.run({ [this.rec.inputNames[0]]: new this.ort.Tensor('float32', toRecTensor(piece, tw), [1, 3, 48, tw]) });
      const o = out[this.rec.outputNames[0]];
      const { text, score } = ctcDecode(o.data, o.dims[1] as number, o.dims[2] as number, this.keys);
      if (text.trim() && score >= 0.5) lines.push({ text: text.trim(), score, box });
      onProgress?.(++k, boxes.length);
    }
    return { text: toLines(lines), lines };
  }
}
