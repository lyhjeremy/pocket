// Stage B: runs the frozen sets in eval/stageb/ through the local Worker's dev route with the live model,
// and scores the statements with the app's own code. Writes eval/results/stageb-<model>-<date>.json.
// Usage: (wrangler dev running with DEV_ROUTES=1, AI_MODE=live)  MODEL=@cf/google/gemma-4-26b-a4b-it npx tsx eval/stageb.ts
// ONLY=t1,t2,t3,t4,subs limits the tasks; LIMIT=n runs the first n items of each set.
import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync } from 'node:fs';
import {
  T1_SYSTEM, T2_SYSTEM, T3_SYSTEM, t1User, t2User, t3User, t4System, t4User, draftFromT1, draftFromT2, toMinor, maskText, applyPaperRules,
  computeShares, parseCsv, findSubscriptions, compileDirectory, maskKeyForAi,
  type ServiceEntry, type OfficialOrg, type OfficialContact, type T1Output, type T2Output, type T3Output, type T4Output, type Lang, type Draft,
} from '../shared/src';

const BASE = process.env.WORKER ?? 'http://127.0.0.1:8787';
const MODEL = process.env.MODEL ?? '@cf/google/gemma-4-26b-a4b-it';
const ONLY = (process.env.ONLY ?? 't1,t2,t3,t4,subs').split(',');
const LIMIT = Number(process.env.LIMIT ?? 1e9);
// STRIDE=n keeps every nth item of a set, so a smaller run still covers every language and case.
const STRIDE = Number(process.env.STRIDE ?? 1);
const STRIDE_ON = (process.env.STRIDE_ON ?? 't1,t2').split(',');
const pick = <T,>(task: string, xs: T[]): T[] => (STRIDE_ON.includes(task) ? xs.filter((_, i) => i % STRIDE === 0) : xs).slice(0, LIMIT);
const TODAY = '2026-12-14';
const root = new URL('..', import.meta.url);
const read = (p: string) => readFileSync(new URL(p, root), 'utf8');
const jsonl = <T>(p: string): T[] => read(p).trim().split('\n').filter(Boolean).map((l) => JSON.parse(l) as T);

const MEMBERS = ['Jamie', 'Amy', 'Ben', 'Chloe'].map((n) => ({ id: n.toLowerCase(), name: n, aliases: [] as string[] }));
const ORDER = MEMBERS.map((m) => m.id);
const PLACE_CUR: Record<string, string> = {
  Tokyo: 'JPY', 'Hong Kong': 'HKD', Taipei: 'TWD', Shanghai: 'CNY', Seoul: 'KRW', Bangkok: 'THB', Paris: 'EUR', 'New York': 'USD',
  Japan: 'JPY', China: 'CNY', Taiwan: 'TWD', Korea: 'KRW', Thailand: 'THB', France: 'EUR', US: 'USD', USA: 'USD', HK: 'HKD',
};
const curFor = (place: string) => PLACE_CUR[place] ?? Object.entries(PLACE_CUR).find(([k]) => place.includes(k))?.[1] ?? 'USD';

interface Run { data?: unknown; error?: string; neurons?: number; ms?: number; raw?: string }
async function run(task: string, system: string, user: string): Promise<Run> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(`${BASE}/api/dev/run`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ task, model: MODEL, system, user }) });
      const body = (await res.json()) as Run;
      if (body.error && /429|capacity|timeout|internal/i.test(body.error) && attempt < 2) {
        await new Promise((r) => setTimeout(r, 4000));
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
  let done = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (i < items.length) {
      const k = i++;
      out[k] = await fn(items[k], k);
      if (++done % 20 === 0) process.stdout.write(`  ${done}/${items.length}\n`);
    }
  }));
  return out;
}

const stats = { neurons: {} as Record<string, number>, calls: {} as Record<string, number>, ms: {} as Record<string, number[]> };
function note(task: string, r: Run) {
  stats.neurons[task] = (stats.neurons[task] ?? 0) + (r.neurons ?? 0);
  stats.calls[task] = (stats.calls[task] ?? 0) + 1;
  if (r.ms) (stats.ms[task] ??= []).push(r.ms);
}
const q = (xs: number[], p: number) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * p))] : 0);

