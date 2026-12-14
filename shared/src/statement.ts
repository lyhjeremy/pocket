// Reads bank and card CSV exports into statement rows, on the device (specs/subscriptions.md).
import type { StatementRow } from './recurring';

export const COLUMN_NAMES = {
  date: ['date', 'posted date', 'posting date', 'transaction date', 'trans date', 'post date', 'trans. date', '交易日期', '日期', '記賬日期', '记账日期'],
  description: ['description', 'payee', 'merchant', 'details', 'name', 'memo', 'transaction description', 'merchant name', '描述', '摘要', '商戶', '商户', '交易描述'],
  amount: ['amount', 'transaction amount', 'amount (usd)', '金額', '金额', '交易金額', '交易金额'],
  debit: ['debit', 'withdrawals', 'withdrawal', 'charge', 'charges', 'debits', 'money out', '支出', '提款'],
  credit: ['credit', 'deposits', 'deposit', 'payment', 'payments', 'credits', 'money in', '存入', '收入'],
};

export type ColumnRole = keyof typeof COLUMN_NAMES;

export interface Mapping {
  date: number;
  description: number;
  amount?: number;
  debit?: number;
  credit?: number;
  dateOrder: 'MDY' | 'DMY' | 'YMD' | 'MON';
  chargesNegative: boolean;
}

export interface ParseResult {
  rows: StatementRow[];
  unread: string[];
  header: string[];
  mapping: Mapping | null;
  needsMapping: boolean;
  reason?: 'columns' | 'date_order';
  preview: string[][];
}

/** Decodes bytes as UTF-8 (BOM allowed), falling back to Windows-1252 when UTF-8 is not valid. */
export function decodeBytes(bytes: Uint8Array): string {
  // UTF-16 with a byte order mark (Excel's "Unicode text").
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes).replace(/^﻿/, '');
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

/** Splits text into records on line breaks that are not inside a quoted field. */
export function splitRecords(text: string): string[] {
  const out: string[] = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') q = !q;
    if (!q && (ch === '\n' || ch === '\r')) {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

export function detectDelimiter(text: string): string {
  const lines = splitRecords(text).slice(0, 20);
  let best = ',';
  let bestScore = -1;
  for (const d of [',', ';', '\t']) {
    const counts = lines.map((l) => splitLine(l, d).length).filter((n) => n > 1);
    if (counts.length === 0) continue;
    const mode = counts.sort((a, b) => counts.filter((x) => x === b).length - counts.filter((x) => x === a).length)[0];
    const score = counts.filter((c) => c === mode).length * mode;
    if (score > bestScore) {
      bestScore = score;
      best = d;
    }
  }
  return best;
}

export function splitLine(line: string, d: string): string[] {
  const out: string[] = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') q = false;
      else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === d) {
      out.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

function roleOf(cell: string): ColumnRole | null {
  const c = cell.toLowerCase().replace(/\s+/g, ' ').trim();
  for (const role of Object.keys(COLUMN_NAMES) as ColumnRole[]) if (COLUMN_NAMES[role].includes(c)) return role;
  return null;
}

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };

export function parseDate(s: string, order: Mapping['dateOrder']): string | null {
  const t = s.trim();
  let y: number, m: number, d: number;
  let r: RegExpExecArray | null;
  if ((r = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(t))) [y, m, d] = [Number(r[1]), Number(r[2]), Number(r[3])];
  else if ((r = /^(\d{4})年(\d{1,2})月(\d{1,2})日/.exec(t))) [y, m, d] = [Number(r[1]), Number(r[2]), Number(r[3])];
  else if ((r = /^([A-Za-z]{3,4})\.? (\d{1,2}),? (\d{4})/.exec(t))) {
    m = MONTHS[r[1].toLowerCase()];
    d = Number(r[2]);
    y = Number(r[3]);
  } else if ((r = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})(?:[ T]\d{1,2}:\d{2}(?::\d{2})?(?: ?[AP]M)?)?$/i.exec(t))) {
    const a = Number(r[1]);
    const b = Number(r[2]);
    y = Number(r[3]);
    if (y < 100) y += 2000;
    [m, d] = order === 'DMY' ? [b, a] : [a, b];
  } else return null;
  if (!m || m < 1 || m > 12 || d < 1 || d > 31 || y < 1990 || y > 2100) return null;
  const iso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCDate() === d ? iso : null;
}

