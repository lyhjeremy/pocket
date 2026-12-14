// Edge tests: per-IP and per-trip limits, daily neuron budgets, D1 failures and the daily cleanup job.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { SELF, env, createScheduledController } from 'cloudflare:test';
import worker from '../src/index';
import { runTask, DAILY_CAP } from '../src/ai';
import { t1OutputSchema, t3OutputSchema, T1_SYSTEM } from '@pocket/shared';

const ORIGIN = 'https://lyhjeremy.com';
const E = env as unknown as Record<string, unknown> & { DB: D1Database };
const today = () => new Date().toISOString().slice(0, 10);
const daysAgo = (n: number) => new Date(Date.now() - n * 86400000).toISOString();

let fetchCalls: string[] = [];
beforeEach(() => {
  fetchCalls = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL) => {
    const u = String(input instanceof Request ? input.url : input);
    fetchCalls.push(u);
    const m = /^https:\/\/api\.frankfurter\.dev\/v1\/(\d{4}-\d{2}-\d{2})\?base=([A-Z]{3})$/.exec(u);
    if (!m) throw new Error(`outside call blocked in test: ${u}`);
    return new Response(JSON.stringify({ amount: 1, base: m[2], date: m[1], rates: { USD: 1.1, EUR: 0.9 } }), { headers: { 'content-type': 'application/json' } });
  });
});
afterEach(() => vi.restoreAllMocks());

let ipN = 0;
const nextIp = () => `198.51.${100 + Math.floor(++ipN / 200)}.${(ipN % 200) + 1}`;