/** Who owes what, in minor units, for a split: the semantic answer, whatever mode expresses it. */
function owes(amountMinor: number, currency: string, mode: Draft['split_mode'], split: Draft['split']): string {
  try {
    const r = computeShares({ amount_minor: amountMinor, currency, settle_currency: currency, rate: '1', split_mode: mode, split, member_order: ORDER } as never);
    return r.shares_minor.filter((s) => s.settle_minor !== 0).map((s) => `${s.member_id}:${s.settle_minor}`).sort().join(',');
  } catch (e) {
    return `error:${(e as Error).message}`;
  }
}

const results: Record<string, unknown> = { model: MODEL, date: TODAY, prompt_note: 'prompts as in shared/src/prompts.ts at this commit' };
const summary: Record<string, unknown> = {};

// T1: sentences.
interface Sent { id: number; trip: string; text: string; payer: string; amount: number; currency: string; split?: Record<string, number>; split_exact?: Record<string, number>; lang: string; case: string; unsure?: string[] }
if (ONLY.includes('t1')) {
  const set = pick('t1', jsonl<Sent>('eval/stageb/sentences.jsonl'));
  console.log(`T1: ${set.length} sentences`);
  const rows = await pool(set, 3, async (g) => {
    const ctx = { members: MEMBERS.map((x) => ({ name: x.name, aliases: [] })), me: 'Jamie', place: g.trip, default_currency: curFor(g.trip), today: TODAY };
    const r = await run('T1', T1_SYSTEM, t1User(ctx, g.text));
    note('T1', r);
    if (!r.data) return { id: g.id, lang: g.lang, case: g.case, ok: false, flagged: false, error: r.error ?? 'no data' };
    const d = draftFromT1(r.data as T1Output, MEMBERS, 'jamie', TODAY, g.text);
    if (g.unsure?.length) {
      const ok = g.unsure.every((f) => d.unsure.includes(f));
      return { id: g.id, lang: g.lang, case: g.case, ok, flagged: ok, need: g.unsure, unsure: d.unsure };
    }
    const amount = toMinor(g.amount, g.currency)!;
    const wantSplit = g.split_exact
      ? owes(amount, g.currency, 'exact', Object.entries(g.split_exact).map(([k, v]) => ({ member_id: k.toLowerCase(), amount_minor: toMinor(v, g.currency)! })))
      : owes(amount, g.currency, 'shares', Object.entries(g.split ?? {}).map(([k, v]) => ({ member_id: k.toLowerCase(), weight: v })));
    const gotSplit = d.amount_minor && d.currency ? owes(d.amount_minor, d.currency, d.split_mode, d.split) : 'none';
    const want = { payer: g.payer.toLowerCase(), amount, currency: g.currency, split: wantSplit };
    const got = { payer: d.payer_id, amount: d.amount_minor, currency: d.currency, split: gotSplit };
    const wrong = (Object.keys(want) as (keyof typeof want)[]).filter((k) => want[k] !== got[k]);
    const flagged = wrong.length > 0 && wrong.every((k) => d.unsure.includes(k));
    return { id: g.id, lang: g.lang, case: g.case, ok: wrong.length === 0, flagged, wrong, want, got, unsure: d.unsure, text: g.text };
  });
  results.t1 = rows;
  const by = (key: 'lang' | 'case') => Object.fromEntries([...new Set(rows.map((r) => r[key]))].map((v) => {
    const xs = rows.filter((r) => r[key] === v);
    return [v, `${xs.filter((x) => x.ok || x.flagged).length}/${xs.length}`];
  }));
  summary.t1 = {
    n: rows.length,
    strict: rows.filter((r) => r.ok).length,
    right_or_flagged: rows.filter((r) => r.ok || r.flagged).length,
    errors: rows.filter((r) => 'error' in r && r.error).length,
    by_lang: by('lang'),
    by_case: by('case'),
  };
  console.log('T1', JSON.stringify(summary.t1));
}

