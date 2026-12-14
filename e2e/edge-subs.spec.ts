// Edge-case probes for the subscription finder (specs/subscriptions.md, specs/privacy-and-risk.md).
// All statement data here is invented. Tests named "BUG:" fail today and should pass once the bug is fixed.
import { test, expect, type Page, type Request } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { setLang } from './helpers';

const WEB = `localhost:${process.env.E2E_WEB_PORT || 5174}`;
const API = `127.0.0.1:${process.env.E2E_API_PORT || 8788}`;

type Up = { name: string; mimeType: string; buffer: Buffer };

// ---------- helpers ----------

/** Records every request; check() fails on anything that could carry statement data off the device. */
function netlog(page: Page) {
  const reqs: { url: string; method: string; body: string }[] = [];
  page.on('request', (r: Request) => reqs.push({ url: r.url(), method: r.method(), body: r.postData() ?? '' }));
  return {
    reqs,
    named: () => reqs.filter((r) => r.url.endsWith('/api/ai/name-merchants')),
    keys: () => reqs.filter((r) => r.url.endsWith('/api/ai/name-merchants')).flatMap((r) => (JSON.parse(r.body) as { keys: string[] }).keys),
    check() {
      for (const r of reqs) {
        const u = new URL(r.url);
        if (u.protocol === 'data:' || u.protocol === 'blob:') continue;
        expect([WEB, API], `host of ${r.url}`).toContain(u.host);
        if (u.host === WEB) {
          expect(r.method, `method to the app host ${r.url}`).toBe('GET');
          continue;
        }
        // The only Worker call this screen may make is the naming call, with descriptor strings only.
        expect(u.pathname, `Worker path ${r.url}`).toBe('/api/ai/name-merchants');
        if (r.method === 'OPTIONS') continue;
        const body = JSON.parse(r.body) as Record<string, unknown>;
        expect(Object.keys(body)).toEqual(['keys']);
        const keys = body.keys as string[];
        expect(keys.length).toBeLessThanOrEqual(100);
        for (const k of keys) {
          expect(k, 'no amount in a key').not.toMatch(/\d[.,]\d{2}\b/);
          expect(k, 'no date in a key').not.toMatch(/\b\d{1,4}[/.-]\d{1,2}([/.-]\d{2,4})?\b/);
          expect(k, 'no 5+ digit run in a key').not.toMatch(/\d{5,}/);
        }
        expect(u.search).toBe('');
      }
    },
  };
}

async function open(page: Page) {
  await page.goto('#/subs');
  await expect(page.getByRole('heading', { name: 'Subscriptions', level: 1 })).toBeVisible();
}

async function upload(page: Page, files: Up[]) {
  await page.locator('input[type=file]').first().setInputFiles(files);
}

const csv = (name: string, text: string, enc: BufferEncoding = 'utf8'): Up => ({ name, mimeType: 'text/csv', buffer: Buffer.from(text, enc) });

