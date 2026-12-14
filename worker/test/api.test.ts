import { describe, it, expect, vi, beforeEach } from 'vitest';
import { SELF, env } from 'cloudflare:test';
import { computeShares, rateToString } from '@pocket/shared';

const ORIGIN = 'https://lyhjeremy.com';
const realFetch = globalThis.fetch;

beforeEach(() => {
  // Frankfurter stand-in: 1 JPY = 0.0062 USD, published the previous working day for weekends.
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = String(input instanceof Request ? input.url : input);
    if (u.startsWith('https://api.frankfurter.dev/')) {
      const m = /v1\/(\d{4}-\d{2}-\d{2})\?base=([A-Z]{3})/.exec(u)!;
      const rates: Record<string, Record<string, number>> = { JPY: { USD: 0.0062, HKD: 0.0485 }, USD: { JPY: 161.2, HKD: 7.8328 }, HKD: { USD: 0.12767, JPY: 20.58 } };
      return new Response(JSON.stringify({ amount: 1, base: m[2], date: m[1] === '2026-12-13' ? '2026-12-11' : m[1], rates: rates[m[2]] ?? {} }), { headers: { 'content-type': 'application/json' } });
    }
    return realFetch(input as RequestInfo, init);
  });
});

async function api(path: string, init: { method?: string; key?: string; body?: unknown; ip?: string } = {}) {
  const headers: Record<string, string> = { origin: ORIGIN, 'content-type': 'application/json', 'cf-connecting-ip': init.ip ?? '203.0.113.9' };
  if (init.key) headers.authorization = `Bearer ${init.key}`;
  const res = await SELF.fetch(`https://pocket.test${path}`, { method: init.method ?? 'GET', headers, body: init.body === undefined ? undefined : JSON.stringify(init.body) });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null, headers: res.headers };
}

const members = [
  { id: 'jamie', name: 'Jamie', aliases: [] },
  { id: 'amy', name: 'Amy', aliases: ['Ah Amy'] },
  { id: 'ben', name: 'Ben', aliases: [] },
  { id: 'chloe', name: 'Chloe', aliases: [] },
];

async function newTrip() {
  const r = await api('/api/trips', { method: 'POST', ip: `198.51.100.${Math.floor(Math.random() * 250)}`, body: { name: 'Tokyo', place: 'Tokyo', settle_currency: 'USD', default_currency: 'JPY', members } });
  expect(r.status).toBe(201);
  return r.body as { id: string; edit_key: string; view_key: string };
}

function expense(over: Partial<Record<string, unknown>> = {}) {
  const base = {
    kind: 'expense', date: '2026-12-13', description: 'Ramen', payer_id: 'jamie', amount_minor: 3200, currency: 'JPY', rate: rateToString(0.0062), rate_date: '2026-12-11',
    rate_source: 'ecb', split_mode: 'equal', split: members.map((m) => ({ member_id: m.id })), source: 'form', ...over,
  } as Record<string, unknown>;
  const s = computeShares({
    amount_minor: base.amount_minor as number, currency: base.currency as string, settle_currency: 'USD', rate: base.rate as string,
    split_mode: base.split_mode as 'equal', split: base.split as never, member_order: members.map((m) => m.id),
  });
  return { ...base, settle_minor: s.settle_minor, shares_minor: s.shares_minor };
}