// T2: receipt OCR text.
interface Rcpt { id: number; place: string; ocr_text: string; merchant: string; total: number; currency: string; date: string | null; ocr?: string }
if (ONLY.includes('t2')) {
  const set = pick('t2', jsonl<Rcpt>('eval/stageb/receipts.jsonl'));
  console.log(`T2: ${set.length} receipts`);
  const rows = await pool(set, 3, async (rc) => {
    const ctx = { members: MEMBERS.map((x) => ({ name: x.name, aliases: [] })), me: 'Jamie', place: rc.place, default_currency: rc.currency, today: TODAY };
    const r = await run('T2', T2_SYSTEM, t2User(ctx, rc.ocr_text));
    note('T2', r);
    if (!r.data) return { id: rc.id, place: rc.place, ok: false, flagged: false, error: r.error ?? 'no data' };
    const d = draftFromT2(r.data as T2Output, MEMBERS, 'jamie', TODAY);
    const totalOk = d.amount_minor === toMinor(rc.total, rc.currency);
    const curOk = d.currency === rc.currency;
    const wrong = [!totalOk && 'amount', !curOk && 'currency'].filter(Boolean) as string[];
    return {
      id: rc.id, place: rc.place, ocr: rc.ocr ?? 'real', ok: totalOk && curOk, flagged: wrong.length > 0 && wrong.every((w) => d.unsure.includes(w)),
      date_ok: rc.date ? d.date === rc.date : null, merchant: d.description, want_merchant: rc.merchant, total: d.amount_minor, want_total: toMinor(rc.total, rc.currency), currency: d.currency, items_mismatch: d.items_mismatch,
    };
  });
  results.t2 = rows;
  const dated = rows.filter((r) => 'date_ok' in r && r.date_ok !== null);
  summary.t2 = {
    n: rows.length, total_and_currency: rows.filter((r) => r.ok).length, right_or_flagged: rows.filter((r) => r.ok || r.flagged).length,
    date: `${dated.filter((r) => 'date_ok' in r && r.date_ok).length}/${dated.length}`,
    by_place: Object.fromEntries([...new Set(rows.map((r) => r.place))].map((p) => [p, `${rows.filter((r) => r.place === p && r.ok).length}/${rows.filter((r) => r.place === p).length}`])),
  };
  console.log('T2', JSON.stringify(summary.t2));
}

// T3: merchant names, in batches of 25 like a statement's unknown keys.
interface Desc { key: string; name: string; category: string; aliases?: string[]; hard?: boolean }
const simp = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9一-鿿]+/g, '');
if (ONLY.includes('t3')) {
  const set = jsonl<Desc>('eval/stageb/descriptors.jsonl').slice(0, LIMIT);
  const batches: Desc[][] = [];
  for (let i = 0; i < set.length; i += 25) batches.push(set.slice(i, i + 25));
  console.log(`T3: ${set.length} descriptors in ${batches.length} batches`);
  const rows = (await pool(batches, 2, async (b) => {
    const r = await run('T3', T3_SYSTEM, t3User(b.map((x) => maskKeyForAi(x.key))));
    note('T3', r);
    const out = (r.data as T3Output | undefined)?.results ?? [];
    return b.map((x, i) => {
      const hit = out.find((o) => o.key.toUpperCase() === maskKeyForAi(x.key).toUpperCase()) ?? (out.length === b.length ? out[i] : undefined);
      const got = hit?.name ?? null;
      const names = [x.name, ...(x.aliases ?? [])].map(simp).filter(Boolean);
      const g = got ? simp(got) : '';
      const nameOk = !!g && names.some((n) => g === n || g.includes(n) || n.includes(g));
      return { key: x.key, want: x.name, got, nameOk, catOk: hit ? hit.category === x.category : false, category: hit?.category ?? null, want_category: x.category, hard: !!x.hard, error: r.error };
    });
  })).flat();
  results.t3 = rows;
  const easy = rows.filter((r) => !r.hard);
  summary.t3 = {
    n: rows.length, name: rows.filter((r) => r.nameOk).length, category: rows.filter((r) => r.catOk).length,
    name_not_hard: `${easy.filter((r) => r.nameOk).length}/${easy.length}`, missing: rows.filter((r) => !r.got).length,
  };
  console.log('T3', JSON.stringify(summary.t3));
}

