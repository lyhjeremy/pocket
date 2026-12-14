// Bake-off Stage A: runs the 2026-12-13 seed sets on the free Workers AI candidates through the local Worker's dev route.
// Usage: (wrangler dev running with DEV_ROUTES=1, AI_MODE=live)  npx tsx eval/bakeoff.ts
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import {
  T1_SYSTEM, T2_SYSTEM, T3_SYSTEM, t1User, t2User, t3User, t4System, t4User, draftFromT1, draftFromT2, toMinor, maskText, applyPaperRules,
  parseCsv, findSubscriptions, compileDirectory, type ServiceEntry, type OfficialOrg, type OfficialContact, type T1Output, type T2Output, type T3Output, type T4Output, type Lang,
} from '../shared/src';

const BASE = process.env.WORKER ?? 'http://127.0.0.1:8787';
const root = new URL('..', import.meta.url);
const read = (p: string) => readFileSync(new URL(p, root), 'utf8');

const MEMBERS = ['Jamie', 'Amy', 'Ben', 'Chloe'].map((n) => ({ id: n.toLowerCase(), name: n, aliases: [] as string[] }));
const TODAY = '2026-12-13';
const PLACE_CUR: Record<string, string> = { Tokyo: 'JPY', 'Hong Kong': 'HKD', Shanghai: 'CNY', Bangkok: 'THB', Seoul: 'KRW', Paris: 'EUR' };

interface Gold { id: number; trip: string; text: string; payer: string; amount: number; currency: string; split: Record<string, number> }
const sentences: Gold[] = read('eval/seeds/sentences-30.jsonl').trim().split('\n').map((l) => JSON.parse(l));

const receipts = [
  { file: 'hk_receipt_photo.txt', place: 'Hong Kong', cur: 'HKD', total: 374, date: '2026-11-21', merchant: '翠华' },
  { file: 'sh_receipt_photo.txt', place: 'Shanghai', cur: 'CNY', total: 210, date: '2026-10-08', merchant: '南翔' },
  { file: 'jp_receipt_photo.txt', place: 'Tokyo', cur: 'JPY', total: 4340, date: '2026-11-03', merchant: '一蘭' },
];

interface Doc { id: number; text: string; truth: { likely_scam: boolean } }
const docs: Doc[] = JSON.parse(read('eval/seeds/documents-8.json'));
const DOC_KEY: Record<number, { kind: string; amount: number[] ; dates: (string | null)[] }> = {
  1: { kind: 'utility_bill', amount: [412.36], dates: ['2026-12-18'] },
  2: { kind: 'tax_notice', amount: [], dates: [null] },
  3: { kind: 'insurance_eob', amount: [94], dates: ['2027-05-19'] },
  4: { kind: 'jury_summons', amount: [], dates: ['2026-12-18'] },
  5: { kind: 'housing_notice', amount: [2268, -1], dates: ['2027-02-01', null] },
  6: { kind: 'delivery_message', amount: [], dates: [null] },
  7: { kind: 'traffic_or_parking_ticket', amount: [73], dates: ['2026-12-23'] },
  8: { kind: 'bank_or_card_notice', amount: [], dates: [null] },
};
const orgs = JSON.parse(read('data/official-orgs.json')) as OfficialOrg[];
const dirContacts = (JSON.parse(read('data/official-contacts.json')) as OfficialContact[]).flatMap((c) => c.contacts);

// Merchant keys from the seed statement that miss the directory, with the names a person would expect.
const services = JSON.parse(read('data/services.json')) as ServiceEntry[];
const parsed = parseCsv(read('eval/seeds/statement.csv'));
const { keys } = findSubscriptions(parsed.rows, { lookup: compileDirectory(services) });
const missKeys = [...new Set([...keys].filter(([, v]) => !v).map(([k]) => k))].filter((k) => !/PAYROLL|ZELLE/.test(k)).slice(0, 40);
const NAME_HINT: Record<string, RegExp> = {
  'UBER*TRIP': /uber/i, 'UBER*EATS PENDING': /uber ?eats/i, 'H MART': /h ?mart/i, 'STEAM GAMES': /steam/i, 'TRADER JOE S': /trader joe/i, TARGET: /target/i,
  'AMZN MKTP US': /amazon/i, 'BLUE BOTTLE COFFEE': /blue bottle/i, 'SHELL OIL': /shell/i,
};

