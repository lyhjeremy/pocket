// Masks account-type numbers in the browser before document text is sent (specs/paperwork.md).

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
  'patient id', 'mrn', 'docket(?: number| no\\.?)?', 'license(?: number| no\\.?)', 'plate(?: number)?',
  '帳號', '账号', '帳戶號碼', '账户号码', '編號', '编号', '會員編號', '会员编号', '保單號碼', '保单号码', '案件編號', '案件编号', '參考編號', '参考编号',
];
const LABEL_RE = new RegExp(`(${ACCOUNT_LABELS.join('|')})\\s*[:：#]?\\s*`, 'giu');

// A phone number: optional +1, 10 digits in 3-3-4 groups, or 1-800 style.
const PHONE_RE = /(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/g;
// Dates with separators.
const DATE_RE = /\b\d{1,4}[/.-]\d{1,2}[/.-]\d{1,4}\b/g;

function spans(re: RegExp, text: string): [number, number][] {
  const out: [number, number][] = [];
  for (const m of text.matchAll(re)) out.push([m.index!, m.index! + m[0].length]);
  return out;
}

function overlaps(a: [number, number], list: [number, number][]): boolean {
  return list.some(([s, e]) => a[0] < e && s < a[1]);
}

export function maskText(input: string): MaskResult {
  const found: { start: number; end: number; kind: MaskKind; value: string }[] = [];
  const phones = spans(PHONE_RE, input);
  const dates = spans(DATE_RE, input);
  const taken = (s: number, e: number) => found.some((f) => s < f.end && f.start < e);
  const add = (start: number, end: number, kind: MaskKind) => {
    if (!taken(start, end)) found.push({ start, end, kind, value: input.slice(start, end) });
  };

  // SSN: NNN-NN-NNNN anywhere, or 9 digits next to an SSN label.
  for (const m of input.matchAll(/\b\d{3}-\d{2}-\d{4}\b/g)) add(m.index!, m.index! + m[0].length, 'SSN');
  for (const m of input.matchAll(/(SSN|social security(?: number| no\.?)?|社會安全(?:號碼)?|社会安全(?:号码)?)\s*[:：#]?\s*(\d{3}\s?\d{2}\s?\d{4})\b/giu)) {
    const start = m.index! + m[0].length - m[2].length;
    add(start, start + m[2].length, 'SSN');
  }
  // Routing: 9 digits next to "routing" or "ABA".
  for (const m of input.matchAll(/(routing(?: number| no\.?)?|ABA)\s*[:：#]?\s*(\d{9})\b/gi)) {
    const start = m.index! + m[0].length - m[2].length;
    add(start, start + 9, 'ROUTING');
  }
  // Cards: 13 to 19 digits with optional spaces or dashes, passing Luhn.
  for (const m of input.matchAll(/\b\d(?:[ -]?\d){12,18}\b/g)) {
    const digits = m[0].replace(/\D/g, '');
    if (digits.length >= 13 && digits.length <= 19 && luhnOk(digits)) add(m.index!, m.index! + m[0].length, 'CARD');
  }
  // Labelled identifiers: a run of 6+ letters, digits or dashes with at least 4 digits, after a label.
  for (const m of input.matchAll(LABEL_RE)) {
    const after = m.index! + m[0].length;
    const rest = input.slice(after);
    const id = /^[A-Z0-9][A-Z0-9-]{5,}/i.exec(rest);
    if (id && (id[0].match(/\d/g) ?? []).length >= 4) {
      const end = after + id[0].replace(/-+$/, '').length;
      if (!overlaps([after, end], dates)) add(after, end, 'ACCOUNT');
    }
  }
  // Any other run of 10 or more digits that is not a phone number or a date.
  for (const m of input.matchAll(/\b\d{10,}\b/g)) {
    const s: [number, number] = [m.index!, m.index! + m[0].length];
    if (!overlaps(s, phones) && !overlaps(s, dates)) add(s[0], s[1], 'ACCOUNT');
  }

  found.sort((a, b) => a.start - b.start);
  const counters: Record<MaskKind, number> = { CARD: 0, SSN: 0, ACCOUNT: 0, ROUTING: 0 };
  const byValue = new Map<string, string>();
  const map: MaskResult['map'] = [];
  let out = '';
  let pos = 0;
  for (const f of found) {
    let ph = byValue.get(f.kind + f.value);
    if (!ph) {
      counters[f.kind] += 1;
      ph = `[${f.kind}-${counters[f.kind]}]`;
      byValue.set(f.kind + f.value, ph);
      map.push({ placeholder: ph, kind: f.kind, value: f.value });
    }
    out += input.slice(pos, f.start) + ph;
    pos = f.end;
  }
  out += input.slice(pos);
  return { text: out, map };
}

/** Puts the real values back for display on the device. */
export function unmask(text: string, map: MaskResult['map']): string {
  let t = text;
  for (const m of map) t = t.split(m.placeholder).join(m.value);
  return t;
}
