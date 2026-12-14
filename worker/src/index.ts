// Pocket API Worker: routes, AI tasks, rates, limits and the daily job.
import {
  parseExpenseReq, parseReceiptReq, nameMerchantsReq, explainReq, t1OutputSchema, t2OutputSchema, t3OutputSchema, t4OutputSchema,
  T1_SYSTEM, T2_SYSTEM, T3_SYSTEM, t1User, t2User, t3User, t4System, t4User, PROMPT_VERSION, draftFromT1, draftFromT2,
  applyPaperRules, maskKeyForAi, maskText, type OfficialOrg, type OfficialContact, type T1Output, type T2Output, type T3Output, type T4Output, type Lang,
} from '@pocket/shared';
import orgsJson from '../../data/official-orgs.json';
import contactsJson from '../../data/official-contacts.json';
import { HttpError, type Env } from './env';
import { json, corsHeaders, readJson, visitorHash, bump, windowLimit, hourKey, burst, todayUtc } from './util';
import { getTrip, createTrip, patchTrip, rotateKeys, deleteTrip, addExpense, updateExpense, softDelete, purge, authTrip, loadMembers } from './trips';
import { getRates } from './rates';
import { runTask, remaining, type Task } from './ai';

const ORGS = orgsJson as OfficialOrg[];
const CONTACTS = contactsJson as OfficialContact[];
const DIRECTORY_CONTACTS = CONTACTS.flatMap((c) => c.contacts);

function parse<T>(schema: { safeParse(x: unknown): { success: true; data: T } | { success: false; error: { issues: { message: string }[] } } }, body: unknown): T {
  const p = schema.safeParse(body);
  if (!p.success) throw new HttpError(400, 'invalid', p.error.issues[0]?.message);
  return p.data;
}

// ---------- Mock answers for tests and local UI work (AI_MODE=mock) ----------

function mockT1(sentence: string, me: string | null, members: string[], currency: string): T1Output {
  const m = /(\d[\d,]*(?:\.\d+)?)/.exec(sentence);
  return { payer: me ?? members[0], amount: m ? Number(m[1].replace(/,/g, '')) : null, currency, date: null, description: sentence.slice(0, 40), split_mode: 'equal', split: Object.fromEntries(members.map((n) => [n, 1])), unsure: m ? [] : ['amount'] };
}

function mockT2(text: string, currency: string): T2Output {
  const nums = [...text.matchAll(/(\d+[.:]\d{2})/g)].map((x) => Number(x[1].replace(':', '.')));
  return { merchant: text.split('\n')[0].slice(0, 40), total: nums.length ? Math.max(...nums) : null, currency, date: null, items: [], unsure: [] };
}

function mockT3(keys: string[]): T3Output {
  return { results: keys.map((k) => ({ key: k, name: k.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()), category: 'other', confidence: 'low' as const })) };
}

function mockT4(text: string): T4Output {
  const amt = /\$([\d,]+\.\d{2})/.exec(text);
  return {
    kind: 'other', sender_as_written: text.split('\n')[0].slice(0, 60), scam_judgment: 'unclear', scam_signals: [], amount_due: amt ? Number(amt[1].replace(/,/g, '')) : null,
    currency: amt ? 'USD' : null, act_by: null, act_by_quote: '', what_it_is: 'Test answer: a document Pocket read in test mode.', next_steps: ['Read the document again carefully.'], contacts_used: [],
  };
}

// ---------- Routes ----------

async function aiLimits(env: Env, req: Request, task: Task, tripId?: string): Promise<void> {
  const v = await visitorHash(req, env);
  await burst(env, `ai:${v}`);
  await windowLimit(env, `v:${task === 'T3' ? 'name' : task === 'T4' ? 'explain' : 'parse'}:${v}`, hourKey(), task === 'T3' ? 20 : 30);
  if (tripId) await windowLimit(env, `t:parse:${tripId}`, hourKey(), 60);
}

async function tripContext(env: Env, req: Request, tripId: string, me: string | null, today: string) {
  const { trip } = await authTrip(env, req, tripId, 'edit');
  const members = await loadMembers(env, tripId);
  const meRow = members.find((m) => m.id === me) ?? null;
  return {
    trip,
    members,
    ctx: { members: members.map((m) => ({ name: m.name, aliases: m.aliases })), me: meRow?.name ?? null, place: trip.place, default_currency: trip.default_currency, today },
  };
}

function routesFor(kind: string, judgment: string, text: string, lang: Lang) {
  const out: OfficialContact[] = [];
  const pick = (k: string) => CONTACTS.find((c) => c.kind === k);
  if (judgment === 'likely_scam') {
    const lower = text.toLowerCase();
    if (/\busps\b|postal/.test(lower) || kind === 'delivery_message') out.push(pick('usps')!);
    if (/\birs\b|internal revenue/.test(lower)) out.push(pick('irs')!);
    if (/social security|\bssa\b/.test(lower)) out.push(pick('ssa')!);
    if (/\bbank\b|card|banking/.test(lower) || kind === 'bank_or_card_notice') out.push(pick('bank')!);
    out.push(pick('scam_report')!);
  } else {
    const r = pick(kind);
    if (r) out.push(r);
    if (judgment === 'unclear') out.push(pick('scam_report')!);
  }
  return out.filter(Boolean).map((c) => ({ kind: c.kind, text: c.route[lang], source_url: c.source_url }));
}