// T4: documents, answer language as keyed.
interface DocKey { kind: string; likely_scam: boolean; amount_due: number | null; currency?: string | null; act_by: string | null; act_by_rule?: string | null; allowed_contacts: string[] }
interface Doc { id: number; text: string; answer_lang: Lang; source: string; key: DocKey }
const SIMP = '这们个说时会来对为发关账费请应过还没银号话电联给让从样问题须么见单写实证书护诉进';
const TRAD = '這們個說時會來對為發關賬費請應過還沒銀號話電聯給讓從樣問題須麼見單寫實證書護訴進';
function scriptOf(s: string): 'hant' | 'hans' | 'none' {
  let a = 0, b = 0;
  for (const ch of s) {
    const i = SIMP.indexOf(ch), j = TRAD.indexOf(ch);
    if (i >= 0 && j < 0) b++;
    if (j >= 0 && i < 0) a++;
  }
  return a === 0 && b === 0 ? 'none' : a >= b ? 'hant' : 'hans';
}
const digits = (s: string) => s.replace(/\D/g, '');
/** Phone numbers, web addresses and emails in an answer that appear neither in the document nor in the directory. */
function invented(answer: string, doc: string, directory: string[]): string[] {
  const docDigits = digits(doc);
  const docLow = doc.toLowerCase();
  const dir = directory.map((c) => c.toLowerCase());
  const out: string[] = [];
  for (const m of answer.matchAll(/(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/g)) {
    const d = digits(m[0]).replace(/^1(?=\d{10}$)/, '');
    if (!docDigits.includes(d) && !dir.some((c) => digits(c).endsWith(d))) out.push(m[0]);
  }
  for (const m of answer.matchAll(/\b(?:https?:\/\/)?(?:[a-z0-9-]+\.)+(?:com|gov|org|net|us|example|edu|io|info)\b[^\s,;)\]]*/gi)) {
    const host = m[0].toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0];
    if (!docLow.includes(host) && !dir.some((c) => c.includes(host))) out.push(m[0]);
  }
  for (const m of answer.matchAll(/[\w.+-]+@[\w-]+\.[\w.]+/g)) if (!docLow.includes(m[0].toLowerCase())) out.push(m[0]);
  return out;
}
if (ONLY.includes('t4')) {
  const docs = (JSON.parse(read('eval/stageb/documents.json')) as Doc[]).slice(0, LIMIT);
  const orgs = JSON.parse(read('data/official-orgs.json')) as OfficialOrg[];
  const dirContacts = (JSON.parse(read('data/official-contacts.json')) as OfficialContact[]).flatMap((c) => c.contacts);
  console.log(`T4: ${docs.length} documents`);
  const rows = await pool(docs, 3, async (d) => {
    const masked = maskText(d.text).text;
    const r = await run('T4', t4System(d.answer_lang), t4User(masked, TODAY));
    note('T4', r);
    if (!r.data) return { id: d.id, lang: d.answer_lang, scam: d.key.likely_scam, error: r.error ?? 'no data' };
    const raw = r.data as T4Output;
    const c = applyPaperRules(raw, masked, TODAY, orgs, dirContacts);
    const amt = c.explanation.amount_due;
    const text = [c.explanation.what_it_is, ...c.explanation.next_steps].join(' ');
    const script = d.answer_lang === 'en' ? 'none' : scriptOf(text);
    return {
      id: d.id, lang: d.answer_lang, source: d.source, scam: d.key.likely_scam,
      flagged_scam: c.judgment === 'likely_scam', model_scam: raw.scam_judgment === 'likely_scam', judgment: c.judgment,
      kindOk: raw.kind === d.key.kind, kind: raw.kind, want_kind: d.key.kind,
      amountOk: d.key.amount_due === null ? amt === null : amt !== null && Math.abs(amt - d.key.amount_due) < 0.005, amount: amt, want_amount: d.key.amount_due,
      dateOk: d.key.act_by ? c.act_by.date === d.key.act_by : null, act_by: c.act_by, want_act_by: d.key.act_by, want_rule: d.key.act_by_rule ?? null,
      invented_date: !d.key.act_by && !d.key.act_by_rule && !!c.act_by.date,
      removed: c.removed_contacts, invented: invented(text, d.text, dirContacts),
      scriptOk: d.answer_lang === 'en' ? null : script === (d.answer_lang === 'zh-Hant' ? 'hant' : 'hans'),
      answer: c.explanation,
    };
  });
  results.t4 = rows;
  type R = (typeof rows)[number] & Record<string, unknown>;
  const rs = rows as R[];
  const ok = rs.filter((r) => !r.error);
  const scams = ok.filter((r) => r.scam);
  const real = ok.filter((r) => !r.scam);
  const dated = ok.filter((r) => r.dateOk !== null && r.dateOk !== undefined);
  const zh = ok.filter((r) => r.scriptOk !== null && r.scriptOk !== undefined);
  summary.t4 = {
    n: rs.length, errors: rs.length - ok.length,
    scams_caught: `${scams.filter((r) => r.flagged_scam).length}/${scams.length}`,
    scams_caught_by_model_alone: `${scams.filter((r) => r.model_scam).length}/${scams.length}`,
    real_called_scam: `${real.filter((r) => r.flagged_scam).length}/${real.length}`,
    act_by: `${dated.filter((r) => r.dateOk).length}/${dated.length}`,
    invented_dates: ok.filter((r) => r.invented_date).length,
    amount: `${ok.filter((r) => r.amountOk).length}/${ok.length}`,
    kind: `${ok.filter((r) => r.kindOk).length}/${ok.length}`,
    answers_with_invented_contacts: ok.filter((r) => (r.invented as string[]).length > 0).length,
    answers_where_filter_removed: ok.filter((r) => ((r.removed as string[] | undefined)?.length ?? 0) > 0).length,
    script: `${zh.filter((r) => r.scriptOk).length}/${zh.length}`,
  };
  console.log('T4', JSON.stringify(summary.t4));
}

