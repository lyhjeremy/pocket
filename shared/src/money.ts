// Money math in integer minor units. Rates are decimal strings handled as scaled BigInts, never floats.
import { exponent } from './currencies';

export const RATE_DECIMALS = 12;
const RATE_SCALE = 10n ** BigInt(RATE_DECIMALS);

/** Parses a positive decimal rate string ("0.0063", "7.8328", "1") into an integer scaled by 10^12. */
export function parseRate(rate: string): bigint {
  const s = rate.trim();
  if (!/^\d+(\.\d+)?$/.test(s)) throw new Error(`Bad rate "${rate}"`);
  const [whole, frac = ''] = s.split('.');
  if (frac.length > RATE_DECIMALS) {
    // Rates are stored with at most 12 significant digits; extra decimals are rounded half-even.
    const r = roundDiv(BigInt(whole + frac), 10n ** BigInt(frac.length - RATE_DECIMALS));
    if (r <= 0n) throw new Error('Rate must be positive');
    return r;
  }
  const scaled = BigInt(whole) * RATE_SCALE + BigInt(frac.padEnd(RATE_DECIMALS, '0'));
  if (scaled <= 0n) throw new Error('Rate must be positive');
  return scaled;
}

/** Formats a number into a rate string with at most 12 significant digits. */
export function rateToString(x: number): string {
  if (!(x > 0) || !Number.isFinite(x)) throw new Error('Rate must be positive');
  const s = Number(x.toPrecision(12)).toString();
  if (/e/i.test(s)) return Number(x.toPrecision(12)).toFixed(RATE_DECIMALS).replace(/0+$/, '').replace(/\.$/, '');
  return s;
}

/** Divides with round-half-even. b > 0. */
export function roundDiv(a: bigint, b: bigint): bigint {
  if (b <= 0n) throw new Error('Divisor must be positive');
  const neg = a < 0n;
  const x = neg ? -a : a;
  let q = x / b;
  const r = x % b;
  const twice = r * 2n;
  if (twice > b || (twice === b && q % 2n === 1n)) q += 1n;
  return neg ? -q : q;
}

