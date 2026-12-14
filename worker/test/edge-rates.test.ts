// Edge tests: /api/rates with bad input, upstream failures (fetch mocked), caching and missing limits.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { SELF, env } from 'cloudflare:test';

const ORIGIN = 'https://lyhjeremy.com';
const E = env as unknown as { DB: D1Database };
const today = () => new Date().toISOString().slice(0, 10);

type Upstream = (date: string, base: string) => Response | Promise<Response>;
let upstream: Upstream;
let calls: string[] = [];
const goodUpstream: Upstream = (date, base) => new Response(JSON.stringify({ amount: 1, base, date, rates: { USD: 1.05, JPY: 160.5, EUR: 0.95 } }), { headers: { 'content-type': 'application/json' } });

beforeEach(() => {
  calls = [];
  upstream = goodUpstream;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL) => {
    const u = String(input instanceof Request ? input.url : input);
    calls.push(u);
    const m = /^https:\/\/api\.frankfurter\.dev\/v1\/(\d{4}-\d{2}-\d{2})\?base=([A-Z]{3})$/.exec(u);
    if (!m) throw new Error(`outside call blocked in test: ${u}`);
    return upstream(m[1], m[2]);
  });
});
afterEach(() => vi.restoreAllMocks());

let ipN = 0;
const nextIp = () => `192.0.2.${(++ipN % 250) + 1}`;
async function rates(qs: string, ip = nextIp()) {
  const res = await SELF.fetch(`https://pocket.test/api/rates${qs}`, { headers: { origin: ORIGIN, 'cf-connecting-ip': ip } });
  const text = await res.text();
  let body: any = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  return { status: res.status, body, headers: res.headers };
}
const clearRates = (date: string, base: string) => E.DB.prepare('DELETE FROM rates WHERE date = ? AND base = ?').bind(date, base).run();

describe('rates input', () => {
  it('bad dates are 400 bad_date and call nothing upstream', async () => {
    for (const d of ['x', '2026-02-30', '2026-2-3', '2026-12-10T00:00:00Z', '20261210', '0050-01-01', '2026-12-10%0A', '%27%20OR%201=1', '2026-12-10/../../v2']) {
      const r = await rates(`?date=${d}&base=USD`);
      expect(r.status, d).toBe(400);
      expect(r.body.error).toBe('bad_date');
    }
    const r = await rates('?date=&base=USD');
    expect(r.status).toBe(400);
    expect(calls).toHaveLength(0);
  });
  it('currencies the ECB does not publish, and junk bases, are 400 not_ecb', async () => {
    for (const b of ['TWD', 'XXX', '', 'US', 'USDX', '__proto__', 'constructor', 'USD%26amount=5', 'USD%2FEUR', 'U%00SD']) {
      const r = await rates(`?date=2026-12-10&base=${b}`);
      expect(r.status, b).toBe(400);
      expect(r.body.error).toBe('not_ecb');
    }
    expect(calls).toHaveLength(0);
  });
  it('a lowercase base is accepted and upper-cased', async () => {
    await clearRates('2026-12-09', 'EUR');
    const r = await rates('?date=2026-12-09&base=eur');
    expect(r.status).toBe(200);
    expect(r.body.base).toBe('EUR');
    expect(calls[0]).toBe('https://api.frankfurter.dev/v1/2026-12-09?base=EUR');
  });
  it('a future date is clamped to today', async () => {
    const r = await rates('?date=2999-01-01&base=JPY');
    expect(r.status).toBe(200);
    expect(r.body.date).toBe(today());
    expect(calls.every((u) => u.includes(`/v1/${today()}?`))).toBe(true);
  });
  it('a missing date means today', async () => {
    const r = await rates('?base=GBP');
    expect(r.status).toBe(200);
    expect(r.body.date).toBe(today());
  });
  it('the response is public-cacheable for an hour and sets no cookies', async () => {
    const r = await rates('?date=2026-12-08&base=USD');
    expect(r.headers.get('cache-control')).toBe('public, max-age=3600');
    expect(r.headers.get('set-cookie')).toBeNull();
  });
});

