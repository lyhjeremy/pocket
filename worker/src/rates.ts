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

export async function getRates(env: Env, date: string, base: string): Promise<RateSet> {
  if (!isValidIso(date)) throw new HttpError(400, 'bad_date');
  if (!isEcb(base)) throw new HttpError(400, 'not_ecb', 'The ECB does not publish this currency.');
  const today = todayUtc();
  const d = date > today ? today : date;
  const cached = await env.DB.prepare('SELECT rate_date, rates, fetched_at FROM rates WHERE date = ? AND base = ?').bind(d, base).first<{ rate_date: string; rates: string; fetched_at: string }>();
  // Past dates never change once fetched; today's and yesterday's may still be published, so refresh after 6 hours.
  const recent = d >= new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10);
  const fresh = cached && (!recent || Date.now() - Date.parse(cached.fetched_at) < 6 * 3600 * 1000);
  if (cached && fresh) return { date: d, rate_date: cached.rate_date, base, rates: JSON.parse(cached.rates) };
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
  const body = (await res.json()) as { date: string; base: string; rates: Record<string, number> };
  const rates = { ...body.rates, [base]: 1 };
  await env.DB.prepare('INSERT OR REPLACE INTO rates (date, base, rate_date, rates, fetched_at) VALUES (?, ?, ?, ?, ?)')
    .bind(d, base, body.date, JSON.stringify(rates), nowIso())
    .run();
  return { date: d, rate_date: body.date, base, rates };
}

/** Units of `to` per 1 unit of `from` on `date`, as a stored rate string. */
export async function ecbRate(env: Env, date: string, from: string, to: string): Promise<{ rate: string; rate_date: string }> {
  const set = await getRates(env, date, from);
  const v = set.rates[to];
  if (!v) throw new HttpError(400, 'not_ecb');
  return { rate: rateToString(v), rate_date: set.rate_date };
}