function iso(y: number, m: number, d: number) {
  return new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);
}
function addDays(s: string, n: number) {
  const d = new Date(s + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
/** n monthly charges from year-month start on the given day, as [isoDate, description, minor]. */
function monthly(desc: string, minor: number, y: number, m: number, n: number, day = 15): [string, string, number][] {
  return Array.from({ length: n }, (_, i) => [iso(y, m + i, day), desc, minor]);
}
/** Gas-station noise every 3 days over 2026, so the data range is a full year. */
function noise(): [string, string, number][] {
  const out: [string, string, number][] = [];
  for (let i = 0, d = '2026-01-02'; d <= '2026-12-12'; i++, d = addDays(d, 3)) out.push([d, 'SHELL OIL 9062', 3000 + ((i * 137) % 2000)]);
  return out;
}
const dec = (minor: number) => (minor / 100).toFixed(2);
/** Standard "Date,Description,Amount" CSV with charges negative. */
function stdCsv(rows: [string, string, number][]) {
  const sorted = [...rows].sort((a, b) => a[0].localeCompare(b[0]));
  return 'Date,Description,Amount\n' + sorted.map(([d, s, a]) => `${d},"${s}",-${dec(a)}`).join('\n') + '\n';
}

/** A one-page text PDF with one line of text per entry. */
function textPdf(lines: string[]): Buffer {
  const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  const content = 'BT /F1 9 Tf 12 TL 36 770 Td ' + lines.map((l) => `(${esc(l)}) Tj T*`).join(' ') + ' ET';
  return buildPdf(content, true);
}
/** A PDF page that only draws a grey box: no text layer, like a scan. */
function scannedPdf(): Buffer {
  return buildPdf('0.5 g 36 36 540 720 re f', false);
}
function buildPdf(content: string, font: boolean): Buffer {
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << ${font ? '/Font << /F1 4 0 R >>' : ''} >> /Contents 5 0 R >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`,
  ];
  let out = '%PDF-1.4\n';
  const offs: number[] = [];
  objs.forEach((o, i) => {
    offs.push(Buffer.byteLength(out, 'latin1'));
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const x = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
const pdf = (name: string, buffer: Buffer): Up => ({ name, mimeType: 'application/pdf', buffer });

const footer = (page: Page) => page.getByText(/^Pocket read \d+ transactions? from/);
const found = (page: Page) => page.getByRole('heading', { name: /^\d+ subscriptions?$/ });
const desktopOnly = () =>
  test.beforeEach(({}, ti) => {
    test.skip(ti.project.name !== 'chromium-desktop', 'run once, on desktop Chromium');
  });

// ---------- privacy: only descriptor strings leave the device ----------

test.describe('privacy, every input type', () => {
  test('sample statement: only merchant keys are posted', async ({ page }) => {
    const net = netlog(page);
    await open(page);
    await page.getByRole('button', { name: 'Try a sample statement' }).click();
    await expect(footer(page)).toBeVisible();
    await expect(page.getByText('Naming merchants')).toBeHidden();
    net.check();
  });

  test('CSV with debit and credit columns and unknown merchants: only keys are posted', async ({ page }) => {
    const net = netlog(page);
    const rows = [...monthly('MIDTOWN YOGA STUDIO', 8900, 2026, 1, 12, 4), ...monthly('ACME CLOUD STORAGE 866-555-0142 CA', 999, 2026, 1, 12, 9)];
    const text = 'Transaction Date,Posted Date,Card No.,Description,Category,Debit,Credit\n' + rows.map(([d, s, a]) => `${d},${d},4417,${s},Other,${dec(a)},`).join('\n') + '\n2026-06-01,2026-06-01,4417,PAYMENT THANK YOU,Payment,,500.00\n';
    await open(page);
    await upload(page, [csv('capone.csv', text)]);
    await expect(footer(page)).toBeVisible();
    await expect.poll(() => net.keys().length).toBeGreaterThan(0);
    net.check();
  });

  test('CSV read through the column-mapping step: only keys are posted', async ({ page }) => {
    const net = netlog(page);
    const rows = monthly('MIDTOWN YOGA STUDIO', 8900, 2026, 1, 12, 4);
    const text = 'Fecha;Concepto;Importe\n' + rows.map(([d, s, a]) => `${d};${s};-${dec(a).replace('.', ',')}`).join('\n') + '\n';
    await open(page);
    await upload(page, [csv('odd.csv', text)]);
    await page.getByLabel('Description column').selectOption('1');
    await page.getByLabel('Amount column').selectOption('2');
    await page.getByRole('button', { name: 'Use these columns' }).click();
    await expect(footer(page)).toBeVisible();
    await expect.poll(() => net.keys()).toContain('MIDTOWN YOGA STUDIO');
    net.check();
  });

  test('text PDF: only keys are posted', async ({ page }) => {
    const net = netlog(page);
    const lines = ['TEST DATA, NOT A REAL STATEMENT', 'Statement closing date 12/03/2026'];
    for (let m = 1; m <= 11; m++) lines.push(`${String(m).padStart(2, '0')}/09/2026  MIDTOWN YOGA STUDIO  89.00`, `${String(m).padStart(2, '0')}/12/2026  SHELL OIL 9062  41.${10 + m}`);
    await open(page);
    await upload(page, [pdf('statement.pdf', textPdf(lines))]);
    await expect(footer(page)).toBeVisible();
    await expect.poll(() => net.keys()).toContain('MIDTOWN YOGA STUDIO');
    net.check();
  });

  test('BUG: a foreign-currency descriptor sends the charge amount to the Worker', async ({ page }) => {
    const net = netlog(page);
    await open(page);
    await upload(page, [csv('fx.csv', stdCsv([...monthly('STUDIO PILATES LONDON GBP 12.00', 1531, 2026, 1, 12, 6), ...noise()]))]);
    await expect(footer(page)).toBeVisible();
    await expect.poll(() => net.named().length).toBeGreaterThan(0);
    expect(net.keys().join(' | ')).not.toMatch(/12\.00/);
  });

  test('BUG: a date inside a debit-card descriptor is sent to the Worker', async ({ page }) => {
    const net = netlog(page);
    // Wells Fargo-style debit descriptor for a yearly membership: the purchase date is part of the text.
    const text = stdCsv([['2026-03-04', 'PURCHASE AUTHORIZED ON 03/04 ACME ANNUAL MEMBERSHIP S386307551234567 CARD 4417', 9900], ...noise()]);
    await open(page);
    await upload(page, [csv('wf.csv', text)]);
    await expect(footer(page)).toBeVisible();
    await expect.poll(() => net.named().length).toBeGreaterThan(0);
    expect(net.keys().join(' | ')).not.toMatch(/03\/04/);
  });

  test('BUG: keys leave the browser before the 5-digit masking pass', async ({ page }) => {
    const net = netlog(page);
    await open(page);
    await upload(page, [csv('park.csv', stdCsv([...monthly('CITY PARKING PERMIT ID98765', 4500, 2026, 1, 12, 2), ...noise()]))]);
    await expect(footer(page)).toBeVisible();
    await expect.poll(() => net.named().length).toBeGreaterThan(0);
    expect(net.keys().join(' | ')).not.toMatch(/\d{5,}/);
  });
});

// ---------- CSV shapes ----------

test.describe('CSV shapes', () => {
  desktopOnly();

  test('Chase-style card export (two date columns, Memo, negative charges)', async ({ page }) => {
    const rows = [...monthly('NETFLIX.COM 866-579-7172 CA', 1799, 2026, 1, 12, 5), ...noise()];
    const text = 'Transaction Date,Post Date,Description,Category,Type,Amount,Memo\n' + rows.map(([d, s, a]) => `${d.slice(5, 7)}/${d.slice(8)}/${d.slice(0, 4)},${d.slice(5, 7)}/${d.slice(8)}/${d.slice(0, 4)},${s},Shopping,Sale,-${dec(a)},`).join('\n') + '\n';
    await open(page);
    await upload(page, [csv('chase.csv', text)]);
    await expect(footer(page)).toContainText(`Pocket read ${rows.length} transactions from 1 file`);
    await expect(page.locator('summary', { hasText: 'Netflix' })).toBeVisible();
  });

  test('Amex-style export with positive charges, $ signs, thousands separators and parentheses credits', async ({ page }) => {
    const rows = [...monthly('ADOBE *CREATIVE CLOUD 408-536-6000 CA', 5999, 2026, 1, 12, 7), ['2026-05-01', 'FURNITURE OUTLET', 123456] as [string, string, number], ...noise()];
    const text = 'Date,Description,Amount\n' + rows.map(([d, s, a]) => `"${new Date(d + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })}","${s}","$${(a / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })}"`).join('\n') + '\n"Jun 2, 2026","PAYMENT RECEIVED - THANK YOU","($500.00)"\n';
    await open(page);
    await upload(page, [csv('amex.csv', text)]);
    await expect(footer(page)).toContainText(`Pocket read ${rows.length + 1} transactions`);
    await expect(page.locator('summary', { hasText: 'Adobe' })).toContainText('$59.99');
    await expect(page.getByText(/Rows Pocket could not read/)).toHaveCount(0);
  });

  test('semicolons, decimal commas and day-first dates (some day over 12)', async ({ page }) => {
    const rows = monthly('SPOTIFY P2A9C1F3E', 1199, 2026, 1, 12, 20);
    const text = 'Date;Description;Amount\n' + rows.map(([d, s, a]) => `${d.slice(8)}/${d.slice(5, 7)}/${d.slice(0, 4)};${s};-${dec(a).replace('.', ',')}`).join('\n') + '\n';
    await open(page);
    await upload(page, [csv('eu.csv', text)]);
    await expect(footer(page)).toContainText('Pocket read 12 transactions');
    await expect(footer(page)).toContainText('Jan 20, 2026 to Dec 20, 2026');
    await expect(page.locator('summary', { hasText: 'Spotify' })).toContainText('$11.99');
  });

  test('BUG: a European file whose dates fit both orders is read month-first without asking', async ({ page }) => {
    // Day-first dates 01/02 .. 01/12 (1 February .. 1 December). Read month-first they become 2 to 12 January.
    const text = 'Date;Description;Amount\n' + Array.from({ length: 11 }, (_, i) => `01/${String(i + 2).padStart(2, '0')}/2026;MIDTOWN YOGA STUDIO;-89,00`).join('\n') + '\n';
    await open(page);
    await upload(page, [csv('eu-ambiguous.csv', text)]);
    // Spec step 5: when every value fits both orders and the file is not a US layout, the mapping step asks.
    await expect(page.getByRole('heading', { name: 'Help Pocket read eu-ambiguous.csv' })).toBeVisible();
  });

  test('tab-separated, UTF-8 BOM, quoted commas', async ({ page }) => {
    const rows = monthly('HULU 877-8244858 CA', 1899, 2026, 1, 12, 11);
    const text = '﻿Date\tDescription\tAmount\n' + rows.map(([d, s, a]) => `${d}\t"${s}, LLC"\t-${dec(a)}`).join('\n') + '\n';
    await open(page);
    await upload(page, [csv('tab.csv', text)]);
    await expect(footer(page)).toContainText('Pocket read 12 transactions');
    await expect(page.locator('summary', { hasText: 'Hulu' })).toBeVisible();
  });

  test('Windows-1252 file with accented descriptors', async ({ page }) => {
    const rows = [...monthly('CAFÉ CRÈME CLUB', 1500, 2026, 1, 12, 3), ...noise()];
    await open(page);
    await upload(page, [csv('cp1252.csv', stdCsv(rows), 'latin1')]);
    await expect(footer(page)).toContainText(`Pocket read ${rows.length} transactions`);
    await expect(page.locator('summary', { hasText: /Café Crème Club/i })).toBeVisible();
  });

  test('BUG: a UTF-16 export (Excel "Unicode text") is not decoded', async ({ page }) => {
    const rows = monthly('NETFLIX.COM 866-579-7172 CA', 1799, 2026, 1, 12, 5);
    const body = 'Date\tDescription\tAmount\r\n' + rows.map(([d, s, a]) => `${d}\t${s}\t-${dec(a)}`).join('\r\n') + '\r\n';
    const buf = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(body, 'utf16le')]);
    await open(page);
    await upload(page, [{ name: 'unicode.csv', mimeType: 'text/csv', buffer: buf }]);
    await expect(footer(page)).toContainText('Pocket read 12 transactions');
  });

  test('BUG: a quoted description with a line break splits the row and loses the charge', async ({ page }) => {
    const rows = monthly('ACME CLOUD STORAGE', 999, 2026, 1, 12, 9);
    const text = 'Date,Description,Amount\n' + rows.map(([d, , a]) => `${d},"ACME CLOUD STORAGE\nREF 7781",-${dec(a)}`).join('\n') + '\n';
    await open(page);
    await upload(page, [csv('multiline.csv', text)]);
    await expect(footer(page)).toContainText('Pocket read 12 transactions');
    await expect(page.getByText(/Rows Pocket could not read/)).toHaveCount(0);
  });

  test('BUG: an empty file opens a mapping step with no columns instead of saying it is empty', async ({ page }) => {
    await open(page);
    await upload(page, [csv('empty.csv', '')]);
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Help Pocket read empty.csv' })).toHaveCount(0);
  });

  test('BUG: a header-only file leaves a blank screen with no message and no way to add files', async ({ page }) => {
    await open(page);
    await upload(page, [csv('header.csv', 'Date,Description,Amount\n')]);
    await page.waitForTimeout(500);
    const feedback = page.getByRole('alert').or(page.getByText('Pocket found no repeating charges in these files.'));
    await expect(feedback.first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Choose statement files' }).or(page.getByRole('button', { name: 'Clear' })).first()).toBeVisible();
  });

  test('BUG: a file where every row is unreadable shows nothing, not even the unread rows', async ({ page }) => {
    await open(page);
    await upload(page, [csv('baddates.csv', 'Date,Description,Amount\n31/31/2026,NETFLIX.COM,-15.49\nsoon,SPOTIFY,-11.99\n')]);
    // Now: a clear message, and the drop zone stays for another file.
    await expect(page.getByText('Pocket found no transactions in baddates.csv', { exact: false })).toBeVisible();
  });

  test('BUG: one row says "1 transactions"', async ({ page }) => {
    await open(page);
    await upload(page, [csv('one.csv', 'Date,Description,Amount\n2026-11-03,NETFLIX.COM,-17.99\n')]);
    await expect(page.getByText(/^Pocket read 1 /)).toBeVisible();
    await expect(page.getByText(/^Pocket read 1 /)).not.toContainText('1 transactions');
  });

  test('BUG: a PNG renamed to .csv opens the mapping step full of binary garbage', async ({ page }) => {
    const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da6364f8ff3f0005fe02fea7d6a4e00000000049454e44ae426082', 'hex');
    await open(page);
    await upload(page, [{ name: 'photo.csv', mimeType: 'text/csv', buffer: png }]);
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Help Pocket read photo.csv' })).toHaveCount(0);
  });

  test('50,000 rows: read without freezing the page', async ({ page }) => {
    test.slow();
    const lines = ['Date,Description,Amount'];
    for (let i = 0; i < 50_000; i++) {
      const d = iso(2026, 1, 1 + Math.floor((i / 50_000) * 340));
      lines.push(`${d},MERCHANT ${i % 1500} STORE,-${(5 + ((i * 7919) % 9000) / 100).toFixed(2)}`);
    }
    for (const [d, s, a] of monthly('NETFLIX.COM 866-579-7172 CA', 1799, 2026, 1, 12, 5)) lines.push(`${d},${s},-${dec(a)}`);
    const text = lines.join('\n') + '\n';
    expect(Buffer.byteLength(text)).toBeLessThan(5 * 1024 * 1024);
    await open(page);
    // A timer in the page measures the longest stall of the main thread while the file is read.
    await page.evaluate(() => {
      const w = window as unknown as { maxGap: number };
      w.maxGap = 0;
      let last = performance.now();
      setInterval(() => {
        const now = performance.now();
        w.maxGap = Math.max(w.maxGap, now - last);
        last = now;
      }, 50);
    });
    const t0 = Date.now();
    await upload(page, [csv('big.csv', text)]);
    await expect(footer(page)).toContainText('Pocket read 50012 transactions', { timeout: 30_000 });
    expect(Date.now() - t0).toBeLessThan(15_000);
    await expect(page.locator('summary', { hasText: 'Netflix' })).toBeVisible();
    const gap = await page.evaluate(() => (window as unknown as { maxGap: number }).maxGap);
    expect(gap, 'longest main-thread stall in ms').toBeLessThan(5_000);
  });

  test('several files with overlapping dates count shared rows once', async ({ page }) => {
    const all = [...monthly('NETFLIX.COM 866-579-7172 CA', 1799, 2026, 1, 12, 5), ...noise()].sort((a, b) => a[0].localeCompare(b[0]));
    const a = all.filter((r) => r[0] <= '2026-08-31');
    const b = all.filter((r) => r[0] >= '2026-06-01');
    await open(page);
    await upload(page, [csv('jan-aug.csv', stdCsv(a)), csv('jun-dec.csv', stdCsv(b))]);
    await expect(footer(page)).toContainText(`Pocket read ${all.length} transactions from 2 files`);
    await expect(page.locator('summary', { hasText: 'Netflix' })).toHaveCount(1);
    await expect(page.getByText('Paying twice')).toHaveCount(0);
  });

  test('more than 24 files and files over 5 MB are refused with a message', async ({ page }) => {
    await open(page);
    await upload(page, Array.from({ length: 25 }, (_, i) => csv(`f${i}.csv`, 'Date,Description,Amount\n2026-01-01,X,-1.00\n')));
    await expect(page.getByRole('alert')).toHaveText('Up to 24 files at once.');
    await upload(page, [csv('huge.csv', 'Date,Description,Amount\n' + 'x'.repeat(5 * 1024 * 1024 + 10))]);
    await expect(page.getByRole('alert')).toHaveText('huge.csv is over 5 MB.');
  });
});

// ---------- the column-mapping step ----------

test.describe('mapping step', () => {
  desktopOnly();

  test('a file with no header row (Wells Fargo-style) maps and reads', async ({ page }) => {
    const rows = [...monthly('MIDTOWN YOGA STUDIO', 8900, 2026, 1, 12, 4), ...noise()].sort((a, b) => a[0].localeCompare(b[0]));
    const text = rows.map(([d, s, a]) => `"${d.slice(5, 7)}/${d.slice(8)}/${d.slice(0, 4)}","-${dec(a)}","*","","${s}"`).join('\n') + '\n';
    await open(page);
    await upload(page, [csv('noheader.csv', text)]);
    await expect(page.getByRole('heading', { name: 'Help Pocket read noheader.csv' })).toBeVisible();
    await page.getByLabel('Description column').selectOption('4');
    await page.getByLabel('Amount column').selectOption('1');
    await page.getByRole('button', { name: 'Use these columns' }).click();
    await expect(footer(page)).toContainText(`Pocket read ${rows.length} transactions`);
    await expect(page.locator('summary', { hasText: /Midtown Yoga Studio/ })).toBeVisible();
  });

  test('day-first choice and "positive numbers" choice are applied', async ({ page }) => {
    const rows = monthly('MIDTOWN YOGA STUDIO', 8900, 2026, 1, 12, 4);
    const text = 'Fecha;Concepto;Importe\n' + rows.map(([d, s, a]) => `${d.slice(8)}/${d.slice(5, 7)}/${d.slice(0, 4)};${s};${dec(a).replace('.', ',')}`).join('\n') + '\n';
    await open(page);
    await upload(page, [csv('pos.csv', text)]);
    await page.getByLabel('Description column').selectOption('1');
    await page.getByLabel('Amount column').selectOption('2');
    await page.getByRole('button', { name: 'Day first (31/12)' }).click();
    await page.getByRole('button', { name: 'positive numbers' }).click();
    await page.getByRole('button', { name: 'Use these columns' }).click();
    await expect(footer(page)).toContainText('Jan 4, 2026 to Dec 4, 2026');
    await expect(page.locator('summary', { hasText: /Midtown Yoga Studio/ })).toContainText('$89.00');
  });

  test('BUG: the mapping step has no debit and credit choice, so credits become unreadable rows', async ({ page }) => {
    const text = 'Fecha;Concepto;Cargo;Abono\n' + [...monthly('MIDTOWN YOGA STUDIO', 8900, 2026, 1, 6, 4).map(([d, s, a]) => `${d};${s};${dec(a)};`), '2026-03-01;NOMINA ACME;;2500.00', '2026-04-01;NOMINA ACME;;2500.00'].join('\n') + '\n';
    await open(page);
    await upload(page, [csv('cargo.csv', text)]);
    await page.getByLabel('Description column').selectOption('1');
    await page.getByRole('button', { name: 'separate debit and credit columns' }).click();
    await page.getByLabel('Debit (money out) column').selectOption('2');
    await page.getByLabel('Credit (money in) column').selectOption('3');
    await page.getByRole('button', { name: 'Use these columns' }).click();
    await expect(footer(page)).toBeVisible();
    // Spec: "three dropdowns (date, description, amount or debit and credit)". The two salary credits should be read.
    await expect(footer(page)).toContainText('Pocket read 8 transactions');
  });
});

// ---------- PDFs ----------

test.describe('PDF statements', () => {
  desktopOnly();

  test('a text PDF is read on the device', async ({ page }) => {
    const lines = ['TEST DATA, NOT A REAL STATEMENT', 'Statement closing date 12/03/2026'];
    for (let m = 1; m <= 11; m++) lines.push(`${String(m).padStart(2, '0')}/05/2026  NETFLIX.COM  17.99`, `${String(m).padStart(2, '0')}/12/2026  SHELL OIL 9062  41.${10 + m}`);
    await open(page);
    await upload(page, [pdf('text.pdf', textPdf(lines))]);
    await expect(footer(page)).toContainText('Pocket read 22 transactions from 1 file');
    await expect(page.locator('summary', { hasText: 'Netflix' })).toContainText('$17.99');
  });

  test('a scanned PDF, a password-protected PDF and a 0-byte PDF each get a message', async ({ page }) => {
    await open(page);
    await upload(page, [
      pdf('scan.pdf', scannedPdf()),
      pdf('locked.pdf', readFileSync(new URL('./fixtures/edge-subs/locked-statement.pdf', import.meta.url))),
      pdf('zero.pdf', Buffer.alloc(0)),
    ]);
    await expect(page.getByText('scan.pdf is a scanned image. Please download a CSV from your bank instead.')).toBeVisible();
    await expect(page.getByText(/Pocket could not find transactions in locked\.pdf/)).toBeVisible();
    await expect(page.getByText(/Pocket could not find transactions in zero\.pdf/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Choose statement files' })).toBeVisible();
  });
});

// ---------- detection on screen ----------

test.describe('detection', () => {
  desktopOnly();

  test('price rise, stopped charge, trial, two accounts and the new flag', async ({ page }) => {
    const rows = [
      ...monthly('NETFLIX.COM 866-579-7172 CA', 1549, 2026, 1, 6, 5),
      ...monthly('NETFLIX.COM LOS GATOS CA', 1799, 2026, 7, 6, 5),
      ...monthly('PELOTON* MEMBERSHIP', 4400, 2026, 1, 7, 8),
      ['2026-09-12', 'HULU 877-8244858 CA', 0] as [string, string, number],
      ...monthly('HULU 877-8244858 CA', 1899, 2026, 10, 3, 1),
      ...monthly('SPOTIFY USA 877-778-1161 NY', 1199, 2026, 1, 12, 3),
      ...monthly('SPOTIFY P2A9C1F3E', 1199, 2026, 1, 12, 21),
      ...noise(),
    ];
    await open(page);
    await upload(page, [csv('mix.csv', stdCsv(rows))]);
    await expect(footer(page)).toBeVisible();
    await expect(page.getByText('Went up from $15.49 to $17.99 in July 2026', { exact: false })).toBeAttached();
    await expect(page.getByRole('region', { name: 'Looks cancelled' }).locator('summary', { hasText: 'Peloton' })).toBeVisible();
    await expect(page.locator('summary', { hasText: 'Hulu' })).toContainText('Trial ended');
    await expect(page.locator('summary', { hasText: 'Hulu' })).toContainText('New');
    await expect(page.locator('summary', { hasText: 'Spotify' })).toHaveCount(2);
    await expect(page.locator('summary', { hasText: 'Spotify' }).first()).toContainText('Paying twice');
    // Totals: Netflix 17.99 + Hulu 18.99 + 2 x Spotify 11.99 = 60.96 a month; Peloton is left out.
    await expect(page.getByText('$60.96')).toBeVisible();
  });

  test('BUG: a weekly charge is listed as four monthly subscriptions flagged "Paying twice"', async ({ page }) => {
    const rows: [string, string, number][] = Array.from({ length: 30 }, (_, i) => [addDays('2026-05-04', 7 * i), 'FRESHBOX MEAL KIT', 6999]);
    await open(page);
    await upload(page, [csv('weekly.csv', stdCsv([...rows, ...noise()]))]);
    await expect(footer(page)).toBeVisible();
    await expect(page.locator('summary', { hasText: /Freshbox Meal Kit/ })).toHaveCount(1);
    await expect(page.locator('summary', { hasText: /Freshbox Meal Kit/ }).first()).toContainText('Weekly');
    await expect(page.getByText('Paying twice')).toHaveCount(0);
    // 69.99 x 52 / 12 = 303.29 a month.
    await expect(page.getByText('$303.29', { exact: true })).toBeVisible();
  });

  test('rent and Zelle are left out; monthly groceries at varying amounts are not a subscription', async ({ page }) => {
    const rows = [...monthly('ZELLE TO LANDLORD RENT', 285000, 2026, 1, 12, 1), ...monthly('VENMO PAYMENT 1023', 4000, 2026, 1, 12, 10), ...noise()];
    await open(page);
    await upload(page, [csv('rent.csv', stdCsv(rows))]);
    await expect(footer(page)).toBeVisible();
    await expect(page.getByText('Pocket found no repeating charges in these files.')).toBeVisible();
  });

  test('BUG: a monthly warehouse-club grocery run is listed as a subscription', async ({ page }) => {
    const amts = [18734, 21290, 15402, 19911, 17320, 22105, 16550, 20012, 18800, 19340, 17777];
    const rows: [string, string, number][] = amts.map((a, i) => [addDays('2026-01-07', 31 * i + (i % 3)), 'COSTCO WHSE #0479 ALHAMBRA CA', a]);
    await open(page);
    await upload(page, [csv('costco.csv', stdCsv([...rows, ...noise()]))]);
    await expect(footer(page)).toBeVisible();
    await expect(page.locator('summary', { hasText: /Costco/i })).toHaveCount(0);
  });
});

// ---------- hide, export, cancel steps, footer ----------

test.describe('actions on the results', () => {
  desktopOnly();

  test('"Not a subscription" hides an item from the totals and Restore brings it back', async ({ page }) => {
    await open(page);
    await page.getByRole('button', { name: 'Try a sample statement' }).click();
    await expect(found(page)).toBeVisible();
    const before = await found(page).textContent();
    await page.locator('summary', { hasText: 'Netflix' }).first().click();
    await page.locator('details[open]').getByRole('button', { name: 'Not a subscription' }).click();
    await expect(page.getByRole('heading', { name: '1 hidden' })).toBeVisible();
    await expect(found(page)).not.toHaveText(before!);
    await page.getByRole('button', { name: 'Restore' }).click();
    await expect(found(page)).toHaveText(before!);
  });

  test('BUG: hiding one of two Spotify accounts hides both', async ({ page }) => {
    const rows = [...monthly('SPOTIFY USA 877-778-1161 NY', 1199, 2026, 1, 12, 3), ...monthly('SPOTIFY P2A9C1F3E', 1699, 2026, 1, 12, 21), ...noise()];
    await open(page);
    await upload(page, [csv('spot.csv', stdCsv(rows))]);
    await expect(page.locator('summary', { hasText: 'Spotify' })).toHaveCount(2);
    await page.locator('summary', { hasText: '$16.99' }).click();
    await page.locator('details[open]').getByRole('button', { name: 'Not a subscription' }).click();
    await expect(page.getByRole('region', { name: /subscriptions?$/ }).locator('summary', { hasText: 'Spotify' })).toHaveCount(1);
  });

  test('BUG: hidden items survive Clear and a reload, and merchant names stay in localStorage', async ({ page }) => {
    await open(page);
    await page.getByRole('button', { name: 'Try a sample statement' }).click();
    await page.locator('summary', { hasText: 'Netflix' }).first().click();
    await page.locator('details[open]').getByRole('button', { name: 'Not a subscription' }).click();
    await page.getByRole('button', { name: 'Clear' }).click();
    // Spec: hidden "for this session"; Clear wipes everything; statement data is not stored.
    expect(await page.evaluate(() => localStorage.getItem('pocket.subs.hidden') ?? '[]')).toBe('[]');
    await page.reload();
    await page.getByRole('button', { name: 'Try a sample statement' }).click();
    await expect(page.locator('summary', { hasText: 'Netflix' }).first()).toBeVisible();
  });

  test('Export downloads the visible list as CSV with the right amounts', async ({ page }) => {
    await open(page);
    await page.getByRole('button', { name: 'Try a sample statement' }).click();
    await expect(found(page)).toBeVisible();
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export' }).click()]);
    expect(dl.suggestedFilename()).toBe('subscriptions.csv');
    const text = readFileSync(await dl.path(), 'utf8');
    expect(text.startsWith('﻿service,cadence,latest_amount,monthly,yearly,first_charge,last_charge,flags')).toBe(true);
    const netflix = text.split('\r\n').find((l) => l.startsWith('Netflix,'));
    expect(netflix).toMatch(/^Netflix,monthly,17\.99,17\.99,215\.88,\d{4}-\d\d-\d\d,\d{4}-\d\d-\d\d,.*price_rise/);
  });

  test('BUG: Export writes merchant names that start with "=" as live spreadsheet formulas', async ({ page }) => {
    await open(page);
    await upload(page, [csv('formula.csv', stdCsv([...monthly('=1+2 FITNESS CLUB', 3000, 2026, 1, 12, 6), ...noise()]))]);
    await expect(page.locator('summary', { hasText: /Fitness Club/i })).toBeVisible();
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export' }).click()]);
    const lines = readFileSync(await dl.path(), 'utf8').split('\r\n').slice(1).filter(Boolean);
    for (const l of lines) expect(l, 'cell starts with a formula character').not.toMatch(/^[=+\-@]/);
  });

  test('cancel steps from the directory, and the no-steps message for unknown merchants', async ({ page }) => {
    await open(page);
    await page.getByRole('button', { name: 'Try a sample statement' }).click();
    await page.locator('summary', { hasText: 'Netflix' }).first().click();
    const d = page.locator('details[open]');
    await expect(d.getByText('How to cancel')).toBeVisible();
    await expect(d.getByText('Sign in to your Netflix account on the web.')).toBeVisible();
    await expect(d.getByText(/help\.netflix\.com/).last()).toBeVisible();
  });

  test('BUG: "How to cancel" shows no link to the cancel page', async ({ page }) => {
    await open(page);
    await page.getByRole('button', { name: 'Try a sample statement' }).click();
    await page.locator('summary', { hasText: 'Netflix' }).first().click();
    // Spec: "the steps and link from data/services.json".
    await expect(page.locator('details[open] a[href="https://help.netflix.com/en/node/407"]')).toBeVisible();
  });

  test('unknown merchant: no cancel steps, raw name title-cased, footer counts the naming', async ({ page }) => {
    const net = netlog(page);
    await open(page);
    await upload(page, [csv('a.csv', stdCsv([...monthly('MIDTOWN YOGA STUDIO', 8900, 2026, 1, 12, 4), ...noise()])), csv('b.csv', stdCsv(monthly('ACME CLOUD STORAGE', 999, 2026, 1, 12, 9)))]);
    await expect(footer(page)).toContainText('from 2 files');
    await expect(footer(page)).toContainText('Nothing was uploaded except the merchant names of 2 services Pocket did not recognize.');
    await page.locator('summary', { hasText: 'Midtown Yoga Studio' }).click();
    await expect(page.locator('details[open]').getByText('Pocket does not have cancel steps for this service.', { exact: false })).toBeVisible();
    await expect(page.locator('summary', { hasText: 'Midtown Yoga Studio' }).getByText('best guess')).toBeVisible();
    expect(net.named()).toHaveLength(1);
    net.check();
  });

  test('BUG: one merchant key over 80 characters makes the whole naming batch fail', async ({ page }) => {
    const ach = 'ORIG CO NAME:ACME MUTUAL INSURANCE CO ORIG ID:9000313004 DESC DATE:261103 CO ENTRY DESCR:PREMIUM SEC:PPD TRACE#:021000021234567 EED:261103 IND ID:P 77812 IND NAME:SAM RIVERA';
    await open(page);
    const named = page.waitForResponse('**/api/ai/name-merchants');
    await upload(page, [csv('ach.csv', stdCsv([...monthly(ach, 21300, 2026, 1, 12, 3), ...monthly('MIDTOWN YOGA STUDIO', 8900, 2026, 1, 12, 4), ...noise()]))]);
    expect((await named).status(), 'naming call status').toBe(200);
    await expect(page.getByRole('region', { name: /subscriptions?$/ }).getByText('best guess').first()).toBeVisible();
  });

  test('BUG: an unknown utility the AI names as a utility is still counted as a subscription', async ({ page }) => {
    await page.route('**/api/ai/name-merchants', async (route) => {
      const { keys } = JSON.parse(route.request().postData() ?? '{}') as { keys: string[] };
      await route.fulfill({ json: { results: keys.map((k) => ({ key: k, name: 'Pasadena Water and Power', category: 'utilities', confidence: 'high' })), provider: 'mock', model: 'mock', prompt: 't' } });
    });
    const amts = [8812, 9120, 10456, 11230, 9876, 8890, 9340, 10011, 9555, 8760, 9010, 9901];
    const rows: [string, string, number][] = amts.map((a, i) => [iso(2026, 1 + i, 12), 'CITY OF PASADENA WTR PWR', a]);
    await open(page);
    await upload(page, [csv('util.csv', stdCsv([...rows, ...noise()]))]);
    await expect(page.locator('summary', { hasText: 'Pasadena Water and Power' })).toBeVisible();
    // Spec step 7: the AI category decides subscription or bill; bills are counted separately.
    await expect(page.getByRole('region', { name: 'Bills' }).locator('summary', { hasText: 'Pasadena Water and Power' })).toBeVisible();
  });

  test('BUG: the summary heading says "1 subscriptions"', async ({ page }) => {
    await open(page);
    await upload(page, [csv('single.csv', stdCsv([...monthly('NETFLIX.COM 866-579-7172 CA', 1799, 2026, 1, 12, 5), ...noise()]))]);
    await expect(page.getByRole('heading', { name: /^1 subscription/ })).toBeVisible();
    await expect(page.getByRole('heading', { name: /^1 subscription/ })).toHaveText('1 subscription');
  });
});

// ---------- languages ----------

test.describe('languages on the subscriptions screen', () => {
  for (const [lang, c] of [
    ['zh-Hant', { title: '訂閱', sample: '試用範例月結單', found: /^\d+ 項訂閱$/, rise: '加價了', dup: '重複付款', cancel: '怎樣取消', step: '在網頁登入你的 Netflix 帳戶。', footer: /^Pocket 從 1 個檔案讀了 684 筆交易/, bills: '帳單', monthly: '每月', notSub: '不是訂閱' }],
    ['zh-Hans', { title: '订阅', sample: '试用示例账单', found: /^\d+ 项订阅$/, rise: '涨价了', dup: '重复付款', cancel: '怎样取消', step: '在网页登录你的 Netflix 账户。', footer: /^Pocket 从 1 个文件读了 684 笔交易/, bills: '账单', monthly: '每月', notSub: '不是订阅' }],
  ] as const) {
    test(`sample statement in ${lang}`, async ({ page }) => {
      await setLang(page, lang);
      await page.goto('#/subs');
      await expect(page.getByRole('heading', { name: c.title, level: 1 })).toBeVisible();
      await page.getByRole('button', { name: c.sample }).click();
      await expect(page.getByRole('heading', { name: c.found })).toBeVisible();
      await expect(page.getByText(c.rise).first()).toBeVisible();
      await expect(page.getByText(c.dup).first()).toBeVisible();
      await expect(page.getByRole('heading', { name: c.bills })).toBeVisible();
      await expect(page.getByText(c.footer)).toBeVisible();
      await page.locator('summary', { hasText: 'Netflix' }).first().click();
      const d = page.locator('details[open]');
      await expect(d.getByText(c.cancel)).toBeVisible();
      await expect(d.getByText(c.step)).toBeVisible();
      await expect(d.getByText(c.monthly).first()).toBeVisible();
      await expect(d.getByRole('button', { name: c.notSub })).toBeVisible();
      // No English flag labels or cadence names leak into the Chinese screen.
      for (const en of ['Price went up', 'Paying twice', 'Monthly', 'How to cancel', 'Not a subscription', 'Pocket read']) await expect(page.getByText(en, { exact: false })).toHaveCount(0);
    });
  }
});