describe('rates upstream and cache', () => {
  it('a past date is fetched once and then served from D1', async () => {
    await clearRates('2026-11-02', 'CHF');
    await rates('?date=2026-11-02&base=CHF');
    await rates('?date=2026-11-02&base=CHF');
    await rates('?date=2026-11-02&base=CHF');
    expect(calls).toHaveLength(1);
  });
  it('today is refreshed after 6 hours, not before', async () => {
    await clearRates(today(), 'SEK');
    await rates('?base=SEK');
    await rates('?base=SEK');
    expect(calls).toHaveLength(1);
    await E.DB.prepare('UPDATE rates SET fetched_at = ? WHERE date = ? AND base = ?').bind(new Date(Date.now() - 7 * 3600 * 1000).toISOString(), today(), 'SEK').run();
    await rates('?base=SEK');
    expect(calls).toHaveLength(2);
  });
  it('upstream network failure with no cache is 502 rates_unavailable', async () => {
    await clearRates('2026-10-05', 'NOK');
    upstream = () => { throw new Error('connect ECONNREFUSED'); };
    const r = await rates('?date=2026-10-05&base=NOK');
    expect(r.status).toBe(502);
    expect(r.body.error).toBe('rates_unavailable');
    expect(JSON.stringify(r.body)).not.toContain('ECONNREFUSED');
  });
  it('upstream 404 and 500 with no cache are 502', async () => {
    for (const s of [404, 500, 429]) {
      await clearRates('2026-10-06', 'NOK');
      upstream = () => new Response('oops', { status: s });
      expect((await rates('?date=2026-10-06&base=NOK')).status, String(s)).toBe(502);
    }
  });
  it('a stale cache is served when the upstream fails', async () => {
    await clearRates(today(), 'PLN');
    await rates('?base=PLN');
    await E.DB.prepare('UPDATE rates SET fetched_at = ? WHERE date = ? AND base = ?').bind('2000-01-01T00:00:00Z', today(), 'PLN').run();
    upstream = () => new Response('down', { status: 503 });
    const r = await rates('?base=PLN');
    expect(r.status).toBe(200);
    expect(r.body.rates.USD).toBe(1.05);
  });
  it('BUG: an upstream 200 with a body that is not JSON crashes with 500 instead of 502', async () => {
    await clearRates('2026-10-07', 'DKK');
    upstream = () => new Response('<html>maintenance</html>', { status: 200, headers: { 'content-type': 'text/html' } });
    const r = await rates('?date=2026-10-07&base=DKK');
    expect(r.status).toBe(502);
  });
  it('BUG: an upstream 200 with no date crashes with 500 instead of 502', async () => {
    await clearRates('2026-10-08', 'DKK');
    upstream = (_d, base) => new Response(JSON.stringify({ base, rates: { USD: 0.15 } }));
    const r = await rates('?date=2026-10-08&base=DKK');
    expect(r.status).toBe(502);
  });
  it('BUG: an upstream 200 with non-numeric rates is cached for good and served to clients', async () => {
    await clearRates('2026-10-09', 'HUF');
    upstream = (date, base) => new Response(JSON.stringify({ base, date, rates: { USD: 'abc', EUR: -1, JPY: null, '<b>x</b>': 5 } }));
    const r = await rates('?date=2026-10-09&base=HUF');
    const row = await E.DB.prepare('SELECT rates FROM rates WHERE date = ? AND base = ?').bind('2026-10-09', 'HUF').first();
    expect(row).toBeNull();
    expect(r.status).toBe(502);
  });
  it('a bad cached rate is fetched again instead of failing with 500', async () => {
    await E.DB.prepare("INSERT OR REPLACE INTO rates (date, base, rate_date, rates, fetched_at) VALUES ('2026-09-01', 'JPY', '2026-09-01', ?, '2026-09-01T00:00:00Z')").bind(JSON.stringify({ USD: 'abc', JPY: 1 })).run();
    const mk = await SELF.fetch('https://pocket.test/api/trips', { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': nextIp() }, body: JSON.stringify({ name: 'Osaka', settle_currency: 'USD', default_currency: 'JPY', members: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }] }) });
    const t = (await mk.json()) as { id: string; edit_key: string };
    const body = { kind: 'expense', date: '2026-09-01', description: 'Taxi', payer_id: 'a', amount_minor: 1000, currency: 'JPY', rate: '0.0062', rate_date: '2026-09-01', rate_source: 'ecb', settle_minor: 620, split_mode: 'equal', split: [{ member_id: 'a' }, { member_id: 'b' }], shares_minor: [{ member_id: 'a', settle_minor: 310 }, { member_id: 'b', settle_minor: 310 }], source: 'form' };
    const r = await SELF.fetch(`https://pocket.test/api/trips/${t.id}/expenses`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${t.edit_key}` }, body: JSON.stringify(body) });
    expect(r.status).not.toBe(500);
  });
});

describe('rates limits', () => {
  it('/api/rates limits upstream fetches per visitor, so one IP cannot fill the rates table', async () => {
    const ip = '192.0.2.250';
    const statuses: number[] = [];
    const before = calls.length;
    for (let i = 0; i < 60; i++) {
      const d = new Date(Date.UTC(2015, 0, 1) + i * 86400000).toISOString().slice(0, 10);
      statuses.push((await rates(`?date=${d}&base=ZAR`, ip)).status);
    }
    expect(calls.length - before).toBeLessThan(60);
    expect(statuses).toContain(429);
  });
  it('the cleanup job never deletes cached rates (documents the table growing without bound)', async () => {
    await E.DB.prepare("INSERT OR REPLACE INTO rates (date, base, rate_date, rates, fetched_at) VALUES ('2001-01-01', 'USD', '2001-01-01', '{}', '2001-01-01T00:00:00Z')").run();
    const { purge } = await import('../src/trips');
    await purge(env as never);
    expect(await E.DB.prepare("SELECT 1 AS ok FROM rates WHERE date = '2001-01-01' AND base = 'USD'").first()).not.toBeNull();
  });
});