export function parseAmount(s: string): number | null {
  let t = s.trim();
  if (!t) return null;
  let neg = false;
  if (/^\(.*\)$/.test(t)) {
    neg = true;
    t = t.slice(1, -1);
  }
  if (/-$/.test(t)) {
    neg = true;
    t = t.slice(0, -1);
  }
  t = t.replace(/\s*\b(?:CR|DR)\.?$/i, '');
  t = t.replace(/[$€£¥\s]|USD|HKD|CNY|RMB|元/g, '');
  if (t.startsWith('-')) {
    neg = !neg;
    t = t.slice(1);
  }
  if (t.startsWith('+')) t = t.slice(1);
  // "1.234,56" European style.
  if (/^\d{1,3}(\.\d{3})*,\d{2}$/.test(t)) t = t.replace(/\./g, '').replace(',', '.');
  else if (/^\d+,\d{1,2}$/.test(t)) t = t.replace(',', '.');
  t = t.replace(/,/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  const [w, f = ''] = t.split('.');
  const minor = Number(w) * 100 + Number(f.padEnd(2, '0'));
  return neg ? -minor : minor;
}

function detectDateOrder(values: string[]): { order: Mapping['dateOrder']; ambiguous: boolean } {
  let slash = 0;
  let firstOver12 = false;
  let secondOver12 = false;
  for (const v of values) {
    const r = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})(?:[ T]\d{1,2}:\d{2}(?::\d{2})?(?: ?[AP]M)?)?$/i.exec(v.trim());
    if (!r) continue;
    slash++;
    if (Number(r[1]) > 12) firstOver12 = true;
    if (Number(r[2]) > 12) secondOver12 = true;
  }
  if (slash === 0) return { order: values.some((v) => /^[A-Za-z]{3}/.test(v.trim())) ? 'MON' : 'YMD', ambiguous: false };
  if (firstOver12 && !secondOver12) return { order: 'DMY', ambiguous: false };
  if (secondOver12) return { order: 'MDY', ambiguous: false };
  return { order: 'MDY', ambiguous: true };
}

const MERCHANT_HINT = /NETFLIX|SPOTIFY|AMAZON|AMZN|UBER|STARBUCKS|TARGET|WALMART|APPLE|GOOGLE|COSTCO|SHELL|CHEVRON|MCDONALD|DOORDASH|LYFT|TRADER JOE|SAFEWAY|CVS|WALGREENS|H MART|99 RANCH|PAYPAL|SQ \*|TST\*/i;
const PAYROLL_HINT = /PAYROLL|DIRECT DEP|DIR DEP|SALARY|DEPOSIT/i;

export interface CsvOptions {
  mapping?: Partial<Mapping>;
  usLayout?: boolean;
}