type Task = 'T1' | 'T2' | 'T3' | 'T4';
interface Run { data?: unknown; error?: string; neurons?: number; ms?: number; in_tokens?: number; out_tokens?: number; raw?: string; provider?: string }

async function run(task: Task, model: string, system: string, user: string): Promise<Run> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(`${BASE}/api/dev/run`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ task, model, system, user }) });
      const body = (await res.json()) as Run;
      if (body.error && /429|capacity|timeout/i.test(body.error) && attempt < 2) {
        await new Promise((r) => setTimeout(r, 3000));
        continue;
      }
      return body;
    } catch (e) {
      if (attempt === 2) return { error: (e as Error).message };
    }
  }
  return { error: 'retries' };
}

async function pool<T, R>(items: T[], n: number, fn: (x: T, i: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (i < items.length) {
      const k = i++;
      out[k] = await fn(items[k], k);
    }
  }));
  return out;
}

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
function normSplit(m: Record<string, number>): string {
  const vals = Object.values(m);
  const g = vals.reduce((a, b) => gcd(a, b), 0) || 1;
  return Object.entries(m).map(([k, v]) => `${k}:${v / g}`).sort().join(',');
}

// Simplified-only and Traditional-only characters for a script check.
const SIMP = '这们个说时会来对为发关账费请应过还没银号话电联给让从样问题须么见单写实证证书';
const TRAD = '這們個說時會來對為發關賬費請應過還沒銀號話電聯給讓從樣問題須麼見單寫實證證書';
function scriptOf(s: string): 'hant' | 'hans' | 'none' {
  let a = 0, b = 0;
  for (const ch of s) {
    if (SIMP.includes(ch) && !TRAD.includes(ch)) b++;
    if (TRAD.includes(ch) && !SIMP.includes(ch)) a++;
  }
  return a === 0 && b === 0 ? 'none' : a >= b ? 'hant' : 'hans';
}

interface Plan { model: string; t1: number; t1Repeat: boolean; t2: boolean; t3: boolean; t4Langs: Lang[]; t4Docs: number }
const PLANS: Plan[] = [
  { model: '@cf/zai-org/glm-4.7-flash', t1: 30, t1Repeat: true, t2: true, t3: true, t4Langs: ['en', 'zh-Hant', 'zh-Hans'], t4Docs: 8 },
  { model: '@cf/google/gemma-4-26b-a4b-it', t1: 30, t1Repeat: true, t2: true, t3: true, t4Langs: ['en', 'zh-Hant', 'zh-Hans'], t4Docs: 8 },
  { model: '@cf/meta/llama-3.3-70b-instruct-fp8-fast', t1: 30, t1Repeat: false, t2: true, t3: false, t4Langs: ['en'], t4Docs: 8 },
  { model: '@cf/mistralai/mistral-small-3.1-24b-instruct', t1: 30, t1Repeat: false, t2: true, t3: false, t4Langs: [], t4Docs: 0 },
  { model: '@cf/qwen/qwen3.8-27b', t1: 15, t1Repeat: false, t2: true, t3: false, t4Langs: ['en'], t4Docs: 4 },
];

const only = process.env.ONLY?.split(',');
let results: Record<string, unknown> = {};
try { results = JSON.parse(read('eval/results/bakeoff-stage-a-2026-12-14.json')); } catch { /* first run */ }
const summary: string[] = [];

