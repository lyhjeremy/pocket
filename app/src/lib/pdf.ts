// PDF text on the device with pdf.js. Nothing is uploaded.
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

export { statementRowsFromPdf } from '@pocket/shared';