async function route(req: Request, env: Env, url: URL): Promise<Response> {
  const p = url.pathname.replace(/\/+$/, '');
  const m = req.method;
  let r: RegExpExecArray | null;

  if (p === '/api/health' && m === 'GET') {
    let db = false;
    try {
      db = (await env.DB.prepare('SELECT 1 AS ok').first<{ ok: number }>())?.ok === 1;
    } catch {
      db = false;
    }
    let ai = env.AI_MODE === 'mock';
    if (!ai && db) {
      const row = await env.DB.prepare("SELECT value FROM meta WHERE key = 'ai_ok'").first<{ value: string }>();
      ai = !!row && Date.now() - Date.parse(row.value) < 36 * 3600 * 1000;
      if (!ai && env.AI_MODE === 'live') {
        try {
          await env.AI.run(env.MODEL_PARSE as never, { messages: [{ role: 'user', content: 'Reply with OK.' }], max_tokens: 3, chat_template_kwargs: { enable_thinking: false } } as never);
          ai = true;
          await env.DB.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('ai_ok', ?)").bind(new Date().toISOString()).run();
        } catch {
          ai = false;
        }
      }
    }
    return json({ ok: db && ai, db, ai, version: env.BUILD_ID ?? 'dev' }, db && ai ? 200 : 503);
  }

  if (p === '/api/budget' && m === 'GET') return json({ remaining: await remaining(env), resets_at: `${todayUtc()}T24:00:00Z` });

  if (p === '/api/rates' && m === 'GET') {
    const date = url.searchParams.get('date') ?? todayUtc();
    const base = (url.searchParams.get('base') ?? '').toUpperCase();
    const v = await visitorHash(req, env);
    return json(await getRates(env, date, base, () => windowLimit(env, `v:rates:${v}`, hourKey(), 30)), 200, { 'cache-control': 'public, max-age=3600' });
  }

  if (p === '/api/trips' && m === 'POST') {
    const v = await visitorHash(req, env);
    await burst(env, `trip:${v}`);
    await windowLimit(env, `v:trip:${v}`, todayUtc(), 10);
    const out = await createTrip(env, await readJson(req));
    await bump(env, 'trips_created');
    return json(out, 201);
  }

  if ((r = /^\/api\/trips\/([a-z2-7]{16})$/.exec(p))) {
    const id = r[1];
    if (m === 'GET') return json(await getTrip(env, req, id));
    if (m === 'PATCH') return json(await patchTrip(env, req, id, await readJson(req)));
    if (m === 'DELETE') return json(await deleteTrip(env, req, id, await readJson(req)));
  }
  if ((r = /^\/api\/trips\/([a-z2-7]{16})\/keys$/.exec(p)) && m === 'POST') return json(await rotateKeys(env, req, r[1]));
  if ((r = /^\/api\/trips\/([a-z2-7]{16})\/expenses$/.exec(p)) && m === 'POST') {
    const out = await addExpense(env, req, r[1], await readJson(req));
    await bump(env, 'expenses_added');
    return json(out, 201);
  }
  if ((r = /^\/api\/trips\/([a-z2-7]{16})\/expenses\/([a-z2-7]{10})$/.exec(p))) {
    if (m === 'PUT') return json(await updateExpense(env, req, r[1], r[2], await readJson(req)));
    if (m === 'DELETE') return json(await softDelete(env, req, r[1], r[2], false));
  }
  if ((r = /^\/api\/trips\/([a-z2-7]{16})\/expenses\/([a-z2-7]{10})\/restore$/.exec(p)) && m === 'POST') return json(await softDelete(env, req, r[1], r[2], true));

  if (p === '/api/ai/parse-expense' && m === 'POST') {
    const body = (await readJson(req)) as { trip_id?: string };
    const b = parse(parseExpenseReq, body);
    const tripId = String(body.trip_id ?? '');
    const { members, ctx } = await tripContext(env, req, tripId, b.me, b.today);
    await aiLimits(env, req, 'T1', tripId);
    const res = await runTask(env, { task: 'T1', system: T1_SYSTEM, user: t1User(ctx, b.sentence), schema: t1OutputSchema, mock: () => mockT1(b.sentence, ctx.me, ctx.members.map((x) => x.name), ctx.default_currency) });
    await bump(env, 'parses');
    return json({ draft: draftFromT1(res.data, members, b.me, b.today, b.sentence), provider: res.provider, model: res.model, prompt: PROMPT_VERSION.T1 });
  }

  if (p === '/api/ai/parse-receipt' && m === 'POST') {
    const body = (await readJson(req)) as { trip_id?: string };
    const b = parse(parseReceiptReq, body);
    const tripId = String(body.trip_id ?? '');
    const { members, ctx } = await tripContext(env, req, tripId, b.me, b.today);
    await aiLimits(env, req, 'T2', tripId);
    const res = await runTask(env, { task: 'T2', system: T2_SYSTEM, user: t2User(ctx, b.text), schema: t2OutputSchema, mock: () => mockT2(b.text, ctx.default_currency) });
    await bump(env, 'receipts');
    return json({ draft: draftFromT2(res.data, members, b.me, b.today), provider: res.provider, model: res.model, prompt: PROMPT_VERSION.T2 });
  }

  if (p === '/api/ai/name-merchants' && m === 'POST') {
    const b = parse(nameMerchantsReq, await readJson(req));
    await aiLimits(env, req, 'T3');
    const keys = b.keys.map(maskKeyForAi);
    const res = await runTask(env, { task: 'T3', system: T3_SYSTEM, user: t3User(keys), schema: t3OutputSchema, mock: () => mockT3(keys) });
    await bump(env, 'name_batches');
    // Map results back to the keys as sent; the model may reorder or drop some.
    const byKey = new Map(res.data.results.map((x) => [x.key.toUpperCase(), x]));
    const sameLength = res.data.results.length === keys.length;
    const results = keys.map((k, i) => {
      const hit = byKey.get(k.toUpperCase()) ?? (sameLength ? res.data.results[i] : undefined);
      return hit ? { key: b.keys[i], name: hit.name.slice(0, 60), category: hit.category, confidence: hit.confidence } : { key: b.keys[i], name: null, category: 'other', confidence: 'low' };
    });
    return json({ results, provider: res.provider, model: res.model, prompt: PROMPT_VERSION.T3 });
  }

  if (p === '/api/ai/explain' && m === 'POST') {
    const b = parse(explainReq, await readJson(req, 40 * 1024));
    await aiLimits(env, req, 'T4');
    // Mask again on the server in case a client skipped it; the app masks first and shows what it hid.
    const masked = maskText(b.text).text;
    const res = await runTask(env, { task: 'T4', system: t4System(b.lang), user: t4User(masked, b.receipt_date), schema: t4OutputSchema, mock: () => mockT4(masked) });
    const checked = applyPaperRules(res.data, masked, b.receipt_date, ORGS, DIRECTORY_CONTACTS);
    await bump(env, 'explains');
    if (checked.removed_contacts.length) await bump(env, 'contacts_removed');
    return json({
      answer: checked.explanation,
      judgment: checked.judgment,
      signals: checked.signals,
      rule_hits: checked.rule_hits.map((h) => h.signal),
      act_by: checked.act_by,
      amount_confirmed: checked.amount_confirmed,
      removed_count: checked.removed_contacts.length,
      routes: routesFor(checked.explanation.kind, checked.judgment, masked, b.lang),
      provider: res.provider,
      model: res.model,
      prompt: PROMPT_VERSION.T4,
    });
  }

  // Local-only route for the bake-off: runs one task on a named model and returns the raw result.
  if (p === '/api/dev/run' && m === 'POST' && env.DEV_ROUTES === '1') {
    const b = (await readJson(req, 64 * 1024)) as { task: Task; model: string; system: string; user: string };
    const schema = { T1: t1OutputSchema, T2: t2OutputSchema, T3: t3OutputSchema, T4: t4OutputSchema }[b.task];
    try {
      const res = await runTask(env, { task: b.task, system: b.system, user: b.user, schema: schema as never, mock: () => ({}) as never, model: b.model, allowGemini: false });
      return json(res);
    } catch (e) {
      return json({ error: (e as Error).message }, 200);
    }
  }

  throw new HttpError(404, 'not_found');
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const cors = corsHeaders(req, env);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    const t0 = Date.now();
    let res: Response;
    try {
      res = await route(req, env, url);
    } catch (e) {
      if (e instanceof HttpError) res = json({ error: e.code, message: e.message, ...e.extra }, e.status);
      else {
        console.log(JSON.stringify({ route: url.pathname.replace(/[a-z2-7]{16}/, ':id').replace(/[a-z2-7]{10}$/, ':eid'), error: (e as Error).name }));
        res = json({ error: 'server_error' }, 500);
      }
    }
    // Logs carry route, method, status and timing only, never bodies.
    console.log(JSON.stringify({ route: url.pathname.replace(/\/[a-z2-7]{16}/, '/:id').replace(/\/[a-z2-7]{10}(?=\/|$)/, '/:eid'), method: req.method, status: res.status, ms: Date.now() - t0 }));
    const h = new Headers(res.headers);
    for (const [k, v] of Object.entries(cors)) h.set(k, v);
    return new Response(res.body, { status: res.status, headers: h });
  },
  async scheduled(_c: ScheduledController, env: Env): Promise<void> {
    const r = await purge(env);
    console.log(JSON.stringify({ cron: 'purge', ...r }));
    for (const base of ['USD', 'EUR', 'HKD', 'JPY', 'CNY', 'GBP']) {
      try {
        await getRates(env, todayUtc(), base);
      } catch {
        /* rates are fetched again on demand */
      }
    }
  },
};
