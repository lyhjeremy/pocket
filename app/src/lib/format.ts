// Amounts and dates through Intl, never hand-built. Currency symbols are the full ones (NT$, HK$), so other dollars never read as US dollars.
import { minorToNumber, exponent, isCurrency } from '@pocket/shared';
import type { Lang } from '@pocket/shared';

const LOCALE: Record<Lang, string> = { en: 'en-US', 'zh-Hant': 'zh-Hant-HK', 'zh-Hans': 'zh-Hans-CN' };

export function locale(lang: Lang): string {
  return LOCALE[lang];
}

export function money(minor: number, currency: string, lang: Lang, opts: { signed?: boolean } = {}): string {
  if (!isCurrency(currency)) return String(minor);
  const e = exponent(currency);
  return new Intl.NumberFormat(LOCALE[lang], {
    style: 'currency',
    currency,
    currencyDisplay: 'symbol',
    minimumFractionDigits: e,
    maximumFractionDigits: e,
    signDisplay: opts.signed ? 'exceptZero' : 'auto',
  }).format(minorToNumber(minor, currency));
}

export function moneyMajor(amount: number, currency: string, lang: Lang): string {
  try {
    return new Intl.NumberFormat(LOCALE[lang], { style: 'currency', currency, currencyDisplay: 'symbol' }).format(amount);
  } catch {
    return `${amount} ${currency}`;
  }
}

export function dateLong(iso: string, lang: Lang): string {
  const [y, m, d] = iso.split('-').map(Number);
  return new Intl.DateTimeFormat(LOCALE[lang], { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, d)));
}

export function dateShort(iso: string, lang: Lang): string {
  const [y, m, d] = iso.split('-').map(Number);
  return new Intl.DateTimeFormat(LOCALE[lang], { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, d)));
}

export function monthYear(iso: string, lang: Lang): string {
  const [y, m] = iso.split('-').map(Number);
  return new Intl.DateTimeFormat(LOCALE[lang], { year: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, 1)));
}

export function todayLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
