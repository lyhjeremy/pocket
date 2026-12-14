// Edge tests: input validation, body handling, SQL injection strings, unicode, money edge cases and the member and expense limits.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { SELF, env } from 'cloudflare:test';
import { computeShares } from '@pocket/shared';

const ORIGIN = 'https://lyhjeremy.com';
const E = env as unknown as { DB: D1Database };

beforeEach(() => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL) => {
    const u = String(input instanceof Request ? input.url : input);
    const m = /^https:\/\/api\.frankfurter\.dev\/v1\/(\d{4}-\d{2}-\d{2})\?base=([A-Z]{3})$/.exec(u);
    if (!m) throw new Error(`outside call blocked in test: ${u}`);
    const rates: Record<string, Record<string, number>> = { JPY: { USD: 0.0062 }, USD: { JPY: 161.2 } };
    return new Response(JSON.stringify({ amount: 1, base: m[2], date: m[1], rates: rates[m[2]] ?? {} }), { headers: { 'content-type': 'application/json' } });
  });
});
afterEach(() => vi.restoreAllMocks());

let ipN = 0;
const nextIp = () => `198.19.${Math.floor(++ipN / 200)}.${(ipN % 200) + 1}`;

async function raw(path: string, init: { method?: string; key?: string; body?: BodyInit | null; contentType?: string | null; ip?: string } = {}) {
  const headers: Record<string, string> = { origin: ORIGIN, 'cf-connecting-ip': init.ip ?? nextIp() };
  if (init.contentType !== null) headers['content-type'] = init.contentType ?? 'application/json';
  if (init.key) headers.authorization = `Bearer ${init.key}`;
  const res = await SELF.fetch(`https://pocket.test${path}`, { method: init.method ?? 'GET', headers, body: init.body ?? undefined });
  const text = await res.text();
  let body: any = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { status: res.status, body, text };
}
const api = (path: string, init: { method?: string; key?: string; body?: unknown; ip?: string } = {}) =>
  raw(path, { ...init, body: init.body === undefined ? undefined : JSON.stringify(init.body) });

const members = [
  { id: 'jamie', name: 'Jamie', aliases: [] },
  { id: 'amy', name: 'Amy', aliases: [] },
  { id: 'ben', name: 'Ben', aliases: [] },
];
const ORDER = members.map((m) => m.id);

async function newTrip(over: Record<string, unknown> = {}) {
  const r = await api('/api/trips', { method: 'POST', body: { name: 'Porto', place: 'Porto', settle_currency: 'USD', default_currency: 'USD', members, ...over } });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body as { id: string; edit_key: string; view_key: string };
}

function exp(over: Record<string, unknown> = {}) {
  const base: Record<string, unknown> = {
    kind: 'expense', date: '2026-12-10', description: 'Pastries', payer_id: 'jamie', amount_minor: 1000, currency: 'USD', rate: '1', rate_date: '2026-12-10',
    rate_source: 'same', split_mode: 'equal', split: members.map((m) => ({ member_id: m.id })), source: 'form', ...over,
  };
  let s = { settle_minor: 0, shares_minor: [] as { member_id: string; settle_minor: number }[] };
  try {
    s = computeShares({ amount_minor: base.amount_minor as number, currency: base.currency as string, settle_currency: 'USD', rate: base.rate as string, split_mode: base.split_mode as 'equal', split: base.split as never, member_order: ORDER });
  } catch {
    /* invalid on purpose */
  }
  return { ...base, settle_minor: s.settle_minor, shares_minor: s.shares_minor, ...('settle_minor' in over ? { settle_minor: over.settle_minor } : {}), ...('shares_minor' in over ? { shares_minor: over.shares_minor } : {}) };
}

const post = (t: { id: string; edit_key: string }, body: unknown) => api(`/api/trips/${t.id}/expenses`, { method: 'POST', key: t.edit_key, body });