describe('health and CORS', () => {
  it('reports ok in the body', async () => {
    const r = await api('/api/health');
    expect(r.status).toBe(200);
    expect(r.body.ok).toBe(true);
    expect(r.body.db).toBe(true);
  });
  it('allows only the site origin', async () => {
    const ok = await SELF.fetch('https://pocket.test/api/health', { headers: { origin: ORIGIN } });
    expect(ok.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    const bad = await SELF.fetch('https://pocket.test/api/health', { headers: { origin: 'https://evil.example' } });
    expect(bad.headers.get('access-control-allow-origin')).toBeNull();
  });
});

describe('trips', () => {
  it('creates a trip with two keys and stores only hashes', async () => {
    const t = await newTrip();
    expect(t.id).toMatch(/^[a-z2-7]{16}$/);
    expect(t.edit_key).toHaveLength(43);
    const row = await (env as unknown as { DB: D1Database }).DB.prepare('SELECT edit_key_hash, view_key_hash FROM trips WHERE id = ?').bind(t.id).first<{ edit_key_hash: string; view_key_hash: string }>();
    expect(row!.edit_key_hash).toHaveLength(64);
    expect(JSON.stringify(row)).not.toContain(t.edit_key);
  });
  it('lets the view key read and refuses every write with 403', async () => {
    const t = await newTrip();
    expect((await api(`/api/trips/${t.id}`, { key: t.view_key })).body.role).toBe('view');
    expect((await api(`/api/trips/${t.id}/expenses`, { method: 'POST', key: t.view_key, body: expense() })).status).toBe(403);
    expect((await api(`/api/trips/${t.id}`, { method: 'PATCH', key: t.view_key, body: { name: 'x', version: 1 } })).status).toBe(403);
    expect((await api(`/api/trips/${t.id}/keys`, { method: 'POST', key: t.view_key })).status).toBe(403);
    expect((await api(`/api/trips/${t.id}`, { method: 'DELETE', key: t.view_key, body: { confirm_name: 'Tokyo' } })).status).toBe(403);
  });
  it('rejects a wrong key', async () => {
    const t = await newTrip();
    expect((await api(`/api/trips/${t.id}`, { key: 'A'.repeat(43) })).status).toBe(401);
  });
  it('rotates keys so the old ones stop working', async () => {
    const t = await newTrip();
    const n = await api(`/api/trips/${t.id}/keys`, { method: 'POST', key: t.edit_key });
    expect((await api(`/api/trips/${t.id}`, { key: t.edit_key })).status).toBe(401);
    expect((await api(`/api/trips/${t.id}`, { key: n.body.edit_key })).status).toBe(200);
  });
  it('refuses duplicate member names', async () => {
    const r = await api('/api/trips', { method: 'POST', body: { name: 'X', settle_currency: 'USD', default_currency: 'USD', members: [{ id: 'a', name: 'Amy' }, { id: 'b', name: 'amy' }] } });
    expect(r.status).toBe(400);
  });
  it('deletes only with the trip name', async () => {
    const t = await newTrip();
    expect((await api(`/api/trips/${t.id}`, { method: 'DELETE', key: t.edit_key, body: { confirm_name: 'nope' } })).status).toBe(400);
    expect((await api(`/api/trips/${t.id}`, { method: 'DELETE', key: t.edit_key, body: { confirm_name: 'Tokyo' } })).status).toBe(200);
    expect((await api(`/api/trips/${t.id}`, { key: t.edit_key })).status).toBe(404);
  });
});

describe('expenses', () => {
  it('saves a converted expense and returns it', async () => {
    const t = await newTrip();
    const r = await api(`/api/trips/${t.id}/expenses`, { method: 'POST', key: t.edit_key, body: expense() });
    expect(r.status).toBe(201);
    const g = await api(`/api/trips/${t.id}`, { key: t.edit_key });
    expect(g.body.expenses[0].settle_minor).toBe(1984);
    expect(g.body.expenses[0].shares_minor.reduce((s: number, x: { settle_minor: number }) => s + x.settle_minor, 0)).toBe(1984);
  });
  it('rejects tampered shares, a wrong ECB rate and unknown members', async () => {
    const t = await newTrip();
    const bad = expense();
    (bad.shares_minor as { settle_minor: number }[])[0].settle_minor += 1;
    (bad.shares_minor as { settle_minor: number }[])[1].settle_minor -= 1;
    expect((await api(`/api/trips/${t.id}/expenses`, { method: 'POST', key: t.edit_key, body: bad })).body.error).toBe('shares_mismatch');
    expect((await api(`/api/trips/${t.id}/expenses`, { method: 'POST', key: t.edit_key, body: expense({ rate: '0.007' }) })).body.error).toBe('rate_mismatch');
    expect((await api(`/api/trips/${t.id}/expenses`, { method: 'POST', key: t.edit_key, body: expense({ payer_id: 'zed' }) })).body.error).toBe('unknown_member');
  });
  it('accepts a typed rate only for currencies the ECB does not publish', async () => {
    const t = await newTrip();
    const twd = expense({ currency: 'TWD', amount_minor: 100000, rate: '0.0312', rate_source: 'manual', rate_date: '2026-12-13', rate_entered_by: 'Amy' });
    expect((await api(`/api/trips/${t.id}/expenses`, { method: 'POST', key: t.edit_key, body: twd })).status).toBe(201);
    const jpyManual = expense({ rate_source: 'manual' });
    expect((await api(`/api/trips/${t.id}/expenses`, { method: 'POST', key: t.edit_key, body: jpyManual })).status).toBe(400);
  });
  it('returns 409 on a stale version and keeps the stored row', async () => {
    const t = await newTrip();
    const a = await api(`/api/trips/${t.id}/expenses`, { method: 'POST', key: t.edit_key, body: expense() });
    const eid = a.body.id;
    expect((await api(`/api/trips/${t.id}/expenses/${eid}`, { method: 'PUT', key: t.edit_key, body: { ...expense({ description: 'Ramen night' }), version: 1 } })).status).toBe(200);
    const stale = await api(`/api/trips/${t.id}/expenses/${eid}`, { method: 'PUT', key: t.edit_key, body: { ...expense({ description: 'Other' }), version: 1 } });
    expect(stale.status).toBe(409);
    const g = await api(`/api/trips/${t.id}`, { key: t.edit_key });
    expect(g.body.expenses[0].description).toBe('Ramen night');
  });
  it('soft-deletes and restores', async () => {
    const t = await newTrip();
    const a = await api(`/api/trips/${t.id}/expenses`, { method: 'POST', key: t.edit_key, body: expense() });
    await api(`/api/trips/${t.id}/expenses/${a.body.id}`, { method: 'DELETE', key: t.edit_key });
    let g = await api(`/api/trips/${t.id}`, { key: t.edit_key });
    expect(g.body.expenses[0].deleted_at).not.toBeNull();
    await api(`/api/trips/${t.id}/expenses/${a.body.id}/restore`, { method: 'POST', key: t.edit_key });
    g = await api(`/api/trips/${t.id}`, { key: t.edit_key });
    expect(g.body.expenses[0].deleted_at).toBeNull();
  });
  it('records a settle-up transfer as an exact split to the receiver', async () => {
    const t = await newTrip();
    const tr = { kind: 'transfer', date: '2026-12-13', description: 'Amy paid Jamie', payer_id: 'amy', amount_minor: 496, currency: 'USD', rate: '1', rate_date: '2026-12-13', rate_source: 'same', settle_minor: 496, split_mode: 'exact', split: [{ member_id: 'jamie', amount_minor: 496 }], shares_minor: [{ member_id: 'jamie', settle_minor: 496 }], source: 'settle' };
    expect((await api(`/api/trips/${t.id}/expenses`, { method: 'POST', key: t.edit_key, body: tr })).status).toBe(201);
    expect((await api(`/api/trips/${t.id}/expenses`, { method: 'POST', key: t.edit_key, body: { ...tr, currency: 'JPY' } })).status).toBe(400);
  });
  it('blocks removing a member who is part of a cost', async () => {
    const t = await newTrip();
    await api(`/api/trips/${t.id}/expenses`, { method: 'POST', key: t.edit_key, body: expense() });
    const g = await api(`/api/trips/${t.id}`, { key: t.edit_key });
    const r = await api(`/api/trips/${t.id}`, { method: 'PATCH', key: t.edit_key, body: { members: members.slice(0, 3), version: g.body.trip.version } });
    expect(r.body.error).toBe('member_in_use');
  });
});

describe('rates', () => {
  it('returns the ECB working day used for a weekend date', async () => {
    const r = await api('/api/rates?date=2026-12-13&base=JPY');
    expect(r.body.rate_date).toBe('2026-12-11');
    expect(r.body.rates.USD).toBe(0.0062);
  });
  it('refuses currencies the ECB does not publish', async () => {
    expect((await api('/api/rates?date=2026-12-13&base=TWD')).body.error).toBe('not_ecb');
  });
});

describe('AI routes in mock mode', () => {
  it('parses a sentence into a draft for trip members', async () => {
    const t = await newTrip();
    const r = await api('/api/ai/parse-expense', { method: 'POST', key: t.edit_key, body: { trip_id: t.id, sentence: 'I paid 3200 yen for ramen', me: 'jamie', today: '2026-12-13', lang: 'en' } });
    expect(r.status).toBe(200);
    expect(r.body.draft.payer_id).toBe('jamie');
    expect(r.body.draft.amount_minor).toBe(3200);
  });
  it('needs the edit key of the trip', async () => {
    const t = await newTrip();
    const r = await api('/api/ai/parse-expense', { method: 'POST', key: t.view_key, body: { trip_id: t.id, sentence: 'x 1', me: null, today: '2026-12-13', lang: 'en' } });
    expect(r.status).toBe(403);
  });
  it('explains with code rules applied: a gift-card demand is a scam with no amount', async () => {
    const text = 'IRS FINAL WARNING. You owe $3,980.00. Buy gift cards and call (213) 555-0147 within 24 hours. Do not tell your bank.';
    const r = await api('/api/ai/explain', { method: 'POST', body: { text, receipt_date: '2026-12-13', lang: 'zh-Hant' } });
    expect(r.body.judgment).toBe('likely_scam');
    expect(r.body.answer.amount_due).toBeNull();
    expect(r.body.routes.map((x: { kind: string }) => x.kind)).toEqual(['irs', 'bank', 'scam_report']);
    expect(r.body.routes[0].text).toContain('國稅局');
  });
  it('masks numbers again on the server', async () => {
    const r = await api('/api/ai/explain', { method: 'POST', body: { text: 'Account 4471229011 is past due. $50.00 by 12/20/2026.', receipt_date: '2026-12-13', lang: 'en' } });
    expect(JSON.stringify(r.body)).not.toContain('4471229011');
  });
  it('names merchants and returns one result per key', async () => {
    const r = await api('/api/ai/name-merchants', { method: 'POST', body: { keys: ['BLUE BOTTLE COFFEE', 'H MART'] } });
    expect(r.body.results.map((x: { key: string }) => x.key)).toEqual(['BLUE BOTTLE COFFEE', 'H MART']);
  });
  it('limits trip creation to 10 a day per visitor', async () => {
    let last = 0;
    for (let i = 0; i < 11; i++) last = (await api('/api/trips', { method: 'POST', ip: '192.0.2.77', body: { name: 'T', settle_currency: 'USD', default_currency: 'USD', members: members.slice(0, 2) } })).status;
    expect(last).toBe(429);
  });
  it('limits AI calls per visitor per hour', async () => {
    let last = 0;
    for (let i = 0; i < 22; i++) last = (await api('/api/ai/name-merchants', { method: 'POST', body: { keys: ['X'] } })).status;
    expect(last).toBe(429);
  });
});

describe('daily job', () => {
  it('purges deleted expenses after 30 days and idle trips after 365', async () => {
    const t = await newTrip();
    const a = await api(`/api/trips/${t.id}/expenses`, { method: 'POST', key: t.edit_key, body: expense() });
    await (env as unknown as { DB: D1Database }).DB.prepare('UPDATE expenses SET deleted_at = ? WHERE id = ?').bind('2020-01-01T00:00:00Z', a.body.id).run();
    const old = await newTrip();
    await (env as unknown as { DB: D1Database }).DB.prepare('UPDATE trips SET last_changed_at = ? WHERE id = ?').bind('2020-01-01T00:00:00Z', old.id).run();
    const { purge } = await import('../src/trips');
    const r = await purge(env as never);
    expect(r.expenses).toBeGreaterThanOrEqual(1);
    expect((await api(`/api/trips/${old.id}`, { key: old.edit_key })).status).toBe(404);
    expect((await api(`/api/trips/${t.id}`, { key: t.edit_key })).status).toBe(200);
  });
});

describe('test-only limit switch', () => {
  it('is ignored when the AI is live', async () => {
    const { limitsOffForTest } = await import('../src/util');
    expect(limitsOffForTest({ AI_MODE: 'live', TEST_NO_LIMITS: '1' } as never)).toBe(false);
    expect(limitsOffForTest({ AI_MODE: 'mock', TEST_NO_LIMITS: '1' } as never)).toBe(true);
    expect(limitsOffForTest({ AI_MODE: 'mock' } as never)).toBe(false);
  });
});
