// Text normalization shared by masking and the paperwork checks.

/**
 * Full-width digits and letters become ASCII (NFKC), zero-width and soft-hyphen characters go,
 * Unicode dashes and minus signs become "-", and runs of spaces or tabs become one space.
 * Line breaks are kept.
 */
export function normalizeText(s: string): string {
  return s
    .normalize('NFKC')
    .replace(/[\u200B-\u200D\u2060\uFEFF\u00AD]/g, '')
    .replace(/[\u2010-\u2015\u2212\uFE58\uFE63\uFF0D]/g, '-')
    .replace(/[^\S\n]+/g, ' ');
}

/**
 * normalizeText with a map back to the original: `index[i]` is the position in `s` of normalized character i.
 * Used to find spans in the normalized text and replace them in the original.
 */
export function normalizeWithIndex(s: string): { text: string; index: number[] } {
  let text = '';
  const index: number[] = [];
  let i = 0;
  for (const ch of s) {
    const at = i;
    i += ch.length;
    if (/[\u200B-\u200D\u2060\uFEFF\u00AD]/.test(ch)) continue;
    let c = /[\u2010-\u2015\u2212\uFE58\uFE63\uFF0D]/.test(ch) ? '-' : ch !== '\n' && /\s/.test(ch) ? ' ' : ch.normalize('NFKC');
    if (c.length !== 1) c = ch.length === 1 ? ch : '?';
    if (c === ' ' && text.endsWith(' ')) continue;
    text += c;
    index.push(at);
  }
  index.push(s.length);
  return { text, index };
}

/** Phone numbers in North American form, with or without separators, including (xxx)xxx-xxxx and +1. */
// A phone number does not start inside a word: "IOE0912345678" is a case number.
export const PHONE_SRC = String.raw`(?<![\w-])(?:\+?1[ .-]?)?(?:\(\d{3}\)[ .-]?|\d{3}[ .-]?)\d{3}[ .-]?\d{4}(?!\d)`;
/** 1-800-FLOWERS style vanity numbers. */
export const VANITY_SRC = String.raw`(?<![\w-])1[ .-]?8(?:00|33|44|55|66|77|88)[ .-][A-Z0-9]{7}\b|(?<![\w-])1[ .-]?8(?:00|33|44|55|66|77|88)[ .-][A-Z]{3}[ .-]?[A-Z0-9]{4}\b`;
export const EMAIL_SRC = String.raw`[\w.+-]{1,64}@[\w-]{1,63}(?:\.[\w-]{1,63}){1,8}`;

/** Words that look like domains but are not web addresses in a letter (file names, abbreviations). */
const NOT_A_HOST = /\.(?:pdf|jpg|jpeg|png|gif|doc|docx|xls|xlsx|csv|txt|zip|exe)$|^(?:e\.g|i\.e|a\.m|p\.m|u\.s|no\.\d|etc)$/i;
/** Top-level domains a host must end with to count, when written without a scheme. */
const TLDS = new Set(('com org net gov edu mil int us ca uk io co cc me app dev info biz top xyz site online live club icu vip shop store ' +
  'cfd sbs bond cyou buzz link click lol win work rest fun tech space website today life world one pro tk ml ga cf gq ru cn hk tw jp kr sg ' +
  'my th vn ph in au nz de fr es it nl be ch at se no dk fi pl pt br mx ar ly to gg ws la tv fm am ai example test invalid').split(' '));

export function hostOf(u: string): string | null {
  try {
    const url = new URL(/^https?:\/\//i.test(u) ? u : `https://${u}`);
    return url.hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

const HOST_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.){1,10}[a-z]{2,24}$/i;
const IPV4_RE = /^(?:\d{1,3}\.){3}\d{1,3}$/;

/**
 * Web addresses in text, after normalization. The text is cut into tokens first and each token is checked on its own,
 * which keeps the work linear on hostile input. Bare words need a known top-level domain; URLs with a scheme always count.
 */
export function findLinks(text: string): string[] {
  const t = normalizeText(text).replace(new RegExp(EMAIL_SRC, 'g'), ' ');
  const out = new Set<string>();
  for (const tok of t.split(/[\s<>"'，。、；：！？（）()[\]{}|]+/)) {
    if (tok.length < 4 || tok.length > 300 || !tok.includes('.')) continue;
    const raw = tok.replace(/^[^a-z0-9]+/i, '').replace(/[.,;:!?*]+$/, '');
    const scheme = /^https?:\/\//i.test(raw);
    const host = raw.replace(/^https?:\/\//i, '').split(/[/?#]/)[0].replace(/:\d+$/, '').toLowerCase();
    if (IPV4_RE.test(host)) {
      out.add(raw);
      continue;
    }
    if (!HOST_RE.test(host)) continue;
    if (scheme) {
      out.add(raw);
      continue;
    }
    const tld = host.split('.').pop()!;
    if (!TLDS.has(tld) || NOT_A_HOST.test(host)) continue;
    out.add(raw);
  }
  return [...out];
}

export function findPhones(text: string): string[] {
  const t = normalizeText(text);
  const out: string[] = [];
  for (const m of t.matchAll(new RegExp(`${PHONE_SRC}|${VANITY_SRC}`, 'gi'))) out.push(m[0].trim());
  return out;
}

const KEYPAD: Record<string, string> = { A: '2', B: '2', C: '2', D: '3', E: '3', F: '3', G: '4', H: '4', I: '4', J: '5', K: '5', L: '5', M: '6', N: '6', O: '6', P: '7', Q: '7', R: '7', S: '7', T: '8', U: '8', V: '8', W: '9', X: '9', Y: '9', Z: '9' };

/** The 10 digits of a North American number, with letters read off a phone keypad. */
export function phoneDigits(phone: string): string {
  const d = phone.toUpperCase().replace(/[A-Z]/g, (c) => KEYPAD[c] ?? '').replace(/\D/g, '');
  return d.length === 11 && d.startsWith('1') ? d.slice(1) : d;
}
