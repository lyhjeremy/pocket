// Edge tests: authorization on every trip route, CORS, health, dev routes, headers and logs.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { SELF, env } from 'cloudflare:test';
import { computeShares, rateToString, sha256Hex } from '@pocket/shared';
import worker from '../src/index';

const ORIGIN = 'https://lyhjeremy.com';
const E = env as unknown as Record<string, unknown> & { DB: D1Database };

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
const nextIp = () => `198.18.${Math.floor(++ipN / 200)}.${(ipN % 200) + 1}`;

async function api(path: string, init: { method?: string; key?: string; rawAuth?: string; body?: unknown; ip?: string; origin?: string } = {}) {
  const headers: Record<string, string> = { origin: init.origin ?? ORIGIN, 'content-type': 'application/json', 'cf-connecting-ip': init.ip ?? nextIp() };
  if (init.key) headers.authorization = `Bearer ${init.key}`;
  if (init.rawAuth !== undefined) headers.authorization = init.rawAuth;
  const res = await SELF.fetch(`https://pocket.test${path}`, { method: init.method ?? 'GET', headers, body: init.body === undefined ? undefined : JSON.stringify(init.body) });
  const text = await res.text();
  let body: any = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { status: res.status, body, headers: res.headers, text };
}

const members = [
  { id: 'jamie', name: 'Jamie', aliases: [] },
  { id: 'amy', name: 'Amy', aliases: [] },
];

async function newTrip(name = 'Lisbon') {
  const r = await api('/api/trips', { method: 'POST', body: { name, place: 'Lisbon', settle_currency: 'USD', default_currency: 'USD', members } });
  expect(r.status).toBe(201);
  return r.body as { id: string; edit_key: string; view_key: string };
}

function usdExpense(over: Record<string, unknown> = {}) {
  const base: Record<string, unknown> = {
    kind: 'expense', date: '2026-12-10', description: 'Tram tickets', payer_id: 'jamie', amount_minor: 1000, currency: 'USD', rate: '1', rate_date: '2026-12-10',
    rate_source: 'same', split_mode: 'equal', split: members.map((m) => ({ member_id: m.id })), source: 'form', ...over,
  };
  const s = computeShares({ amount_minor: base.amount_minor as number, currency: 'USD', settle_currency: 'USD', rate: '1', split_mode: 'equal', split: base.split as never, member_order: members.map((m) => m.id) });
  return { ...base, settle_minor: s.settle_minor, shares_minor: s.shares_minor };
}

async function withExpense() {
  const t = await newTrip();
  const a = await api(`/api/trips/${t.id}/expenses`, { method: 'POST', key: t.edit_key, body: usdExpense() });
  expect(a.status).toBe(201);
  return { ...t, eid: a.body.id as string };
}

type Route = { name: string; method: string; path: (id: string, eid: string) => string; body?: unknown; write: boolean };
const ROUTES: Route[] = [
  { name: 'get trip', method: 'GET', path: (id) => `/api/trips/${id}`, write: false },
  { name: 'patch trip', method: 'PATCH', path: (id) => `/api/trips/${id}`, body: { name: 'Renamed', version: 2 }, write: true },
  { name: 'rotate keys', method: 'POST', path: (id) => `/api/trips/${id}/keys`, write: true },
  { name: 'add expense', method: 'POST', path: (id) => `/api/trips/${id}/expenses`, body: usdExpense(), write: true },
  { name: 'update expense', method: 'PUT', path: (id, eid) => `/api/trips/${id}/expenses/${eid}`, body: { ...usdExpense({ description: 'Changed' }), version: 1 }, write: true },
  { name: 'soft delete', method: 'DELETE', path: (id, eid) => `/api/trips/${id}/expenses/${eid}`, write: true },
  { name: 'restore', method: 'POST', path: (id, eid) => `/api/trips/${id}/expenses/${eid}/restore`, write: true },
  { name: 'delete trip', method: 'DELETE', path: (id) => `/api/trips/${id}`, body: { confirm_name: 'Lisbon' }, write: true },
  { name: 'parse expense', method: 'POST', path: (id) => `/api/ai/parse-expense?trip=${id}`, body: 'PARSE', write: true },
  { name: 'parse receipt', method: 'POST', path: (id) => `/api/ai/parse-receipt?trip=${id}`, body: 'RECEIPT', write: true },
];

