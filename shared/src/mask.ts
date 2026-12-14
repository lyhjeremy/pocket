// Masks account-type numbers in the browser before document text is sent (specs/paperwork.md).
import { normalizeWithIndex, PHONE_SRC } from './text';

export type MaskKind = 'CARD' | 'SSN' | 'ACCOUNT' | 'ROUTING';

export interface MaskResult {
  text: string;
  map: { placeholder: string; kind: MaskKind; value: string }[];
}

export function luhnOk(digits: string): boolean {
  let sum = 0;
  let alt = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = digits.charCodeAt(i) - 48;
    if (alt) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    alt = !alt;
  }
  return sum % 10 === 0;
}

const ACCOUNT_LABELS = [
  'account number', 'account no\\.?', 'account #', 'account', 'acct\\.?(?: no\\.?| #)?', 'member id', 'member no\\.?', 'policy(?: number| no\\.?| #)?',
  'claim(?: number| no\\.?| #)?', 'case(?: number| no\\.?| #)?', 'citation(?: number| no\\.?| #)?', 'juror id', 'juror number', 'badge(?: number)?',
  'reference(?: number| no\\.?| #)?', 'ref\\.?(?: no\\.?| #)?', 'invoice(?: number| no\\.?| #)?', 'customer(?: number| no\\.?| id)', 'notice number',
  'confirmation(?: number| no\\.?)', 'tracking(?: number| no\\.?)?', 'loan(?: number| no\\.?)', 'medi-cal id', 'medicare(?: number| id)?',
  'patient id', 'mrn', 'docket(?: number| no\\.?)?', 'license(?: number| no\\.?)', 'plate(?: number)?', 'card number', 'card no\\.?',
  'a-number', 'alien (?:registration )?number', 'uscis(?: number| #)?', 'receipt number', 'ein', 'employer id(?:entification number)?',
  '帳號', '账号', '帳戶號碼', '账户号码', '帳戶', '账户', '卡號', '卡号', '編號', '编号', '會員編號', '会员编号', '保單號碼', '保单号码',
  '案件編號', '案件编号', '參考編號', '参考编号', '證件號碼', '证件号码',
];
const LABEL_RE = new RegExp(`(?<![a-z])(${ACCOUNT_LABELS.join('|')})(?![a-z])`, 'giu');
const SSN_LABEL = String.raw`(?<![a-z])(?:ssn|ss ?#|ss no\.?|social security(?: number| no\.?| #)?(?: \(ssn\))?|itin|taxpayer id(?:entification)?(?: number)?|社會安全(?:號碼|號)?|社会安全(?:号码|号)?|社安號碼|社安号码|社會保障號碼|社会保障号码)`;
const ROUTING_LABEL = String.raw`(?<![a-z])(?:routing(?: number| no\.?| #)?|aba(?: number| no\.?)?|rtn|路由號碼|路由号码)`;
// Up to 20 characters of words between a label and its number ("is", "on file", "為", ": #"), with no digits, money signs or line breaks.
const FILLER = String.raw`[^\d\n$€£¥]{0,20}?`;
const PHONE_WORDS = /phone|call|tel|fax|text|電話|电话|致電|致电|手機|手机/i;

const PHONE_RE = new RegExp(PHONE_SRC, 'g');
// Dates with separators.
const DATE_RE = /\b\d{1,4}[/.-]\d{1,2}[/.-]\d{1,4}\b/g;
// Money: a currency sign or code next to a number, or a number with cents.
const MONEY_RE = /(?:[$€£¥]|US\$|HK\$|NT\$|\b(?:USD|HKD|CNY|RMB|TWD|EUR|GBP|JPY)\s?)\s?\d[\d,]*(?:\.\d+)?|\b\d{1,3}(?:,\d{3})+(?:\.\d{2})?\b|\b\d+\.\d{2}\b/g;

function spans(re: RegExp, text: string): [number, number][] {
  const out: [number, number][] = [];
  for (const m of text.matchAll(re)) out.push([m.index!, m.index! + m[0].length]);
  return out;
}

function overlaps(a: [number, number], list: [number, number][]): boolean {
  return list.some(([s, e]) => a[0] < e && s < a[1]);
}

/**
 * Replaces card, SSN, routing and account-type numbers with placeholders. The text is normalized first
 * (full-width digits, odd spaces and dashes) for matching; the text returned keeps every other character as written.
 */