describe('body handling', () => {
  it('non-JSON, empty and truncated bodies get 400, a wrong content type 415, never 500', async () => {
    const t = await newTrip();
    const bodies = ['not json', '{"name":', '{', '[', '\u0000', '{"a":1}{"b":2}', "{'name':'x'}"];
    for (const b of bodies) {
      for (const path of ['/api/trips', `/api/trips/${t.id}/expenses`, '/api/ai/explain', '/api/ai/name-merchants', '/api/ai/parse-expense']) {
        const r = await raw(path, { method: 'POST', key: t.edit_key, body: b });
        expect(r.status, `${path} ${JSON.stringify(b)}`).toBe(400);
      }
    }
    expect((await raw('/api/trips', { method: 'POST', body: '' })).status).toBe(400);
    expect((await raw('/api/trips', { method: 'POST', body: 'name=x', contentType: 'application/x-www-form-urlencoded' })).status).toBe(415);
  });
  it('JSON that is not an object gets 400 on every body route', async () => {
    const t = await newTrip();
    const a = await post(t, exp());
    for (const b of ['null', '[]', '"x"', '42', 'true', '[{"name":"x"}]']) {
      for (const [m, path] of [
        ['POST', '/api/trips'], ['POST', `/api/trips/${t.id}/expenses`], ['PUT', `/api/trips/${t.id}/expenses/${a.body.id}`], ['PATCH', `/api/trips/${t.id}`],
        ['POST', '/api/ai/explain'], ['POST', '/api/ai/name-merchants'], ['POST', '/api/ai/parse-expense'], ['POST', '/api/ai/parse-receipt'],
      ]) {
        const r = await raw(path, { method: m, key: t.edit_key, body: b });
        expect(r.status, `${m} ${path} ${b}`).toBe(400);
      }
    }
  });
  it('DELETE trip with a body that is not an object is refused with 400 and the trip stays', async () => {
    const t = await newTrip();
    for (const b of ['null', '[]', '"Porto"', '42', '{}', '{"confirm_name":null}']) {
      const r = await raw(`/api/trips/${t.id}`, { method: 'DELETE', key: t.edit_key, body: b });
      expect(r.status, b).toBe(400);
    }
    expect((await api(`/api/trips/${t.id}`, { key: t.view_key })).status).toBe(200);
  });
  it('BUG: DELETE trip with a non-string confirm_name crashes with 500 instead of 400', async () => {
    const t = await newTrip();
    for (const b of ['{"confirm_name":123}', '{"confirm_name":["Porto"]}', '{"confirm_name":{"a":1}}', '{"confirm_name":true}']) {
      const r = await raw(`/api/trips/${t.id}`, { method: 'DELETE', key: t.edit_key, body: b });
      expect(r.status, b).toBe(400);
    }
  });
  it('a body over 32 KB with a content-length is refused with 413 before parsing', async () => {
    const big = JSON.stringify({ name: 'x', pad: 'a'.repeat(33 * 1024) });
    expect((await raw('/api/trips', { method: 'POST', body: big })).status).toBe(413);
    const t = await newTrip();
    expect((await raw(`/api/trips/${t.id}/expenses`, { method: 'POST', key: t.edit_key, body: big })).status).toBe(413);
    // explain allows 40 KB
    const ex = JSON.stringify({ text: 'a'.repeat(41 * 1024), receipt_date: '2026-12-10', lang: 'en' });
    expect((await raw('/api/ai/explain', { method: 'POST', body: ex })).status).toBe(413);
  });
  it('a lying content-length smaller than the body still cannot sneak past the size check', async () => {
    const stream = new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(JSON.stringify({ pad: 'a'.repeat(200 * 1024) }))); c.close(); } });
    const r = await raw('/api/trips', { method: 'POST', body: stream });
    expect(r.status).toBe(413);
  });
  it('BUG: a 60 KB body of multi-byte characters sent without content-length is read and parsed instead of refused with 413', async () => {
    const text = JSON.stringify({ name: 'x', pad: '€'.repeat(20000) }); // about 60 KB of UTF-8, 20,000 UTF-16 units
    const stream = new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(text)); c.close(); } });
    const r = await raw('/api/trips', { method: 'POST', body: stream });
    expect(r.status).toBe(413);
  });
  it('deeply nested JSON in an extra field is handled without a crash', async () => {
    const depth = 10000;
    const nested = '['.repeat(depth) + ']'.repeat(depth);
    const body = `{"name":"Deep","settle_currency":"USD","default_currency":"USD","members":${JSON.stringify(members)},"x":${nested}}`;
    const r = await raw('/api/trips', { method: 'POST', body });
    expect([201, 400]).toContain(r.status);
    const obj = '{"a":'.repeat(5000) + '1' + '}'.repeat(5000);
    const r2 = await raw('/api/ai/name-merchants', { method: 'POST', body: `{"keys":["X"],"x":${obj}}` });
    expect([200, 400]).toContain(r2.status);
  });
  it('extra fields are dropped: a client cannot choose the id, version, key hashes or timestamps', async () => {
    const r = await api('/api/trips', { method: 'POST', body: { name: 'Extra', settle_currency: 'USD', default_currency: 'USD', members, id: 'aaaaaaaaaaaaaaaa', version: 99, edit_key_hash: '0'.repeat(64), created_at: '2000-01-01', last_changed_at: '2000-01-01' } });
    expect(r.status).toBe(201);
    expect(r.body.id).not.toBe('aaaaaaaaaaaaaaaa');
    const row = await E.DB.prepare('SELECT * FROM trips WHERE id = ?').bind(r.body.id).first<Record<string, unknown>>();
    expect(row!.version).toBe(1);
    expect(row!.edit_key_hash).not.toBe('0'.repeat(64));
    expect(String(row!.last_changed_at)).not.toContain('2000');
    const t = r.body;
    const a = await post(t, { ...exp(), id: 'aaaaaaaaaa', created_at: '2000-01-01', deleted_at: '2000-01-01', trip_id: 'bbbbbbbbbbbbbbbb', version: 50 });
    expect(a.status).toBe(201);
    const e = await E.DB.prepare('SELECT * FROM expenses WHERE id = ?').bind(a.body.id).first<Record<string, unknown>>();
    expect(a.body.id).not.toBe('aaaaaaaaaa');
    expect(e!.trip_id).toBe(t.id);
    expect(e!.deleted_at).toBeNull();
    expect(e!.version).toBe(1);
  });
  it('a __proto__ key in the body does not pollute prototypes', async () => {
    const t = await newTrip();
    const r = await raw(`/api/trips/${t.id}/expenses`, { method: 'POST', key: t.edit_key, body: JSON.stringify(exp()).replace(/^\{/, '{"__proto__":{"polluted":1,"kind":"transfer"},') });
    expect(r.status).toBe(201);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    const g = await api(`/api/trips/${t.id}`, { key: t.view_key });
    expect(g.body.expenses[0].kind).toBe('expense');
  });
});

