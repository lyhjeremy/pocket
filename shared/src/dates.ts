// Calendar helpers on plain YYYY-MM-DD strings, in UTC days, with US federal holidays for business days.

export function dayNumber(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / 86400000);
}

export function fromDayNumber(n: number): string {
  return new Date(n * 86400000).toISOString().slice(0, 10);
}

export function addDays(iso: string, days: number): string {
  return fromDayNumber(dayNumber(iso) + days);
}

export function isValidIso(iso: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  return fromDayNumber(dayNumber(iso)) === iso;
}

// US federal holidays as observed (OPM rules): a Saturday holiday is observed on the Friday before, a Sunday one on the Monday after.
function nthWeekday(y: number, month: number, weekday: number, n: number): string {
  const first = new Date(Date.UTC(y, month - 1, 1)).getUTCDay();
  const day = 1 + ((weekday - first + 7) % 7) + (n - 1) * 7;
  return `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}
function lastWeekday(y: number, month: number, weekday: number): string {
  const last = new Date(Date.UTC(y, month, 0));
  const back = (last.getUTCDay() - weekday + 7) % 7;
  return fromDayNumber(Math.floor(last.getTime() / 86400000) - back);
}
function observed(iso: string): string {
  const dow = new Date(dayNumber(iso) * 86400000).getUTCDay();
  return dow === 6 ? addDays(iso, -1) : dow === 0 ? addDays(iso, 1) : iso;
}
const holidayCache = new Map<number, Set<string>>();
export function usHolidays(y: number): Set<string> {
  let set = holidayCache.get(y);
  if (set) return set;
  const fixed = (m: number, d: number) => observed(`${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
  set = new Set([
    fixed(1, 1), nthWeekday(y, 1, 1, 3), nthWeekday(y, 2, 1, 3), lastWeekday(y, 5, 1), fixed(6, 19), fixed(7, 4),
    nthWeekday(y, 9, 1, 1), nthWeekday(y, 10, 1, 2), fixed(11, 11), nthWeekday(y, 11, 4, 4), fixed(12, 25),
    observed(`${y + 1}-01-01`), // New Year's Day on a Saturday is observed on December 31
  ].filter((d) => d.startsWith(String(y))));
  holidayCache.set(y, set);
  return set;
}

export function isBusinessDay(iso: string): boolean {
  const dow = new Date(dayNumber(iso) * 86400000).getUTCDay();
  return dow !== 0 && dow !== 6 && !usHolidays(Number(iso.slice(0, 4))).has(iso);
}

export function addBusinessDays(iso: string, days: number): string {
  let d = iso;
  let left = days;
  while (left > 0) {
    d = addDays(d, 1);
    if (isBusinessDay(d)) left--;
  }
  return d;
}

export type ActBy =
  | { type: 'fixed'; date: string }
  | { type: 'relative'; days: number; business_days: boolean; from: 'receipt' | 'document_date'; document_date?: string | null };

export interface ActByResult {
  date: string | null;
  basis: 'fixed' | 'from_document_date' | 'from_receipt' | 'unconfirmed';
  days?: number;
  business_days?: boolean;
  from_date?: string;
}

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

/** Every way a date may be written in a document, used to check a fixed date appears in the text. */
export function dateSpellings(iso: string): { text: string; yearless: boolean }[] {
  const [y, m, d] = iso.split('-').map(Number);
  const mm = String(m).padStart(2, '0');
  const dd = String(d).padStart(2, '0');
  const month = MONTHS[m - 1];
  const mon = month.slice(0, 3);
  const yy = String(y).slice(2);
  const full = [iso, `${m}/${d}/${y}`, `${mm}/${dd}/${y}`, `${m}/${d}/${yy}`, `${mm}/${dd}/${yy}`, `${m}-${d}-${y}`, `${mm}-${dd}-${y}`,
    `${y}年${m}月${d}日`, `${y}年${mm}月${dd}日`, `${y}/${mm}/${dd}`, `${y}/${m}/${d}`, `${y}.${mm}.${dd}`, `${y}.${m}.${d}`];
  for (const mo of [month, mon, `${mon}.`]) {
    for (const day of [String(d), dd]) full.push(`${mo} ${day}, ${y}`, `${mo} ${day} ${y}`, `${day} ${mo} ${y}`, `${day} ${mo}, ${y}`);
  }
  const yearless = [`${month} ${d}`, `${mon} ${d}`, `${mon}. ${d}`, `${month} ${dd}`, `${mon} ${dd}`, `${m}月${d}日`];
  return [...full.map((text) => ({ text, yearless: false })), ...yearless.map((text) => ({ text, yearless: true }))];
}

export function dateAppearsIn(iso: string, text: string): boolean {
  const t = text.toLowerCase().replace(/\s+/g, ' ');
  return dateSpellings(iso).some(({ text: s, yearless }) => {
    const needle = s.toLowerCase();
    let i = t.indexOf(needle);
    while (i >= 0) {
      // Avoid "1/2/2026" matching inside "11/2/2026", and a year-less "January 5" matching "January 5, 2026".
      const before = t[i - 1] ?? ' ';
      const rest = t.slice(i + needle.length);
      const ok = !/[\d]/.test(before) && !/^\d/.test(rest) && !(/[a-z]/.test(needle[0]) && /[a-z]/.test(before)) &&
        !(yearless && /^(?:,? ?\d{4}|年)/.test(rest)) && !(yearless && /\d年$/.test(t.slice(0, i)));
      if (ok) return true;
      i = t.indexOf(needle, i + 1);
    }
    return false;
  });
}

/** Computes the act-by date in code from the model's rule (specs/paperwork.md). */
export function computeActBy(rule: ActBy | null, receiptDate: string, text: string): ActByResult {
  if (!rule) return { date: null, basis: 'unconfirmed' };
  if (rule.type === 'fixed') {
    if (isValidIso(rule.date) && dateAppearsIn(rule.date, text)) return { date: rule.date, basis: 'fixed' };
    return { date: null, basis: 'unconfirmed' };
  }
  let from = receiptDate;
  let basis: ActByResult['basis'] = 'from_receipt';
  if (rule.from === 'document_date' && rule.document_date && isValidIso(rule.document_date) && dateAppearsIn(rule.document_date, text)) {
    from = rule.document_date;
    basis = 'from_document_date';
  }
  if (!Number.isInteger(rule.days) || rule.days < 0 || rule.days > 366) return { date: null, basis: 'unconfirmed' };
  const date = rule.business_days ? addBusinessDays(from, rule.days) : addDays(from, rule.days);
  return { date, basis, days: rule.days, business_days: rule.business_days, from_date: from };
}