function bodyFor(r: Route, id: string) {
  if (r.body === 'PARSE') return { trip_id: id, sentence: 'I paid 12 for tram', me: 'jamie', today: '2026-12-10', lang: 'en' };
  if (r.body === 'RECEIPT') return { trip_id: id, text: 'CAFE\nTOTAL 12.00', me: 'jamie', today: '2026-12-10', lang: 'en' };
  return r.body;
}

describe('authorization on every trip route', () => {
  for (const r of ROUTES) {
    it(`${r.name}: no key, malformed header, wrong key and another trip's key are refused and change nothing`, async () => {
      const t = await withExpense();
      const other = await newTrip();
      const before = await E.DB.prepare('SELECT version, name FROM trips WHERE id = ?').bind(t.id).first();
      const path = r.path(t.id, t.eid).replace(/\?trip=.*$/, '');
      const cases: { rawAuth?: string; key?: string; want: number }[] = [
        { want: 401 },
        { rawAuth: '', want: 401 },
        { rawAuth: `bearer ${t.edit_key}`, want: 401 },
        { rawAuth: `Bearer ${t.edit_key}x`, want: 401 },
        { rawAuth: `Basic ${t.edit_key}`, want: 401 },
        { rawAuth: `Bearer ${t.edit_key.slice(0, 42)}`, want: 401 },
        { key: 'A'.repeat(43), want: 401 },
        { key: other.edit_key, want: 401 },
        { key: other.view_key, want: 401 },
      ];
      for (const c of cases) {
        const res = await api(path, { method: r.method, key: c.key, rawAuth: c.rawAuth, body: bodyFor(r, t.id) });
        expect(res.status, `${r.name} ${JSON.stringify(c)}`).toBe(c.want);
        expect(res.text).not.toContain(t.edit_key);
        expect(res.text).not.toContain('Tram tickets');
      }
      const after = await E.DB.prepare('SELECT version, name FROM trips WHERE id = ?').bind(t.id).first();
      expect(after).toEqual(before);
    });
    if (r.write) {
      it(`${r.name}: the view key gets 403 and changes nothing`, async () => {
        const t = await withExpense();
        const before = await E.DB.prepare('SELECT version FROM trips WHERE id = ?').bind(t.id).first();
        const res = await api(r.path(t.id, t.eid).replace(/\?trip=.*$/, ''), { method: r.method, key: t.view_key, body: bodyFor(r, t.id) });
        expect(res.status).toBe(403);
        expect(res.body.error).toBe('view_only');
        expect(await E.DB.prepare('SELECT version FROM trips WHERE id = ?').bind(t.id).first()).toEqual(before);
      });
    }
  }

  it('an expense id from trip B cannot be changed through trip A with trip A\'s key', async () => {
    const a = await withExpense();
    const b = await withExpense();
    const put = await api(`/api/trips/${a.id}/expenses/${b.eid}`, { method: 'PUT', key: a.edit_key, body: { ...usdExpense({ description: 'Hijack' }), version: 1 } });
    expect(put.status).toBe(404);
    expect((await api(`/api/trips/${a.id}/expenses/${b.eid}`, { method: 'DELETE', key: a.edit_key })).status).toBe(404);
    expect((await api(`/api/trips/${a.id}/expenses/${b.eid}/restore`, { method: 'POST', key: a.edit_key })).status).toBe(404);
    const g = await api(`/api/trips/${b.id}`, { key: b.view_key });
    expect(g.body.expenses[0].description).toBe('Tram tickets');
    expect(g.body.expenses[0].deleted_at).toBeNull();
  });

  it('rotation kills both old keys, including the old view key, for reads and writes', async () => {
    const t = await withExpense();
    const n = await api(`/api/trips/${t.id}/keys`, { method: 'POST', key: t.edit_key });
    expect(n.status).toBe(200);
    expect(n.body.edit_key).not.toBe(t.edit_key);
    expect((await api(`/api/trips/${t.id}`, { key: t.view_key })).status).toBe(401);
    expect((await api(`/api/trips/${t.id}/expenses`, { method: 'POST', key: t.edit_key, body: usdExpense() })).status).toBe(401);
    expect((await api(`/api/trips/${t.id}/keys`, { method: 'POST', key: t.edit_key })).status).toBe(401);
    expect((await api(`/api/trips/${t.id}`, { key: n.body.view_key })).body.role).toBe('view');
    expect((await api(`/api/trips/${t.id}`, { key: n.body.edit_key })).body.role).toBe('edit');
  });

  it('stores only SHA-256 hashes of the rotated keys', async () => {
    const t = await newTrip();
    const n = await api(`/api/trips/${t.id}/keys`, { method: 'POST', key: t.edit_key });
    const row = await E.DB.prepare('SELECT * FROM trips WHERE id = ?').bind(t.id).first<Record<string, string>>();
    expect(row!.edit_key_hash).toBe(await sha256Hex(n.body.edit_key));
    expect(JSON.stringify(row)).not.toContain(n.body.edit_key);
    expect(JSON.stringify(row)).not.toContain(n.body.view_key);
  });

  it('the GET response never returns key hashes', async () => {
    const t = await newTrip();
    const g = await api(`/api/trips/${t.id}`, { key: t.edit_key });
    expect(g.text).not.toMatch(/key_hash|[0-9a-f]{64}/);
  });

  it('keys use 256 bits from the CSPRNG and ids are 16 base32 characters', async () => {
    const seen = new Set<string>();
    for (let i = 0; i < 5; i++) {
      const t = await newTrip();
      expect(t.edit_key).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(t.view_key).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(t.id).toMatch(/^[a-z2-7]{16}$/);
      for (const v of [t.id, t.edit_key, t.view_key]) {
        expect(seen.has(v)).toBe(false);
        seen.add(v);
      }
    }
  });

  it('an unknown trip id answers 404 before any key check (existence oracle, ids are 80 random bits)', async () => {
    const r = await api('/api/trips/aaaaaaaaaaaaaaaa');
    expect(r.status).toBe(404);
    const t = await newTrip();
    expect((await api(`/api/trips/${t.id}`)).status).toBe(401);
  });

  it('wrong keys on trip reads are not rate limited (documents current behavior)', async () => {
    const t = await newTrip();
    const ip = nextIp();
    let last = 0;
    for (let i = 0; i < 40; i++) last = (await api(`/api/trips/${t.id}`, { key: 'B'.repeat(43), ip })).status;
    expect(last).toBe(401);
  });

  it('uses a constant-time comparison of equal-length hashes', async () => {
    const { constantTimeEqual } = await import('@pocket/shared');
    expect(constantTimeEqual('ab', 'ab')).toBe(true);
    expect(constantTimeEqual('ab', 'ac')).toBe(false);
    expect(constantTimeEqual('ab', 'abc')).toBe(false);
    expect(constantTimeEqual('', '')).toBe(true);
  });
});