async function api(path: string, init: { method?: string; key?: string; body?: unknown; ip?: string } = {}) {
  const headers: Record<string, string> = { origin: ORIGIN, 'content-type': 'application/json', 'cf-connecting-ip': init.ip ?? nextIp() };
  if (init.key) headers.authorization = `Bearer ${init.key}`;
  const res = await SELF.fetch(`https://pocket.test${path}`, { method: init.method ?? 'GET', headers, body: init.body === undefined ? undefined : JSON.stringify(init.body) });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

const members = [
  { id: 'kai', name: 'Kai', aliases: [] },
  { id: 'lin', name: 'Lin', aliases: [] },
];
async function newTrip() {
  const r = await api('/api/trips', { method: 'POST', body: { name: 'Seoul', settle_currency: 'USD', default_currency: 'USD', members } });
  expect(r.status).toBe(201);
  return r.body as { id: string; edit_key: string; view_key: string };
}
const parseBody = (id: string) => ({ trip_id: id, sentence: 'Kai paid 20 for lunch', me: 'kai', today: '2026-12-10', lang: 'en' });

describe('per-IP and per-trip limits', () => {
  it('trip creation: the 11th from one IP in a day is 429, another IP still works', async () => {
    const ip = nextIp();
    const st: number[] = [];
    for (let i = 0; i < 11; i++) st.push((await api('/api/trips', { method: 'POST', ip, body: { name: 'T', settle_currency: 'USD', default_currency: 'USD', members } })).status);
    expect(st.slice(0, 10).every((s) => s === 201)).toBe(true);
    expect(st[10]).toBe(429);
    expect((await api('/api/trips', { method: 'POST', body: { name: 'T', settle_currency: 'USD', default_currency: 'USD', members } })).status).toBe(201);
  });
  it('explain: the 31st call from one IP in an hour is 429', async () => {
    const ip = nextIp();
    const st: number[] = [];
    for (let i = 0; i < 31; i++) st.push((await api('/api/ai/explain', { method: 'POST', ip, body: { text: 'Water bill. Amount due $40.00.', receipt_date: '2026-12-10', lang: 'en' } })).status);
    expect(st.filter((s) => s === 200)).toHaveLength(30);
    expect(st[30]).toBe(429);
  });
  it('name-merchants: the 21st call from one IP in an hour is 429; the explain bucket is separate', async () => {
    const ip = nextIp();
    let last = 0;
    for (let i = 0; i < 21; i++) last = (await api('/api/ai/name-merchants', { method: 'POST', ip, body: { keys: ['TST*CAFE'] } })).status;
    expect(last).toBe(429);
    expect((await api('/api/ai/explain', { method: 'POST', ip, body: { text: 'Water bill.', receipt_date: '2026-12-10', lang: 'en' } })).status).toBe(200);
  });
  it('parse: the 31st parse from one IP is 429 even across trips', async () => {
    const ip = nextIp();
    const a = await newTrip();
    const b = await newTrip();
    let st = 0;
    for (let i = 0; i < 30; i++) st = (await api('/api/ai/parse-expense', { method: 'POST', ip, key: (i % 2 ? a : b).edit_key, body: parseBody((i % 2 ? a : b).id) })).status;
    expect(st).toBe(200);
    expect((await api('/api/ai/parse-receipt', { method: 'POST', ip, key: a.edit_key, body: { trip_id: a.id, text: 'SHOP\nTOTAL 9.00', me: 'kai', today: '2026-12-10', lang: 'en' } })).status).toBe(429);
  });
  it('parse: the 61st parse for one trip in an hour is 429 even from many IPs', async () => {
    const t = await newTrip();
    const st: number[] = [];
    for (let i = 0; i < 61; i++) st.push((await api('/api/ai/parse-expense', { method: 'POST', ip: nextIp(), key: t.edit_key, body: parseBody(t.id) })).status);
    expect(st.slice(0, 60).every((s) => s === 200)).toBe(true);
    expect(st[60]).toBe(429);
  });
  it('requests that fail validation or auth do not use up the AI allowance', async () => {
    const ip = nextIp();
    const t = await newTrip();
    for (let i = 0; i < 40; i++) await api('/api/ai/parse-expense', { method: 'POST', ip, key: t.view_key, body: parseBody(t.id) });
    for (let i = 0; i < 40; i++) await api('/api/ai/name-merchants', { method: 'POST', ip, body: { keys: [] } });
    expect((await api('/api/ai/parse-expense', { method: 'POST', ip, key: t.edit_key, body: parseBody(t.id) })).status).toBe(200);
    expect((await api('/api/ai/name-merchants', { method: 'POST', ip, body: { keys: ['X'] } })).status).toBe(200);
  });
  it('a 429 says rate_limited and carries no internal detail', async () => {
    const ip = nextIp();
    let r = { status: 0, body: null as any };
    for (let i = 0; i < 21; i++) r = await api('/api/ai/name-merchants', { method: 'POST', ip, body: { keys: ['X'] } });
    expect(r.status).toBe(429);
    expect(Object.keys(r.body).sort()).toEqual(['error', 'message']);
    expect(r.body.error).toBe('rate_limited');
  });
  it('the test-only switch does not turn limits off unless TEST_NO_LIMITS is exactly 1 in mock mode', async () => {
    const { limitsOffForTest } = await import('../src/util');
    for (const v of ['true', 'yes', ' 1', '01', '']) expect(limitsOffForTest({ AI_MODE: 'mock', TEST_NO_LIMITS: v } as never)).toBe(false);
    expect(limitsOffForTest({ AI_MODE: 'down', TEST_NO_LIMITS: '1' } as never)).toBe(false);
  });
});

describe('daily neuron budgets fail closed', () => {
  async function useUp(task: string, n: number) {
    await E.DB.prepare('INSERT INTO usage_daily (day, task, calls, neurons) VALUES (?, ?, 1, ?) ON CONFLICT(day, task) DO UPDATE SET neurons = excluded.neurons').bind(today(), task, n).run();
  }
  const neverAi = { run: () => { throw new Error('AI must not be called over budget'); } };

  it('over the cap with no Gemini: 503 budget_used and no model call, for every group', async () => {
    await useUp('T3', DAILY_CAP.name);
    await useUp('T4', DAILY_CAP.explain);
    await useUp('T2', DAILY_CAP.parse);
    const offEnv = { ...E, AI_MODE: 'down', AI: neverAi, GEMINI_API_KEY: undefined } as never;
    for (const task of ['T1', 'T2', 'T3', 'T4'] as const) {
      await expect(runTask(offEnv, { task, system: 's', user: 'u', schema: t3OutputSchema as never, mock: () => ({}) as never })).rejects.toMatchObject({ status: 503, code: 'budget_used' });
    }
    const r = await worker.fetch(new Request('https://pocket.test/api/ai/name-merchants', { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': nextIp() }, body: JSON.stringify({ keys: ['X'] }) }), offEnv);
    expect(r.status).toBe(503);
    expect(((await r.json()) as { error: string }).error).toBe('budget_used');
    const b = await api('/api/budget');
    expect(b.body.remaining).toEqual({ parse: 0, name: 0, explain: 0 });
    // Leave the counters as they were for other tests in this file.
    await E.DB.prepare('DELETE FROM usage_daily WHERE day = ?').bind(today()).run();
  });
  it('T1 over the cap moves to Gemini when a key is set (fetch mocked), and fails closed with budget_used when Gemini fails', async () => {
    await useUp('T1', DAILY_CAP.parse + 1);
    vi.restoreAllMocks();
    let geminiCalls = 0;
    let geminiReply: Response | Error = new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"payer":"Kai","amount":20,"currency":"USD","unsure":[]}' }] } }] }));
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL) => {
      const u = String(input instanceof Request ? input.url : input);
      if (!u.startsWith('https://generativelanguage.googleapis.com/')) throw new Error(`outside call blocked in test: ${u}`);
      geminiCalls++;
      if (geminiReply instanceof Error) throw geminiReply;
      return geminiReply.clone();
    });
    const genv = { ...E, AI_MODE: 'down', AI: neverAi, GEMINI_API_KEY: 'test-not-a-real-key' } as never;
    const ok = await runTask(genv, { task: 'T1', system: T1_SYSTEM, user: '{}', schema: t1OutputSchema, mock: () => ({}) as never });
    expect(ok.provider).toBe('gemini');
    expect(geminiCalls).toBe(1);
    geminiReply = new Error('network down');
    await expect(runTask(genv, { task: 'T1', system: T1_SYSTEM, user: '{}', schema: t1OutputSchema, mock: () => ({}) as never })).rejects.toMatchObject({ status: 503, code: 'budget_used' });
    // T3 and T4 never go to Gemini, even with a key.
    await useUp('T3', DAILY_CAP.name);
    const before = geminiCalls;
    await expect(runTask(genv, { task: 'T3', system: 's', user: 'u', schema: t3OutputSchema, mock: () => ({}) as never })).rejects.toMatchObject({ code: 'budget_used' });
    expect(geminiCalls).toBe(before);
    await E.DB.prepare('DELETE FROM usage_daily WHERE day = ?').bind(today()).run();
  });
  it('under the cap with the AI down and no Gemini: 503 ai_unavailable', async () => {
    await E.DB.prepare('DELETE FROM usage_daily WHERE day = ?').bind(today()).run();
    await expect(runTask({ ...E, AI_MODE: 'down', AI: neverAi } as never, { task: 'T4', system: 's', user: 'u', schema: t3OutputSchema as never, mock: () => ({}) as never })).rejects.toMatchObject({ status: 503, code: 'ai_unavailable' });
  });
  it('a budget row from yesterday does not count today', async () => {
    await E.DB.prepare('INSERT OR REPLACE INTO usage_daily (day, task, calls, neurons) VALUES (?, ?, 1, ?)').bind('2000-01-01', 'T3', 1e9).run();
    const b = await api('/api/budget');
    expect(b.body.remaining.name).toBe(DAILY_CAP.name);
  });
});

describe('D1 failures', () => {
  function brokenDb(msg = 'D1_ERROR: internal detail 7f3a') {
    const stmt = { bind: () => stmt, first: async () => { throw new Error(msg); }, all: async () => { throw new Error(msg); }, run: async () => { throw new Error(msg); } };
    return { prepare: () => stmt, batch: async () => { throw new Error(msg); } };
  }
  const routes: [string, string, unknown?][] = [
    ['POST', '/api/trips', { name: 'X', settle_currency: 'USD', default_currency: 'USD', members }],
    ['GET', '/api/trips/abcdefghijklmnop'],
    ['PATCH', '/api/trips/abcdefghijklmnop', { name: 'x', version: 1 }],
    ['POST', '/api/trips/abcdefghijklmnop/expenses', {}],
    ['GET', '/api/rates?date=2026-12-10&base=USD'],
    ['GET', '/api/budget'],
    ['POST', '/api/ai/name-merchants', { keys: ['X'] }],
    ['POST', '/api/ai/explain', { text: 'Bill', receipt_date: '2026-12-10', lang: 'en' }],
  ];
  for (const [m, path, body] of routes) {
    it(`${m} ${path.split('?')[0]} answers 500 server_error with no detail`, async () => {
      const res = await worker.fetch(
        new Request(`https://pocket.test${path}`, { method: m, headers: { origin: ORIGIN, 'content-type': 'application/json', authorization: `Bearer ${'A'.repeat(43)}` }, body: body === undefined ? undefined : JSON.stringify(body) }),
        { ...E, DB: brokenDb() } as never,
      );
      expect(res.status).toBe(500);
      const text = await res.text();
      expect(JSON.parse(text)).toEqual({ error: 'server_error' });
      expect(text).not.toContain('7f3a');
      expect(res.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    });
  }
  it('a D1 failure halfway through an AI call (usage write) still answers 500 without detail', async () => {
    let n = 0;
    const real = E.DB;
    const flaky = {
      prepare: (sql: string) => {
        if (/usage_daily/.test(sql) && n++ >= 0) throw new Error('D1 write failed 9c1d');
        return real.prepare(sql);
      },
      batch: (s: D1PreparedStatement[]) => real.batch(s),
    };
    const res = await worker.fetch(new Request('https://pocket.test/api/ai/name-merchants', { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': nextIp() }, body: JSON.stringify({ keys: ['X'] }) }), { ...E, DB: flaky } as never);
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain('9c1d');
  });
});

describe('daily cleanup job', () => {
  async function seedTrip(id: string, lastChanged: string) {
    await E.DB.batch([
      E.DB.prepare("INSERT INTO trips (id, name, place, settle_currency, default_currency, edit_key_hash, view_key_hash, created_at, last_changed_at, version) VALUES (?, 'Seed', '', 'USD', 'USD', 'x', 'y', ?, ?, 1)").bind(id, lastChanged, lastChanged),
      E.DB.prepare("INSERT INTO members (trip_id, id, name, aliases, ord) VALUES (?, 'kai', 'Kai', '[]', 0)").bind(id),
    ]);
  }
  async function seedExpense(tripId: string, id: string, deletedAt: string | null) {
    await E.DB.prepare(
      `INSERT INTO expenses (trip_id, id, kind, date, description, payer_id, amount_minor, currency, rate, rate_date, rate_source, settle_minor, split_mode, split, shares, source, created_at, updated_at, deleted_at)
       VALUES (?, ?, 'expense', '2026-01-01', 'x', 'kai', 1, 'USD', '1', '2026-01-01', 'same', 1, 'equal', '[]', '[]', 'form', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', ?)`,
    ).bind(tripId, id, deletedAt).run();
  }
  const count = async (sql: string, ...b: unknown[]) => (await E.DB.prepare(sql).bind(...b).first<{ n: number }>())!.n;

  it('deletes trips idle over 365 days with their members and expenses, and soft deletes past 30 days only', async () => {
    await seedTrip('cronoldtripaaaaa', daysAgo(366));
    await seedExpense('cronoldtripaaaaa', 'oldexpaaaa', null);
    await seedTrip('cronkepttripaaaa', daysAgo(364));
    await seedExpense('cronkepttripaaaa', 'del31aaaaa', daysAgo(31));
    await seedExpense('cronkepttripaaaa', 'del29aaaaa', daysAgo(29));
    await seedExpense('cronkepttripaaaa', 'liveaaaaaa', null);
    await E.DB.prepare('INSERT OR REPLACE INTO usage_daily (day, task, calls, neurons) VALUES (?, ?, 1, 1)').bind(daysAgo(401).slice(0, 10), 'T1').run();
    await E.DB.prepare('INSERT OR REPLACE INTO counts_daily (day, metric, n) VALUES (?, ?, 1)').bind(daysAgo(401).slice(0, 10), 'parses').run();
    await E.DB.prepare('INSERT OR REPLACE INTO limits_window (bucket, window, n) VALUES (?, ?, 1)').bind('v:parse:old', daysAgo(3).slice(0, 13)).run();
    await E.DB.prepare('INSERT OR REPLACE INTO limits_window (bucket, window, n) VALUES (?, ?, 1)').bind('v:trip:old', daysAgo(3).slice(0, 10)).run();
    await E.DB.prepare('INSERT OR REPLACE INTO limits_window (bucket, window, n) VALUES (?, ?, 1)').bind('v:trip:today', today()).run();

    await worker.scheduled(createScheduledController({ scheduledTime: Date.now(), cron: '0 9 * * *' }), E as never);

    expect(await count('SELECT COUNT(*) AS n FROM trips WHERE id = ?', 'cronoldtripaaaaa')).toBe(0);
    expect(await count('SELECT COUNT(*) AS n FROM members WHERE trip_id = ?', 'cronoldtripaaaaa')).toBe(0);
    expect(await count('SELECT COUNT(*) AS n FROM expenses WHERE trip_id = ?', 'cronoldtripaaaaa')).toBe(0);
    expect(await count('SELECT COUNT(*) AS n FROM trips WHERE id = ?', 'cronkepttripaaaa')).toBe(1);
    expect(await count('SELECT COUNT(*) AS n FROM expenses WHERE id = ?', 'del31aaaaa')).toBe(0);
    expect(await count('SELECT COUNT(*) AS n FROM expenses WHERE id = ?', 'del29aaaaa')).toBe(1);
    expect(await count('SELECT COUNT(*) AS n FROM expenses WHERE id = ?', 'liveaaaaaa')).toBe(1);
    expect(await count('SELECT COUNT(*) AS n FROM usage_daily WHERE day = ?', daysAgo(401).slice(0, 10))).toBe(0);
    expect(await count('SELECT COUNT(*) AS n FROM counts_daily WHERE day = ?', daysAgo(401).slice(0, 10))).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM limits_window WHERE bucket IN ('v:parse:old', 'v:trip:old')")).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM limits_window WHERE bucket = 'v:trip:today'")).toBe(1);
    // The job also warms today's rates for six bases through the (mocked) fetch only.
    expect(fetchCalls.every((u) => u.startsWith('https://api.frankfurter.dev/'))).toBe(true);
  });
  it('a trip that is only read, never changed, still expires: reads do not extend its life', async () => {
    const t = await newTrip();
    await E.DB.prepare('UPDATE trips SET last_changed_at = ? WHERE id = ?').bind(daysAgo(366), t.id).run();
    expect((await api(`/api/trips/${t.id}`, { key: t.view_key })).status).toBe(200);
    await worker.scheduled(createScheduledController(), E as never);
    expect((await api(`/api/trips/${t.id}`, { key: t.view_key })).status).toBe(404);
  });
  it('the job survives the rates source failing', async () => {
    vi.restoreAllMocks();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => { throw new Error('offline'); });
    await expect(worker.scheduled(createScheduledController(), E as never)).resolves.toBeUndefined();
  });
  it('expenses deleted under 30 days ago stay listed; older ones drop out of GET before the job runs', async () => {
    const t = await newTrip();
    await seedExpense(t.id, 'getold3100', daysAgo(31));
    await seedExpense(t.id, 'getnew2900', daysAgo(29));
    const g = await api(`/api/trips/${t.id}`, { key: t.view_key });
    expect(g.body.expenses.map((e: { id: string }) => e.id)).toEqual(['getnew2900']);
  });
});
