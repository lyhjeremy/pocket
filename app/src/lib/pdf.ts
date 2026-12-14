// PDF text on the device with pdf.js. Nothing is uploaded.
import type { StatementRow } from '@pocket/shared';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

async function lib() {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  return pdfjs;
}

export interface PdfText {
  pages: string[];
  hasText: boolean;
}

/** Text of each page, with items on the same baseline joined into lines. */
export async function pdfText(data: ArrayBuffer, maxPages = 10): Promise<PdfText> {
  const pdfjs = await lib();
  const task = pdfjs.getDocument({ data, disableFontFace: true });
  const doc = await task.promise;
  const pages: string[] = [];
  let chars = 0;
  for (let p = 1; p <= Math.min(doc.numPages, maxPages); p++) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();
    const rows = new Map<number, { x: number; s: string }[]>();
    for (const it of tc.items as { str: string; transform: number[] }[]) {
      if (!it.str?.trim()) continue;
      const y = Math.round(it.transform[5] / 3) * 3;
      const x = it.transform[4];
      if (!rows.has(y)) rows.set(y, []);
      rows.get(y)!.push({ x, s: it.str });
      chars += it.str.trim().length;
    }
    const lines = [...rows.entries()]
      .sort((a, b) => b[0] - a[0])
      .map(([, items]) => items.sort((a, b) => a.x - b.x).map((i) => i.s.trim()).join('  '));
    pages.push(lines.join('\n'));
  }
  await task.destroy();
  return { pages, hasText: chars > 40 };
}

/** Renders the first pages to canvases for OCR when a PDF is a scan. */
export async function pdfCanvases(data: ArrayBuffer, maxPages = 3): Promise<HTMLCanvasElement[]> {
  const pdfjs = await lib();
  const task = pdfjs.getDocument({ data });
  const doc = await task.promise;
  const out: HTMLCanvasElement[] = [];
  for (let p = 1; p <= Math.min(doc.numPages, maxPages); p++) {
    const page = await doc.getPage(p);
    const vp = page.getViewport({ scale: 2 });
    const c = document.createElement('canvas');
    c.width = Math.floor(vp.width);
    c.height = Math.floor(vp.height);
    await page.render({ canvas: c, canvasContext: c.getContext('2d')!, viewport: vp } as never).promise;
    out.push(c);
  }
  await task.destroy();
  return out;
}

const LINE = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\s+(.+?)\s+(\(?-?\$?\s?[\d,]+\.\d{2}\)?)(?:\s+[\d,]+\.\d{2})?$/;

/**
 * Transaction lines from a text PDF statement: "MM/DD description amount", with an optional year and running balance.
 * The year comes from the line, else from a closing date in the text, else the current year.
 */
export function statementRowsFromPdf(pages: string[], file: string, today = new Date()): StatementRow[] {
  const text = pages.join('\n');
  const yearHint = /(?:closing|statement|period|through|to)\D{0,30}\d{1,2}\/\d{1,2}\/(\d{2,4})/i.exec(text)?.[1];
  const closeYear = yearHint ? (yearHint.length === 2 ? 2000 + Number(yearHint) : Number(yearHint)) : today.getFullYear();
  const closeMonth = Number(/(?:closing|statement|period|through|to)\D{0,30}(\d{1,2})\/\d{1,2}\/\d{2,4}/i.exec(text)?.[1] ?? today.getMonth() + 1);
  const rows: StatementRow[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\s{2,}/g, ' ').trim();
    const m = LINE.exec(line);
    if (!m) continue;
    const mo = Number(m[1]);
    const d = Number(m[2]);
    if (mo < 1 || mo > 12 || d < 1 || d > 31) continue;
    let y = m[3] ? (m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])) : closeYear;
    if (!m[3] && mo > closeMonth) y -= 1; // a December line on a January statement
    const neg = /^\(|-/.test(m[5]);
    const v = Math.round(Number(m[5].replace(/[^\d.]/g, '')) * 100);
    if (!v) continue;
    rows.push({ date: `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`, description: m[4], amount_minor: neg ? -v : v, file });
  }
  // Card statements list charges as positive numbers; if most lines are positive, charges are the positive ones.
  const pos = rows.filter((r) => r.amount_minor > 0).length;
  if (pos > rows.length / 2) for (const r of rows) r.amount_minor = -r.amount_minor;
  return rows;
}