describe('trip fields', () => {
  it('missing and wrong-typed trip fields get 400', async () => {
    const good = { name: 'Porto', settle_currency: 'USD', default_currency: 'USD', members };
    const bad: Record<string, unknown>[] = [
      { ...good, name: undefined }, { ...good, name: '' }, { ...good, name: '   ' }, { ...good, name: 5 }, { ...good, name: 'x'.repeat(41) },
      { ...good, place: 'x'.repeat(41) }, { ...good, place: 7 },
      { ...good, settle_currency: 'usd' }, { ...good, settle_currency: 'XXX' }, { ...good, settle_currency: 'US' }, { ...good, settle_currency: '__proto__' },
      { ...good, settle_currency: 'constructor' }, { ...good, settle_currency: 'toString' }, { ...good, default_currency: null },
      { ...good, members: [] }, { ...good, members: [members[0]] }, { ...good, members: 'jamie,amy' }, { ...good, members: { 0: members[0], 1: members[1] } },
      { ...good, members: [{ id: 'A', name: 'A' }, { id: 'b', name: 'B' }] }, { ...good, members: [{ id: 'a b', name: 'A' }, { id: 'b', name: 'B' }] },
      { ...good, members: [{ id: "a'--", name: 'A' }, { id: 'b', name: 'B' }] }, { ...good, members: [{ id: 'a'.repeat(13), name: 'A' }, { id: 'b', name: 'B' }] },
      { ...good, members: [{ id: 'a', name: 'x'.repeat(25) }, { id: 'b', name: 'B' }] }, { ...good, members: [{ id: 'a', name: '' }, { id: 'b', name: 'B' }] },
      { ...good, members: [{ id: 'a', name: 'A', aliases: ['1', '2', '3', '4', '5', '6'] }, { id: 'b', name: 'B' }] },
      { ...good, members: [{ id: 'a', name: 'A', aliases: ['x'.repeat(25)] }, { id: 'b', name: 'B' }] },
      { ...good, members: [{ id: 'a', name: 'A', aliases: 'x' }, { id: 'b', name: 'B' }] },
      { ...good, members: [{ id: 'a', name: 'A' }, { id: 'a', name: 'B' }] },
    ];
    for (const b of bad) {
      const r = await api('/api/trips', { method: 'POST', body: b });
      expect(r.status, JSON.stringify(b).slice(0, 160)).toBe(400);
    }
  });
  it('allows exactly 20 members and refuses 21, on create and on patch', async () => {
    const twenty = Array.from({ length: 20 }, (_, i) => ({ id: `m${i}`, name: `Member ${i}` }));
    const t = await newTrip({ members: twenty });
    expect((await api('/api/trips', { method: 'POST', body: { name: 'Big', settle_currency: 'USD', default_currency: 'USD', members: [...twenty, { id: 'm20', name: 'Member 20' }] } })).status).toBe(400);
    const r = await api(`/api/trips/${t.id}`, { method: 'PATCH', key: t.edit_key, body: { members: [...twenty, { id: 'm20', name: 'Member 20' }], version: 1 } });
    expect(r.status).toBe(400);
    const g = await api(`/api/trips/${t.id}`, { key: t.view_key });
    expect(g.body.members).toHaveLength(20);
  });
  it('stores SQL injection strings literally in every trip and member field', async () => {
    const inj = ["'; DROP TABLE trips; --", '" OR 1=1 --', "');DELETE FROM trips;--", "R'); DROP TABLE members", '%_\\'];
    for (const s of inj) expect(s.length).toBeLessThanOrEqual(24);
    const t = await newTrip({
      name: inj[0], place: inj[1],
      members: [{ id: 'a', name: inj[2], aliases: [inj[3], inj[4]] }, { id: 'b', name: inj[3] }],
    });
    const g = await api(`/api/trips/${t.id}`, { key: t.view_key });
    expect(g.body.trip.name).toBe(inj[0]);
    expect(g.body.trip.place).toBe(inj[1]);
    expect(g.body.members[0].name).toBe(inj[2]);
    expect(g.body.members[0].aliases).toEqual([inj[3], inj[4]]);
    const a = await post(t, {
      ...exp({ payer_id: 'a', split: [{ member_id: 'a' }, { member_id: 'b' }] }),
      description: inj[2],
      settle_minor: 1000, shares_minor: [{ member_id: 'a', settle_minor: 500 }, { member_id: 'b', settle_minor: 500 }],
    });
    expect(a.status, JSON.stringify(a.body)).toBe(201);
    const p = await api(`/api/trips/${t.id}`, { method: 'PATCH', key: t.edit_key, body: { name: inj[3], place: inj[4], version: 2 } });
    expect(p.status).toBe(200);
    for (const table of ['trips', 'members', 'expenses', 'rates', 'usage_daily', 'counts_daily', 'limits_window', 'meta']) {
      expect(await E.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first()).toBeTruthy();
    }
    const g2 = await api(`/api/trips/${t.id}`, { key: t.view_key });
    expect(g2.body.trip.name).toBe(inj[3]);
    expect(g2.body.expenses[0].description).toBe(inj[2]);
    // the trip-name confirmation compares literally
    expect((await api(`/api/trips/${t.id}`, { method: 'DELETE', key: t.edit_key, body: { confirm_name: "' OR '1'='1" } })).status).toBe(400);
  });
  it('unicode names, emoji and right-to-left text round-trip unchanged', async () => {
    const names = ['张伟', '😀 Joy', '‮evil', 'Zoë', 'Ño'];
    const t = await newTrip({ name: '🇵🇹 Trip', members: names.map((n, i) => ({ id: `u${i}`, name: n })) });
    const g = await api(`/api/trips/${t.id}`, { key: t.view_key });
    expect(g.body.members.map((m: { name: string }) => m.name)).toEqual(names);
    expect(g.body.trip.name).toBe('🇵🇹 Trip');
  });
  it('a lone surrogate or NUL in a name is handled without a 500', async () => {
    for (const n of ['\ud800', 'a\u0000b', '\udfff\ud800']) {
      const r = await raw('/api/trips', { method: 'POST', body: `{"name":${JSON.stringify(n)},"settle_currency":"USD","default_currency":"USD","members":${JSON.stringify(members)}}` });
      expect([201, 400], JSON.stringify(n)).toContain(r.status);
    }
  });
  it('BUG: duplicate-name check is bypassed with a zero-width space or full-width letters', async () => {
    for (const pair of [['Amy', 'Amy​'], ['Amy', 'Ａｍｙ'], ['Amy', 'Amy­']]) {
      const r = await api('/api/trips', { method: 'POST', body: { name: 'Dup', settle_currency: 'USD', default_currency: 'USD', members: [{ id: 'a', name: pair[0] }, { id: 'b', name: pair[1] }] } });
      expect(r.status, JSON.stringify(pair)).toBe(400);
    }
  });
  it('the settle currency is fixed once a cost exists, even a deleted one', async () => {
    const t = await newTrip();
    const a = await post(t, exp());
    await api(`/api/trips/${t.id}/expenses/${a.body.id}`, { method: 'DELETE', key: t.edit_key });
    const g = await api(`/api/trips/${t.id}`, { key: t.view_key });
    const r = await api(`/api/trips/${t.id}`, { method: 'PATCH', key: t.edit_key, body: { settle_currency: 'EUR', version: g.body.trip.version } });
    expect(r.body.error).toBe('settle_fixed');
  });
  it('PATCH with a stale or missing version is 409 or 400', async () => {
    const t = await newTrip();
    expect((await api(`/api/trips/${t.id}`, { method: 'PATCH', key: t.edit_key, body: { name: 'New', version: 0 } })).status).toBe(409);
    expect((await api(`/api/trips/${t.id}`, { method: 'PATCH', key: t.edit_key, body: { name: 'New' } })).status).toBe(400);
    expect((await api(`/api/trips/${t.id}`, { method: 'PATCH', key: t.edit_key, body: { name: 'New', version: '1' } })).status).toBe(400);
  });
  it('BUG: two PATCHes sent at once with the same version both succeed (lost update); one should get 409', async () => {
    const t = await newTrip();
    const [a, b] = await Promise.all([
      api(`/api/trips/${t.id}`, { method: 'PATCH', key: t.edit_key, body: { name: 'From A', version: 1 } }),
      api(`/api/trips/${t.id}`, { method: 'PATCH', key: t.edit_key, body: { name: 'From B', version: 1 } }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
  });
});

describe('expense fields', () => {
  it('refuses bad money amounts', async () => {
    const t = await newTrip();
    for (const amount of [0, -1, -1000, 1.5, 0.1, '1000', null, true, 2 ** 53, 2 ** 53 + 2, 1e300, Number.MAX_SAFE_INTEGER + 1]) {
      const r = await post(t, { ...exp(), amount_minor: amount });
      expect(r.status, String(amount)).toBe(400);
    }
    const r = await raw(`/api/trips/${t.id}/expenses`, { method: 'POST', key: t.edit_key, body: JSON.stringify(exp()).replace('"amount_minor":1000', '"amount_minor":1e400') });
    expect(r.status).toBe(400);
  });
  it('a safe-integer amount whose conversion overflows is 400, not 500', async () => {
    const t = await newTrip({ settle_currency: 'USD', default_currency: 'TWD' });
    const r = await post(t, { ...exp({ currency: 'TWD', rate_source: 'manual', rate: '999999999', amount_minor: Number.MAX_SAFE_INTEGER }), settle_minor: 1, shares_minor: [{ member_id: 'jamie', settle_minor: 1 }] });
    expect(r.status).toBe(400);
  });
  it('the largest safe amount in the settle currency is stored exactly', async () => {
    const t = await newTrip();
    const r = await post(t, exp({ amount_minor: Number.MAX_SAFE_INTEGER }));
    expect(r.status).toBe(201);
    const g = await api(`/api/trips/${t.id}`, { key: t.view_key });
    expect(g.body.expenses[0].amount_minor).toBe(Number.MAX_SAFE_INTEGER);
    expect(g.body.expenses[0].shares_minor.reduce((s: number, x: { settle_minor: number }) => s + x.settle_minor, 0)).toBe(Number.MAX_SAFE_INTEGER);
  });
  it('refuses invalid currency codes, dates and rates', async () => {
    const t = await newTrip();
    const bad: Record<string, unknown>[] = [
      { currency: 'usd' }, { currency: 'XXX' }, { currency: 'US' }, { currency: '__proto__' }, { currency: 'hasOwnProperty' }, { currency: 1 },
      { date: '2026-02-30' }, { date: '2026-2-3' }, { date: '20261210' }, { date: '2026-12-10T00:00:00Z' }, { date: ' 2026-12-10' }, { date: '2026-12-10\n' },
      { date: '0050-01-01' }, { date: '-001-01-01' }, { date: '2026-00-10' }, { date: null }, { rate_date: 'yesterday' },
      { rate: 'abc' }, { rate: '1e3' }, { rate: '-1' }, { rate: '0x10' }, { rate: ' 1' }, { rate: '1.' }, { rate: '.5' }, { rate: 1 }, { rate: '1,5' }, { rate: '１' },
      { rate_source: 'bank' }, { kind: 'gift' }, { split_mode: 'percent' }, { source: 'api' }, { description: '' }, { description: '   ' }, { description: 'x'.repeat(121) },
      { payer_id: 'JAMIE' }, { rate_entered_by: 'x'.repeat(25) }, { split: [] }, { split: 'all' }, { shares_minor: [] },
    ];
    for (const b of bad) {
      const r = await post(t, { ...exp(), ...b });
      expect(r.status, JSON.stringify(b)).toBe(400);
    }
  });
  it('refuses tampered settle amounts, double-listed members, unknown members and self transfers', async () => {
    const t = await newTrip();
    expect((await post(t, { ...exp(), settle_minor: 999 })).body.error).toBe('settle_mismatch');
    expect((await post(t, { ...exp(), split: [{ member_id: 'jamie' }, { member_id: 'jamie' }] })).body.error).toBe('bad_split');
    expect((await post(t, { ...exp(), split: [{ member_id: 'zed' }] })).body.error).toBe('unknown_member');
    expect((await post(t, { ...exp(), shares_minor: [{ member_id: 'zed', settle_minor: 1000 }] })).body.error).toBe('unknown_member');
    const tr = { kind: 'transfer', date: '2026-12-10', description: 'x', payer_id: 'amy', amount_minor: 100, currency: 'USD', rate: '1', rate_date: '2026-12-10', rate_source: 'same', settle_minor: 100, split_mode: 'exact', split: [{ member_id: 'amy', amount_minor: 100 }], shares_minor: [{ member_id: 'amy', settle_minor: 100 }], source: 'settle' };
    expect((await post(t, tr)).body.error).toBe('bad_transfer');
    const negShares = { ...exp(), shares_minor: [{ member_id: 'jamie', settle_minor: 1334 }, { member_id: 'amy', settle_minor: -1 }, { member_id: 'ben', settle_minor: -333 }] };
    expect((await post(t, negShares)).body.error).toBe('shares_mismatch');
  });
  it('BUG: a duplicated entry in shares_minor passes the check and is stored, so stored shares no longer add up to settle_minor', async () => {
    const t = await newTrip();
    const good = exp();
    const shares = good.shares_minor as { member_id: string; settle_minor: number }[];
    const tampered = { ...good, shares_minor: [{ member_id: 'amy', settle_minor: 5000 }, ...shares] };
    const r = await post(t, tampered);
    if (r.status === 201) {
      const g = await api(`/api/trips/${t.id}`, { key: t.view_key });
      const stored = g.body.expenses[0].shares_minor as { settle_minor: number }[];
      expect(stored.reduce((s, x) => s + x.settle_minor, 0)).toBe(g.body.expenses[0].settle_minor);
    }
    expect(r.status).toBe(400);
  });
  it('BUG: a manual rate with more than 12 decimals that rounds to zero saves a cost worth 0 in the settle currency', async () => {
    const t = await newTrip({ default_currency: 'TWD' });
    const body = { ...exp({ currency: 'TWD', rate_source: 'manual', rate: '0.0000000000001', rate_date: '2026-12-10', amount_minor: 100000 }), settle_minor: 0, shares_minor: members.map((m) => ({ member_id: m.id, settle_minor: 0 })) };
    const r = await post(t, body);
    expect(r.status).toBe(400);
  });
  it('a manual rate of zero is refused', async () => {
    const t = await newTrip({ default_currency: 'TWD' });
    for (const rate of ['0', '0.0', '0.000000000000']) {
      const r = await post(t, { ...exp({ currency: 'TWD', rate_source: 'manual', rate, amount_minor: 100 }), settle_minor: 0, shares_minor: members.map((m) => ({ member_id: m.id, settle_minor: 0 })) });
      expect(r.status, rate).toBe(400);
    }
  });
  it('stores SQL injection strings in description and rate_entered_by literally', async () => {
    const t = await newTrip({ default_currency: 'TWD' });
    const inj = "1'); UPDATE trips SET name='pwned' WHERE ('1'='1";
    const r = await post(t, { ...exp({ currency: 'TWD', rate_source: 'manual', rate: '0.0312', amount_minor: 10000 }), description: inj, rate_entered_by: "x' OR '1'='1" });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const g = await api(`/api/trips/${t.id}`, { key: t.view_key });
    expect(g.body.trip.name).toBe('Porto');
    expect(g.body.expenses[0].description).toBe(inj);
    expect(g.body.expenses[0].rate_entered_by).toBe("x' OR '1'='1");
  });
  it('PUT without a version or with a wrong one is a 409 and keeps the row', async () => {
    const t = await newTrip();
    const a = await post(t, exp());
    expect((await api(`/api/trips/${t.id}/expenses/${a.body.id}`, { method: 'PUT', key: t.edit_key, body: exp({ description: 'Changed' }) })).status).toBe(409);
    expect((await api(`/api/trips/${t.id}/expenses/${a.body.id}`, { method: 'PUT', key: t.edit_key, body: { ...exp({ description: 'Changed' }), version: 7 } })).status).toBe(409);
    expect((await api(`/api/trips/${t.id}`, { key: t.view_key })).body.expenses[0].description).toBe('Pastries');
  });
  it('an unknown expense id is 404 on PUT, DELETE and restore', async () => {
    const t = await newTrip();
    expect((await api(`/api/trips/${t.id}/expenses/aaaaaaaaaa`, { method: 'PUT', key: t.edit_key, body: { ...exp(), version: 1 } })).status).toBe(404);
    expect((await api(`/api/trips/${t.id}/expenses/aaaaaaaaaa`, { method: 'DELETE', key: t.edit_key })).status).toBe(404);
    expect((await api(`/api/trips/${t.id}/expenses/aaaaaaaaaa/restore`, { method: 'POST', key: t.edit_key })).status).toBe(404);
  });
  it('the 120 description limit counts code points, so 120 emoji pass and 121 do not', async () => {
    const t = await newTrip();
    expect((await post(t, { ...exp(), description: '🍰'.repeat(120) })).status).toBe(201);
    expect((await post(t, { ...exp(), description: '🍰'.repeat(121) })).status).toBe(400);
  });
  it('refuses the 1,001st cost, counting deleted ones', async () => {
    const t = await newTrip();
    const stmts = [];
    for (let i = 0; i < 1000; i++) {
      stmts.push(
        E.DB.prepare(
          `INSERT INTO expenses (trip_id, id, kind, date, description, payer_id, amount_minor, currency, rate, rate_date, rate_source, settle_minor, split_mode, split, shares, source, created_at, updated_at, deleted_at)
           VALUES (?, ?, 'expense', '2026-12-10', 'x', 'jamie', 3, 'USD', '1', '2026-12-10', 'same', 3, 'equal', '[]', '[]', 'form', '2026-12-10T00:00:00Z', '2026-12-10T00:00:00Z', ?)`,
        ).bind(t.id, `e${String(i).padStart(9, '0')}`, i % 2 ? '2026-12-11T00:00:00Z' : null),
      );
    }
    await E.DB.batch(stmts);
    const r = await post(t, exp());
    expect(r.status).toBe(400);
    expect(r.body.error).toBe('too_many_expenses');
  });
});