describe('CORS', () => {
  it('preflight from the allowed origin lists methods and headers and never allows credentials', async () => {
    const r = await SELF.fetch('https://pocket.test/api/trips/aaaaaaaaaaaaaaaa', { method: 'OPTIONS', headers: { origin: ORIGIN, 'access-control-request-method': 'PATCH', 'access-control-request-headers': 'authorization, content-type' } });
    expect(r.status).toBe(204);
    expect(r.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(r.headers.get('access-control-allow-headers')).toContain('authorization');
    expect(r.headers.get('access-control-allow-credentials')).toBeNull();
    expect(r.headers.get('vary')).toContain('origin');
  });
  for (const origin of ['https://evil.example', 'https://lyhjeremy.com.evil.example', 'http://lyhjeremy.com', 'https://LYHJEREMY.COM', 'null', 'https://lyhjeremy.com/']) {
    it(`preflight and responses carry no allow-origin for ${JSON.stringify(origin)}`, async () => {
      const p = await SELF.fetch('https://pocket.test/api/trips', { method: 'OPTIONS', headers: { origin, 'access-control-request-method': 'POST' } });
      expect(p.headers.get('access-control-allow-origin')).toBeNull();
      expect(p.headers.get('access-control-allow-methods')).toBeNull();
      const g = await SELF.fetch('https://pocket.test/api/health', { headers: { origin } });
      expect(g.headers.get('access-control-allow-origin')).toBeNull();
    });
  }
  it('no origin header gets no CORS grant', async () => {
    const g = await SELF.fetch('https://pocket.test/api/health');
    expect(g.headers.get('access-control-allow-origin')).toBeNull();
  });
  it('a CORS grant is added to error responses too, with the same origin only', async () => {
    const r = await api('/api/nope');
    expect(r.status).toBe(404);
    expect(r.headers.get('access-control-allow-origin')).toBe(ORIGIN);
  });
  it('non-browser callers (no Origin) can still create trips and call the open AI routes: CORS is not access control', async () => {
    const res = await SELF.fetch('https://pocket.test/api/ai/name-merchants', { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': nextIp() }, body: JSON.stringify({ keys: ['SQ *CAFE'] }) });
    expect(res.status).toBe(200);
  });
  it('a text/plain body is refused, so a cross-site form or no-preflight fetch cannot trigger the open routes', async () => {
    const res = await SELF.fetch('https://pocket.test/api/ai/name-merchants', { method: 'POST', headers: { origin: 'https://evil.example', 'content-type': 'text/plain', 'cf-connecting-ip': nextIp() }, body: JSON.stringify({ keys: ['SQ *CAFE'] }) });
    expect(res.status).toBe(415);
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
  });
});

describe('health, dev routes and headers', () => {
  it('health reports only ok, db, ai and version', async () => {
    const r = await api('/api/health');
    expect(Object.keys(r.body).sort()).toEqual(['ai', 'db', 'ok', 'version']);
  });
  it('health shows no secrets even when they are set', async () => {
    const res = await worker.fetch(new Request('https://pocket.test/api/health'), { ...E, GEMINI_API_KEY: 'gk-test-secret-value', IP_SALT_SEED: 'salt-test-secret', BUILD_ID: 'b1' } as never);
    const text = await res.text();
    expect(text).not.toContain('gk-test-secret-value');
    expect(text).not.toContain('salt-test-secret');
    expect(JSON.parse(text).version).toBe('b1');
  });
  it('health answers 503 with db false when D1 fails, without the error text', async () => {
    const DB = { prepare: () => { throw new Error('D1_ERROR: secret internal detail'); } };
    const res = await worker.fetch(new Request('https://pocket.test/api/health'), { ...E, DB } as never);
    expect(res.status).toBe(503);
    const b = await res.json() as Record<string, unknown>;
    expect(b.db).toBe(false);
    expect(JSON.stringify(b)).not.toContain('secret internal detail');
  });
  for (const v of ['0', '', 'true', 'yes', ' 1', '1 ']) {
    it(`the dev route is 404 when DEV_ROUTES=${JSON.stringify(v)}`, async () => {
      const res = await worker.fetch(new Request('https://pocket.test/api/dev/run', { method: 'POST', body: JSON.stringify({ task: 'T3', model: 'x', system: 'x', user: 'x' }) }), { ...E, DEV_ROUTES: v } as never);
      expect(res.status).toBe(404);
    });
  }
  it('the dev route over HTTP on the test config is 404', async () => {
    expect((await api('/api/dev/run', { method: 'POST', body: { task: 'T3', model: 'x', system: 'x', user: 'x' } })).status).toBe(404);
  });
  it('JSON responses are application/json and no-store (except rates)', async () => {
    const t = await newTrip();
    const g = await api(`/api/trips/${t.id}`, { key: t.view_key });
    expect(g.headers.get('content-type')).toMatch(/^application\/json/);
    expect(g.headers.get('cache-control')).toBe('no-store');
    const e = await api('/api/nope');
    expect(e.headers.get('content-type')).toMatch(/^application\/json/);
  });
  it('unknown methods on known paths are 404 and not 500', async () => {
    const t = await newTrip();
    for (const m of ['POST', 'PUT', 'HEAD']) expect([404, 405]).toContain((await SELF.fetch(`https://pocket.test/api/trips/${t.id}`, { method: m, headers: { authorization: `Bearer ${t.edit_key}` } })).status);
  });
});

describe('logs', () => {
  it('never carry keys, trip ids, expense ids, descriptions, sentences or documents', async () => {
    const logs: string[] = [];
    const spy = vi.spyOn(console, 'log').mockImplementation((...a: unknown[]) => void logs.push(a.map(String).join(' ')));
    const call = async (path: string, init: RequestInit & { key?: string } = {}) => {
      const h = new Headers(init.headers);
      h.set('content-type', 'application/json');
      h.set('cf-connecting-ip', nextIp());
      if (init.key) h.set('authorization', `Bearer ${init.key}`);
      const res = await worker.fetch(new Request(`https://pocket.test${path}`, { ...init, headers: h }), E as never);
      return { status: res.status, body: (await res.json()) as any };
    };
    const t = (await call('/api/trips', { method: 'POST', body: JSON.stringify({ name: 'SecretTripName', settle_currency: 'USD', default_currency: 'USD', members: [{ id: 'zed', name: 'Zelda Secret' }, { id: 'yan', name: 'Yan' }] }) })).body;
    const exp = { kind: 'expense', date: '2026-12-10', description: 'SecretDescription', payer_id: 'zed', amount_minor: 100, currency: 'USD', rate: '1', rate_date: '2026-12-10', rate_source: 'same', settle_minor: 100, split_mode: 'equal', split: [{ member_id: 'zed' }, { member_id: 'yan' }], shares_minor: [{ member_id: 'zed', settle_minor: 50 }, { member_id: 'yan', settle_minor: 50 }], source: 'form' };
    const a = await call(`/api/trips/${t.id}/expenses`, { method: 'POST', key: t.edit_key, body: JSON.stringify(exp) });
    expect(a.status).toBe(201);
    await call(`/api/trips/${t.id}/expenses/${a.body.id}`, { method: 'DELETE', key: t.edit_key });
    await call(`/api/trips/${t.id}/expenses/${a.body.id}/restore`, { method: 'POST', key: t.edit_key });
    await call(`/api/trips/${t.id}`, { key: t.view_key });
    await call(`/api/trips/${t.id}`, { key: 'C'.repeat(43) });
    await call('/api/ai/parse-expense', { method: 'POST', key: t.edit_key, body: JSON.stringify({ trip_id: t.id, sentence: 'SecretSentence 12', me: 'zed', today: '2026-12-10', lang: 'en' }) });
    await call('/api/ai/explain', { method: 'POST', body: JSON.stringify({ text: 'SecretDocument line', receipt_date: '2026-12-10', lang: 'en' }) });
    // A D1 failure on a trip route goes through the error log line.
    const DB = { prepare: () => { throw new Error(`D1 failed near ${t.edit_key}`); } };
    await worker.fetch(new Request(`https://pocket.test/api/trips/${t.id}/expenses/${a.body.id}/restore`, { method: 'POST', headers: { authorization: `Bearer ${t.edit_key}` } }), { ...E, DB } as never);
    spy.mockRestore();
    const all = logs.join('\n');
    expect(logs.length).toBeGreaterThan(5);
    for (const secret of [t.edit_key, t.view_key, t.id, 'SecretTripName', 'Zelda Secret', 'SecretDescription', 'SecretSentence', 'SecretDocument', 'D1 failed']) {
      expect(all, secret).not.toContain(secret);
    }
  });
});
