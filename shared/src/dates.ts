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

// US federal holidays as observed, 2026 to 2028 (OPM schedule).
export const US_HOLIDAYS = new Set([
  '2026-01-01', '2026-01-19', '2026-02-16', '2026-05-25', '2026-06-19', '2026-07-03', '2026-09-07', '2026-10-12', '2026-11-11', '2026-11-26', '2026-12-25',
  '2027-01-01', '2027-01-18', '2027-02-15', '2027-05-31', '2027-06-18', '2027-07-05', '2027-09-06', '2027-10-11', '2027-11-11', '2027-11-25', '2027-12-24',
  '2027-12-31', '2028-01-17', '2028-02-21', '2028-05-29', '2028-06-19', '2028-07-04', '2028-09-04', '2028-10-09', '2028-11-10', '2028-11-23', '2028-12-25',
]);

export function isBusinessDay(iso: string): boolean {
  const dow = new Date(dayNumber(iso) * 86400000).getUTCDay();
  return dow !== 0 && dow !== 6 && !US_HOLIDAYS.has(iso);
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
export function dateSpellings(iso: string): string[] {
  const [y, m, d] = iso.split('-').map(Number);
  const mm = String(m).padStart(2, '0');
  const dd = String(d).padStart(2, '0');
  const month = MONTHS[m - 1];
  const mon = month.slice(0, 3);
  const yy = String(y).slice(2);
  return [
    iso, `${m}/${d}/${y}`, `${mm}/${dd}/${y}`, `${m}/${d}/${yy}`, `${mm}/${dd}/${yy}`, `${m}-${d}-${y}`, `${mm}-${dd}-${y}`,
    `${month} ${d}, ${y}`, `${month} ${d} ${y}`, `${mon} ${d}, ${y}`, `${mon}. ${d}, ${y}`, `${mon} ${d} ${y}`, `${d} ${month} ${y}`, `${d} ${mon} ${y}`,
    `${month} ${d}`, `${mon} ${d}`, `${mon}. ${d}`,
    `${y}年${m}月${d}日`, `${y}年${mm}月${dd}日`, `${m}月${d}日`, `${y}/${mm}/${dd}`, `${y}.${mm}.${dd}`,
  ];
}

export function dateAppearsIn(iso: string, text: string): boolean {
  const t = text.toLowerCase().replace(/\s+/g, ' ');
  return dateSpellings(iso).some((s) => {
    const needle = s.toLowerCase();
    const i = t.indexOf(needle);
    if (i < 0) return false;
    // Avoid "1/2/2026" matching inside "11/2/2026".
    const before = t[i - 1] ?? ' ';
    const after = t[i + needle.length] ?? ' ';
    return !/\d/.test(before) && !/\d/.test(after);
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