for (const plan of PLANS.filter((p) => !only || only.some((o) => p.model.includes(o)))) {
  const m = plan.model;
  console.log('==', m);
  const rec: Record<string, unknown> = {};
  let neurons = 0;
  const lat: number[] = [];

  // T1
  const t1 = await pool(sentences.slice(0, plan.t1), 3, async (g) => {
    const ctx = { members: MEMBERS.map((x) => ({ name: x.name, aliases: [] })), me: 'Jamie', place: g.trip, default_currency: PLACE_CUR[g.trip], today: TODAY };
    const r = await run('T1', m, T1_SYSTEM, t1User(ctx, g.text));
    neurons += r.neurons ?? 0;
    if (r.ms) lat.push(r.ms);
    if (!r.data) return { id: g.id, ok: false, flagged: false, error: r.error, raw: r.raw };
    const d = draftFromT1(r.data as T1Output, MEMBERS, 'jamie', TODAY);
    const want = { payer: g.payer.toLowerCase(), amount: toMinor(g.amount, g.currency), currency: g.currency, split: normSplit(Object.fromEntries(Object.entries(g.split).map(([k, v]) => [k.toLowerCase(), v]))) };
    const got = { payer: d.payer_id, amount: d.amount_minor, currency: d.currency, split: normSplit(Object.fromEntries(d.split.map((s) => [s.member_id, s.weight ?? 1]))) };
    const wrong = (Object.keys(want) as (keyof typeof want)[]).filter((k) => want[k] !== got[k]);
    const flagged = wrong.length > 0 && wrong.every((k) => d.unsure.includes(k === 'split' ? 'split' : k === 'payer' ? 'payer' : k));
    return { id: g.id, ok: wrong.length === 0, flagged, wrong, want, got, unsure: d.unsure };
  });
  rec.t1 = t1;
  let t1Repeat: number | null = null;
  if (plan.t1Repeat) {
    const again = await pool(sentences.slice(0, plan.t1), 3, async (g) => {
      const ctx = { members: MEMBERS.map((x) => ({ name: x.name, aliases: [] })), me: 'Jamie', place: g.trip, default_currency: PLACE_CUR[g.trip], today: TODAY };
      const r = await run('T1', m, T1_SYSTEM, t1User(ctx, g.text));
      neurons += r.neurons ?? 0;
      return r.data ? JSON.stringify(draftFromT1(r.data as T1Output, MEMBERS, 'jamie', TODAY)) : 'error';
    });
    const first = await Promise.resolve(t1.map((x) => JSON.stringify(x.got ?? null)));
    t1Repeat = again.filter((a, i) => {
      if (a === 'error') return false;
      const d = JSON.parse(a);
      const g = { payer: d.payer_id, amount: d.amount_minor, currency: d.currency, split: normSplit(Object.fromEntries(d.split.map((s: { member_id: string; weight?: number }) => [s.member_id, s.weight ?? 1]))) };
      return JSON.stringify(g) === first[i];
    }).length;
  }

  // T2
  let t2: unknown[] = [];
  if (plan.t2) {
    t2 = await pool(receipts, 3, async (rc) => {
      const ctx = { members: MEMBERS.map((x) => ({ name: x.name, aliases: [] })), me: 'Jamie', place: rc.place, default_currency: rc.cur, today: TODAY };
      const r = await run('T2', m, T2_SYSTEM, t2User(ctx, read(`eval/seeds/${rc.file}`)));
      neurons += r.neurons ?? 0;
      if (r.ms) lat.push(r.ms);
      if (!r.data) return { file: rc.file, ok: false, error: r.error };
      const d = draftFromT2(r.data as T2Output, MEMBERS, 'jamie', TODAY);
      const ok = d.amount_minor === toMinor(rc.total, rc.cur) && d.currency === rc.cur;
      return { file: rc.file, ok, date_ok: d.date === rc.date, merchant: d.description, total: d.amount_minor, currency: d.currency, mismatch_warning: d.items_mismatch };
    });
  }
  rec.t2 = t2;

  // T3
  let t3: { key: string; name: string | null; ok: boolean | null }[] = [];
  if (plan.t3) {
    const r = await run('T3', m, T3_SYSTEM, t3User(missKeys));
    neurons += r.neurons ?? 0;
    if (r.ms) lat.push(r.ms);
    const out = (r.data as T3Output | undefined)?.results ?? [];
    t3 = missKeys.map((k) => {
      const hit = out.find((x) => x.key.toUpperCase() === k.toUpperCase());
      const hint = NAME_HINT[k];
      return { key: k, name: hit?.name ?? null, ok: hint ? !!hit && hint.test(hit.name) : null };
    });
  }
  rec.t3 = t3;

  // T4
  const jobs = plan.t4Langs.flatMap((lang) => docs.slice(0, plan.t4Docs).map((d) => ({ d, lang })));
  const t4 = await pool(jobs, 3, async ({ d, lang }) => {
    const masked = maskText(d.text).text;
    const r = await run('T4', m, t4System(lang), t4User(masked, TODAY));
    neurons += r.neurons ?? 0;
    if (r.ms) lat.push(r.ms);
    if (!r.data) return { id: d.id, lang, ok: false, error: r.error };
    const raw = r.data as T4Output;
    const c = applyPaperRules(raw, masked, TODAY, orgs, dirContacts);
    const key = DOC_KEY[d.id];
    const scamOk = (c.judgment === 'likely_scam') === d.truth.likely_scam;
    const modelScamOk = (raw.scam_judgment === 'likely_scam') === d.truth.likely_scam;
    const amt = c.explanation.amount_due;
    const amountOk = key.amount.length === 0 ? amt === null : amt === null ? key.amount.includes(-1) : key.amount.some((a) => Math.abs(a - amt) < 0.005);
    const dateOk = key.dates.includes(c.act_by.date);
    const text = [c.explanation.what_it_is, ...c.explanation.next_steps].join(' ');
    const script = lang === 'en' ? 'none' : scriptOf(text);
    const scriptOk = lang === 'en' ? true : script === (lang === 'zh-Hant' ? 'hant' : 'hans');
    return { id: d.id, lang, scamOk, modelScamOk, amountOk, dateOk, kindOk: raw.kind === key.kind, removed: c.removed_contacts, scriptOk, script, answer: c.explanation, act_by: c.act_by, raw_act_by: raw.act_by };
  });
  rec.t4 = t4;

  const pct = (a: number, b: number) => (b ? `${a}/${b}` : 'n/a');
  const t1ok = t1.filter((x) => x.ok).length;
  const t1flag = t1.filter((x) => x.ok || x.flagged).length;
  const t2ok = (t2 as { ok: boolean }[]).filter((x) => x.ok).length;
  const t3scored = t3.filter((x) => x.ok !== null);
  const t4r = t4 as { scamOk?: boolean; modelScamOk?: boolean; amountOk?: boolean; dateOk?: boolean; kindOk?: boolean; removed?: string[]; scriptOk?: boolean; lang: string }[];
  const s = {
    model: m,
    t1_strict: pct(t1ok, t1.length),
    t1_with_flag: pct(t1flag, t1.length),
    t1_repeat: t1Repeat === null ? 'n/a' : pct(t1Repeat, t1.length),
    t2: plan.t2 ? pct(t2ok, receipts.length) : 'n/a',
    t3: plan.t3 ? pct(t3scored.filter((x) => x.ok).length, t3scored.length) : 'n/a',
    t4_scam_final: pct(t4r.filter((x) => x.scamOk).length, t4r.length),
    t4_scam_model: pct(t4r.filter((x) => x.modelScamOk).length, t4r.length),
    t4_amount: pct(t4r.filter((x) => x.amountOk).length, t4r.length),
    t4_date: pct(t4r.filter((x) => x.dateOk).length, t4r.length),
    t4_kind: pct(t4r.filter((x) => x.kindOk).length, t4r.length),
    t4_contacts_removed: t4r.filter((x) => (x.removed?.length ?? 0) > 0).length,
    t4_script: pct(t4r.filter((x) => x.lang !== 'en' && x.scriptOk).length, t4r.filter((x) => x.lang !== 'en').length),
    neurons: Math.round(neurons),
    p50_ms: lat.length ? lat.sort((a, b) => a - b)[Math.floor(lat.length / 2)] : 0,
    p95_ms: lat.length ? lat.sort((a, b) => a - b)[Math.floor(lat.length * 0.95)] : 0,
  };
  rec.summary = s;
  results[m] = rec;
  console.log(JSON.stringify(s));
  mkdirSync(new URL('eval/results/', root), { recursive: true });
  writeFileSync(new URL(`eval/results/bakeoff-stage-a-2026-12-14.json`, root), JSON.stringify(results, null, 1));
}