export function maskText(raw: string): MaskResult {
  const norm = normalizeWithIndex(raw);
  const input = norm.text;
  const found: { start: number; end: number; kind: MaskKind; value: string }[] = [];
  const phones = spans(PHONE_RE, input);
  const dates = spans(DATE_RE, input);
  const money = spans(MONEY_RE, input);
  const taken = (s: number, e: number) => found.some((f) => s < f.end && f.start < e);
  const add = (start: number, end: number, kind: MaskKind) => {
    if (end > start && !taken(start, end)) found.push({ start, end, kind, value: input.slice(start, end) });
  };

  // SSN: NNN-NN-NNNN (dashes, spaces or dots) anywhere, or 9 digits after an SSN or ITIN label.
  for (const m of input.matchAll(/(?<![\d-])\d{3}([- .])\d{2}\1\d{4}(?![\d-])/g)) {
    const s: [number, number] = [m.index!, m.index! + m[0].length];
    if (!overlaps(s, phones)) add(s[0], s[1], 'SSN');
  }
  for (const m of input.matchAll(new RegExp(`${SSN_LABEL}${FILLER}(\\d{3}[- .]?\\d{2}[- .]?\\d{4})(?!\\d)`, 'giu'))) {
    const start = m.index! + m[0].length - m[1].length;
    add(start, start + m[1].length, 'SSN');
  }
  // Routing: 9 digits, optionally in groups of three, after "routing", "ABA" or "RTN".
  for (const m of input.matchAll(new RegExp(`${ROUTING_LABEL}${FILLER}(\\d{3} ?\\d{3} ?\\d{3})(?!\\d)`, 'giu'))) {
    const start = m.index! + m[0].length - m[1].length;
    add(start, start + m[1].length, 'ROUTING');
  }
  // Cards: 13 to 19 digits with spaces, dashes, dots or a line break between groups. Luhn-valid runs are cards;
  // grouped runs that fail Luhn (a typo or an OCR slip) are still masked as accounts.
  for (const m of input.matchAll(/(?<![\d-])\d(?:[ .\n-]{0,2}\d){12,18}(?![\d-])/g)) {
    const s: [number, number] = [m.index!, m.index! + m[0].length];
    const digits = m[0].replace(/\D/g, '');
    if (digits.length < 13 || digits.length > 19 || overlaps(s, phones) || overlaps(s, dates) || overlaps(s, money)) continue;
    if (luhnOk(digits)) add(s[0], s[1], 'CARD');
    else if (/\D/.test(m[0])) add(s[0], s[1], 'ACCOUNT');
  }
  // Labelled identifiers: after a label and a few words, an ID of 6 or more letters and digits with at least 4 digits,
  // which may be written in groups separated by single spaces or dashes.
  for (const m of input.matchAll(LABEL_RE)) {
    const after = m.index! + m[0].length;
    const rest = input.slice(after, after + 80);
    const id = new RegExp(`^(${FILLER})(#?)([A-Z]{0,3}\\d[A-Z0-9]*(?:-[A-Z0-9]+| \\d[A-Z0-9]*)*)`, 'i').exec(rest);
    if (!id) continue;
    let value = id[3];
    let start = after + id[1].length + id[2].length;
    // Drop trailing groups that belong to a date, a phone number or an amount.
    while (value.length) {
      const span: [number, number] = [start, start + value.length];
      if (!overlaps(span, dates) && !overlaps(span, money) && !(overlaps(span, phones) && PHONE_WORDS.test(id[1] + m[0]))) break;
      const cut = Math.max(value.lastIndexOf(' '), value.lastIndexOf('-'));
      value = cut > 0 ? value.slice(0, cut) : '';
    }
    const end = start + value.length;
    if (/^[.,]\d/.test(input.slice(end))) continue; // an amount such as 123456.78
    if (value.replace(/[ -]/g, '').length >= 6 && (value.match(/\d/g) ?? []).length >= 4) add(start, end, 'ACCOUNT');
  }
  // Any other run of 10 or more digits that is not a phone number, a date or an amount.
  for (const m of input.matchAll(/(?<![\d.,])\d{10,}(?![\d]|[.,]\d)/g)) {
    const s: [number, number] = [m.index!, m.index! + m[0].length];
    if (overlaps(s, dates) || overlaps(s, money)) continue;
    const isPhoneShape = m[0].length === 10 || (m[0].length === 11 && m[0].startsWith('1'));
    if (isPhoneShape && PHONE_WORDS.test(input.slice(Math.max(0, s[0] - 24), s[0]))) continue;
    add(s[0], s[1], 'ACCOUNT');
  }

  found.sort((a, b) => a.start - b.start);
  const counters: Record<MaskKind, number> = { CARD: 0, SSN: 0, ACCOUNT: 0, ROUTING: 0 };
  const byValue = new Map<string, string>();
  const map: MaskResult['map'] = [];
  let out = '';
  let pos = 0;
  for (const f of found) {
    // Back to positions in the original text, so everything outside a masked number stays exactly as written.
    const start = norm.index[f.start];
    const end = norm.index[f.end - 1] + (raw.codePointAt(norm.index[f.end - 1])! > 0xffff ? 2 : 1);
    const value = raw.slice(start, end);
    let ph = byValue.get(f.kind + f.value);
    if (!ph) {
      counters[f.kind] += 1;
      ph = `[${f.kind}-${counters[f.kind]}]`;
      byValue.set(f.kind + f.value, ph);
      map.push({ placeholder: ph, kind: f.kind, value });
    }
    out += raw.slice(pos, start) + ph;
    pos = end;
  }
  out += raw.slice(pos);
  return { text: out, map };
}

/** Puts the real values back for display on the device. */
export function unmask(text: string, map: MaskResult['map']): string {
  let t = text;
  for (const m of map) t = t.split(m.placeholder).join(m.value);
  return t;
}