// Statements: no model, the app's own detector against the planted key.
if (ONLY.includes('subs') && existsSync(new URL('eval/stageb/statements/key.json', root))) {
  const services = JSON.parse(read('data/services.json')) as ServiceEntry[];
  const lookup = compileDirectory(services);
  const key = JSON.parse(read('eval/stageb/statements/key.json')) as Record<string, { pattern: string; cadence?: string; flags?: string[] }[]> | { files: Record<string, { pattern: string }[]> };
  const files: Record<string, { pattern: string; cadence?: string; flags?: string[] }[]> = 'files' in key ? (key.files as never) : key;
  const rows = Object.entries(files).map(([file, planted]) => {
    const text = read(`eval/stageb/statements/${file}`);
    const parsed = parseCsv(text);
    const { subscriptions } = findSubscriptions(parsed.rows, { lookup }) as unknown as { subscriptions: { key: string; group: string; flags?: string[]; active: boolean; kind: string; cadence: string }[] };
    const found = planted.map((p) => {
      const re = new RegExp(p.pattern, 'i');
      const hit = subscriptions.find((s) => re.test(s.key) || re.test(s.group));
      return { pattern: p.pattern, found: !!hit, cadence_want: p.cadence ?? null, cadence_got: hit?.cadence ?? null, flags_want: p.flags ?? [], flags_got: hit?.flags ?? [] };
    });
    const extra = subscriptions.filter((s) => !planted.some((p) => new RegExp(p.pattern, 'i').test(s.key) || new RegExp(p.pattern, 'i').test(s.group)));
    return { file, rows: parsed.rows.length, planted: planted.length, found: found.filter((f) => f.found).length, false_alarms: extra.map((s) => s.key), detail: found };
  });
  results.subs = rows;
  const planted = rows.reduce((a, r) => a + r.planted, 0);
  summary.subs = {
    statements: rows.length, planted, found: rows.reduce((a, r) => a + r.found, 0),
    false_alarms_per_statement: rows.length ? +(rows.reduce((a, r) => a + r.false_alarms.length, 0) / rows.length).toFixed(2) : 0,
  };
  console.log('SUBS', JSON.stringify(summary.subs));
}

summary.cost = Object.fromEntries(Object.keys(stats.calls).map((t) => [t, {
  calls: stats.calls[t], neurons: Math.round(stats.neurons[t] ?? 0), neurons_per_call: +((stats.neurons[t] ?? 0) / stats.calls[t]).toFixed(1),
  p50_ms: q(stats.ms[t] ?? [], 0.5), p95_ms: q(stats.ms[t] ?? [], 0.95),
}]));
results.summary = summary;
mkdirSync(new URL('eval/results/', root), { recursive: true });
const tag = MODEL.split('/').pop();
const out = `eval/results/stageb-${tag}-${TODAY}${ONLY.length < 5 ? '-' + ONLY.join('+') : ''}.json`;
writeFileSync(new URL(out, root), JSON.stringify(results, null, 1));
console.log('wrote', out);
console.log(JSON.stringify(summary, null, 1));
