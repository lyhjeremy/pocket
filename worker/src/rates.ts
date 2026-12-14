// ECB reference rates through Frankfurter, cached in D1. The browser never calls Frankfurter.
import { isEcb, rateToString, isValidIso } from '@pocket/shared';
import { HttpError, type Env } from './env';
import { nowIso, todayUtc } from './util';

export interface RateSet {
  date: string; // requested
  rate_date: string; // the ECB working day used
  base: string;
  rates: Record<string, number>;
}

const FRANKFURTER = 'https://api.frankfurter.dev/v1';

const validRates = (r: unknown): r is Record<string, number> =>
  !!r && typeof r === 'object' && Object.keys(r).length > 0 &&
  Object.entries(r as Record<string, unknown>).every(([k, v]) => isEcb(k) && typeof v === 'number' && Number.isFinite(v) && v > 0);

/** `beforeFetch` runs only when the answer is not cached (the route uses it to limit upstream fetches per visitor). */
export async function getRates(env: Env, date: string, base: string, beforeFetch?: () => Promise<void>): Promise<RateSet> {
  if (!isValidIso(date)) throw new HttpError(400, 'bad_date');
  if (date < '1999-01-04') throw new HttpError(400, 'bad_date', 'ECB reference rates start on 4 January 1999.');
  if (!isEcb(base)) throw new HttpError(400, 'not_ecb', 'The ECB does not publish this currency.');
  const today = todayUtc();
  const d = date > today ? today : date;
  const row = await env.DB.prepare('SELECT rate_date, rates, fetched_at FROM rates WHERE date = ? AND base = ?').bind(d, base).first<{ rate_date: string; rates: string; fetched_at: string }>();
  // A cached row that does not hold valid rates is ignored and fetched again.
  let cached: typeof row = null;
  try {
    if (row && validRates(JSON.parse(row.rates)) && isValidIso(row.rate_date)) cached = row;
  } catch {
    cached = null;
  }
  // Past dates never change once fetched; today's and yesterday's may still be published, so refresh after 6 hours.
  const recent = d >= new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10);
  const fresh = cached && (!recent || Date.now() - Date.parse(cached.fetched_at) < 6 * 3600 * 1000);
  if (cached && fresh) return { date: d, rate_date: cached.rate_date, base, rates: JSON.parse(cached.rates) };
  if (beforeFetch) await beforeFetch();
  let res: Response;
  try {
    res = await fetch(`${FRANKFURTER}/${d}?base=${base}`, { headers: { accept: 'application/json', 'user-agent': 'pocket-rates/1.0' } });
  } catch {
    if (cached) return { date: d, rate_date: cached.rate_date, base, rates: JSON.parse(cached.rates) };
    throw new HttpError(502, 'rates_unavailable');
  }
  if (!res.ok) {
    if (cached) return { date: d, rate_date: cached.rate_date, base, rates: JSON.parse(cached.rates) };
    throw new HttpError(502, 'rates_unavailable');
  }
  // Check the answer before storing it: past dates are cached for good.
  let body: { date?: unknown; rates?: unknown };
  try {
    body = (await res.json()) as typeof body;
  } catch {
    body = {};
  }
  const ok =
    typeof body.date === 'string' && isValidIso(body.date) && body.date <= d && !!body.rates && typeof body.rates === 'object' &&
    validRates(body.rates);
  if (!ok) {
    if (cached) return { date: d, rate_date: cached.rate_date, base, rates: JSON.parse(cached.rates) };
    throw new HttpError(502, 'rates_unavailable');
  }
  const rateDate = body.date as string;
  const rates = { ...(body.rates as Record<string, number>), [base]: 1 };
  await env.DB.prepare('INSERT OR REPLACE INTO rates (date, base, rate_date, rates, fetched_at) VALUES (?, ?, ?, ?, ?)')
    .bind(d, base, rateDate, JSON.stringify(rates), nowIso())
    .run();
  return { date: d, rate_date: rateDate, base, rates };
}

/** Units of `to` per 1 unit of `from` on `date`, as a stored rate string. */
export async function ecbRate(env: Env, date: string, from: string, to: string): Promise<{ rate: string; rate_date: string }> {
  const set = await getRates(env, date, from);
  const v = set.rates[to];
  if (!v) throw new HttpError(400, 'not_ecb');
  return { rate: rateToString(v), rate_date: set.rate_date };
}