export function parseCsv(text: string, opts: CsvOptions = {}): ParseResult {
  const d = detectDelimiter(text);
  const lines = splitRecords(text).filter((l) => l.trim().length > 0);
  const table = lines.map((l) => splitLine(l, d));
  let headerIdx = -1;
  for (let i = 0; i < Math.min(15, table.length); i++) {
    const roles = table[i].map(roleOf).filter(Boolean);
    if (new Set(roles).size >= 2) {
      headerIdx = i;
      break;
    }
  }
  // A mapping chosen by the person also works for a file whose header Pocket does not recognize, or that has none.
  const manual = opts.mapping?.date !== undefined && opts.mapping?.description !== undefined;
  if (headerIdx < 0 && manual && table.length) {
    const first = table[0][opts.mapping!.date!] ?? '';
    headerIdx = parseDate(first, opts.mapping!.dateOrder ?? 'MDY') ? -1 : 0;
  }
  const header = headerIdx >= 0 ? table[headerIdx] : [];
  const body = table.slice(headerIdx + 1);
  const preview = body.slice(0, 5);
  const idx = (role: ColumnRole) => header.findIndex((c) => roleOf(c) === role);
  const m: Partial<Mapping> = {
    date: idx('date'),
    description: idx('description'),
    amount: idx('amount'),
    debit: idx('debit'),
    credit: idx('credit'),
    ...opts.mapping,
  };
  const hasAmount = (m.amount ?? -1) >= 0 || (m.debit ?? -1) >= 0;
  if ((headerIdx < 0 && !manual) || (m.date ?? -1) < 0 || (m.description ?? -1) < 0 || !hasAmount) {
    return { rows: [], unread: [], header, mapping: null, needsMapping: true, reason: 'columns', preview: table.slice(0, 5) };
  }
  const dateVals = body.map((r) => r[m.date!] ?? '');
  const det = detectDateOrder(dateVals);
  const dateOrder = opts.mapping?.dateOrder ?? det.order;
  if (det.ambiguous && !opts.mapping?.dateOrder && opts.usLayout === false) {
    return { rows: [], unread: [], header, mapping: null, needsMapping: true, reason: 'date_order', preview };
  }

  // Sign convention for a single amount column: charges are the side where known merchants sit.
  let chargesNegative = opts.mapping?.chargesNegative ?? true;
  if (opts.mapping?.chargesNegative === undefined && (m.amount ?? -1) >= 0) {
    let neg = 0;
    let pos = 0;
    let payNeg = 0;
    let payPos = 0;
    for (const r of body) {
      const a = parseAmount(r[m.amount!] ?? '');
      const desc = r[m.description!] ?? '';
      if (a === null) continue;
      if (MERCHANT_HINT.test(desc)) a < 0 ? neg++ : pos++;
      if (PAYROLL_HINT.test(desc)) a < 0 ? payNeg++ : payPos++;
    }
    if (pos > neg || payNeg > payPos) chargesNegative = false;
    if (neg === 0 && pos === 0) {
      // No merchant hints: most rows of a card or bank file are charges.
      const all = body.map((r) => parseAmount(r[m.amount!] ?? '')).filter((x): x is number => x !== null);
      chargesNegative = all.filter((x) => x < 0).length >= all.filter((x) => x > 0).length;
    }
  }

  const mapping: Mapping = { date: m.date!, description: m.description!, amount: m.amount, debit: m.debit, credit: m.credit, dateOrder, chargesNegative };
  const rows: StatementRow[] = [];
  const unread: string[] = [];
  for (const r of body) {
    const date = parseDate(r[mapping.date] ?? '', dateOrder);
    const description = (r[mapping.description] ?? '').replace(/[\r\n]+/g, ' ').trim();
    let amount: number | null = null;
    if ((mapping.amount ?? -1) >= 0) {
      const cell = r[mapping.amount!] ?? '';
      const a = parseAmount(cell);
      // "CR" marks a credit and "DR" a charge, whatever sign the file uses.
      if (a !== null) amount = /\bCR\.?\s*$/i.test(cell) ? Math.abs(a) : /\bDR\.?\s*$/i.test(cell) ? -Math.abs(a) : chargesNegative ? a : -a;
    } else {
      const deb = parseAmount(r[mapping.debit!] ?? '');
      const cre = (mapping.credit ?? -1) >= 0 ? parseAmount(r[mapping.credit!] ?? '') : null;
      if (deb !== null && deb !== 0) amount = -Math.abs(deb);
      else if (cre !== null && cre !== 0) amount = Math.abs(cre);
      else if (deb === 0 || cre === 0) amount = 0;
    }
    if (!date || !description || amount === null) {
      unread.push(r.join(d === '\t' ? '  ' : d).replace(/[\r\n]+/g, ' '));
      continue;
    }
    rows.push({ date, description, amount_minor: amount });
  }
  return { rows, unread, header, mapping, needsMapping: false, preview };
}

/** Merges rows from several files and drops exact duplicates from overlapping statements. */
export function mergeRows(files: StatementRow[][]): StatementRow[] {
  const seen = new Map<string, number>();
  const out: StatementRow[] = [];
  for (const rows of files) {
    const local = new Map<string, number>();
    for (const r of rows) {
      const k = `${r.date}|${r.description.toUpperCase()}|${r.amount_minor}`;
      local.set(k, (local.get(k) ?? 0) + 1);
      // Same row repeated inside one file is kept; across files it counts once.
      if ((local.get(k) ?? 0) > (seen.get(k) ?? 0)) out.push(r);
    }
    for (const [k, n] of local) seen.set(k, Math.max(seen.get(k) ?? 0, n));
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}