/** settle_minor = round_half_even(amount_minor * rate * 10^(settle_exp - orig_exp)). */
export function convertMinor(amountMinor: number, from: string, to: string, rate: string): number {
  if (!Number.isSafeInteger(amountMinor)) throw new Error('Amount must be an integer');
  if (from === to) return amountMinor;
  const diff = exponent(to) - exponent(from);
  let num = BigInt(amountMinor) * parseRate(rate);
  let den = RATE_SCALE;
  if (diff >= 0) num *= 10n ** BigInt(diff);
  else den *= 10n ** BigInt(-diff);
  const out = roundDiv(num, den);
  if (out > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('Converted amount is too large');
  return Number(out);
}

export interface Weighted {
  member_id: string;
  weight: number;
}

/**
 * Largest-remainder allocation. Each member gets floor(total * w / W); leftover units go one at a time
 * to the largest fractional remainders, ties broken by the order of `items` (member order).
 * Works for negative totals by allocating the absolute value.
 */
export function allocate(total: number, items: Weighted[]): { member_id: string; settle_minor: number }[] {
  if (items.length === 0) throw new Error('Nothing to allocate to');
  for (const it of items) {
    if (!Number.isInteger(it.weight) || it.weight <= 0) throw new Error('Weights must be positive integers');
  }
  const sign = total < 0 ? -1n : 1n;
  const T = BigInt(Math.abs(total));
  const W = items.reduce((s, it) => s + BigInt(it.weight), 0n);
  const base = items.map((it) => (T * BigInt(it.weight)) / W);
  const rem = items.map((it, i) => ({ i, r: (T * BigInt(it.weight)) % W }));
  let left = T - base.reduce((s, x) => s + x, 0n);
  rem.sort((a, b) => (a.r === b.r ? a.i - b.i : a.r > b.r ? -1 : 1));
  for (let k = 0; left > 0n; k++, left--) base[rem[k].i] += 1n;
  return items.map((it, i) => ({ member_id: it.member_id, settle_minor: Number(base[i] * sign) }));
}

export type SplitMode = 'equal' | 'shares' | 'exact';
export type SplitEntry = { member_id: string; weight?: number; amount_minor?: number };

export interface SplitInput {
  amount_minor: number;
  currency: string;
  settle_currency: string;
  rate: string;
  split_mode: SplitMode;
  split: SplitEntry[];
  member_order: string[]; // member ids in display order
}

export interface SplitResult {
  settle_minor: number;
  shares_minor: { member_id: string; settle_minor: number }[];
}

/** Converts an expense and allocates it into settle-currency shares that sum exactly to settle_minor. */
export function computeShares(input: SplitInput): SplitResult {
  const { amount_minor, currency, settle_currency, rate, split_mode, member_order } = input;
  if (!Number.isSafeInteger(amount_minor) || amount_minor <= 0) throw new Error('Amount must be a positive integer');
  const orderIndex = new Map(member_order.map((id, i) => [id, i]));
  const split = [...input.split].sort((a, b) => (orderIndex.get(a.member_id) ?? 999) - (orderIndex.get(b.member_id) ?? 999));
  if (split.length === 0) throw new Error('Split needs at least one member');
  const seen = new Set<string>();
  for (const s of split) {
    if (!orderIndex.has(s.member_id)) throw new Error(`Unknown member ${s.member_id}`);
    if (seen.has(s.member_id)) throw new Error(`Member ${s.member_id} listed twice`);
    seen.add(s.member_id);
  }
  const settle_minor = convertMinor(amount_minor, currency, settle_currency, rate);

  if (split_mode === 'equal' || split_mode === 'shares') {
    const items = split.map((s) => ({ member_id: s.member_id, weight: split_mode === 'equal' ? 1 : (s.weight ?? 0) }));
    return { settle_minor, shares_minor: allocate(settle_minor, items) };
  }

  // Exact: amounts in the original currency must sum to the total.
  const sum = split.reduce((t, s) => t + (s.amount_minor ?? 0), 0);
  for (const s of split) {
    if (!Number.isSafeInteger(s.amount_minor) || (s.amount_minor ?? -1) < 0) throw new Error('Exact amounts must be whole minor units, 0 or more');
  }
  if (sum !== amount_minor) throw new Error(`Exact amounts add up to ${sum}, not ${amount_minor}`);
  // The converted total is shared in proportion to the exact amounts, by largest remainder, so no share is ever negative.
  const paying = split.filter((s) => (s.amount_minor ?? 0) > 0);
  const got = new Map(allocate(settle_minor, paying.map((s) => ({ member_id: s.member_id, weight: s.amount_minor! }))).map((x) => [x.member_id, x.settle_minor]));
  return { settle_minor, shares_minor: split.map((s) => ({ member_id: s.member_id, settle_minor: got.get(s.member_id) ?? 0 })) };
}

/** Formats minor units as a plain decimal string in major units ("1234.50"). */
export function minorToDecimal(minor: number, code: string): string {
  const e = exponent(code);
  const neg = minor < 0;
  const s = Math.abs(minor).toString().padStart(e + 1, '0');
  const out = e === 0 ? s : `${s.slice(0, -e)}.${s.slice(-e)}`;
  return neg ? `-${out}` : out;
}

/** Parses a decimal amount ("1,234.5", "1234") in major units into minor units; null if it does not fit the currency. */
export function decimalToMinor(text: string, code: string): number | null {
  const e = exponent(code);
  const s = text.replace(/[,\s]/g, '');
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const [whole, frac = ''] = s.split('.');
  if (frac.length > e) {
    if (/^0*$/.test(frac.slice(e))) return decimalToMinor(`${whole}${e ? '.' + frac.slice(0, e) : ''}`, code);
    return null;
  }
  const n = Number(whole) * 10 ** e + Number(frac.padEnd(e, '0') || '0');
  return Number.isSafeInteger(n) ? n : null;
}

/** Major-unit number from minor units, for display through Intl only. */
export function minorToNumber(minor: number, code: string): number {
  return minor / 10 ** exponent(code);
}
