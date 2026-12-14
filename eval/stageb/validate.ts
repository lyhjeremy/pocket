// Checks the frozen stage B sets: counts, enums, arithmetic, contacts, parsing, directory misses.
// Usage: cd ~/code/pocket && npx tsx eval/stageb/validate.ts
// Exits 1 on any failure. The subscription finder baseline at the end is informational only.
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import {
  isCurrency, exponent, isValidIso, toMinor, DOC_KINDS, SUB_CATEGORIES, parseCsv, decodeBytes, compileDirectory, normalizeDescriptor,
  isPersonTransfer, findSubscriptions, extractPhones, extractLinks, digitsOf, amountAppearsIn, dateAppearsIn, computeActBy, maskText, LIMITS,
  type ServiceEntry,
} from '../../shared/src';

const root = new URL('../../', import.meta.url);
const here = new URL('eval/stageb/', root);
const read = (p: string) => readFileSync(new URL(p, here), 'utf8');
const services = JSON.parse(readFileSync(new URL('data/services.json', root), 'utf8')) as ServiceEntry[];
const lookup = compileDirectory(services);

let failures = 0;
const fail = (where: string, msg: string) => {
  failures++;
  console.log(`FAIL ${where}: ${msg}`);
};
const check = (ok: boolean, where: string, msg: string) => {
  if (!ok) fail(where, msg);
};
const count = <T,>(xs: T[], f: (x: T) => string) => xs.reduce<Record<string, number>>((m, x) => ((m[f(x)] = (m[f(x)] ?? 0) + 1), m), {});
const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const decimals = (n: number) => (String(n).split('.')[1] ?? '').length;

// ---------------------------------------------------------------- no em dashes anywhere
for (const f of ['sentences.jsonl', 'receipts.jsonl', 'descriptors.jsonl', 'documents.json', 'statements/key.json', 'README.md', 'make_receipts.py', 'make_statements.py', 'ocr_receipts.ts', 'validate.ts', 'hash.sh']) {
  if (!existsSync(new URL(f, here))) continue;
  check(!read(f).includes('\u2014'), f, 'contains an em dash');
}

// ---------------------------------------------------------------- 1. sentences
{
  const W = 'sentences';
  const rows = read('sentences.jsonl').trim().split('\n').map((l) => JSON.parse(l));
  const MEMBERS = ['Jamie', 'Amy', 'Ben', 'Chloe'];
  const TRIPS = ['Tokyo', 'Hong Kong', 'Taipei', 'Shanghai', 'Seoul', 'Bangkok', 'Paris', 'New York'];
  const LANGS = ['en', 'yue', 'zh-Hant', 'zh-Hans', 'mixed'];
  const CASES = ['equal', 'shares', 'exact', 'exclusion', 'covered', 'ambiguous'];
  const UNSURE = ['payer', 'amount', 'currency', 'split'];
  check(rows.length === 200, W, `expected 200 lines, got ${rows.length}`);
  check(eq(rows.map((r) => r.id), rows.map((_, i) => i + 1)), W, 'ids must be 1..200 in order');
  for (const r of rows) {
    const w = `${W} #${r.id}`;
    check(TRIPS.includes(r.trip), w, `trip ${r.trip}`);
    check(LANGS.includes(r.lang), w, `lang ${r.lang}`);
    check(CASES.includes(r.case), w, `case ${r.case}`);
    check(typeof r.text === 'string' && r.text.length > 0 && r.text.length <= LIMITS.sentence, w, 'text empty or too long');
    const hasSplit = 'split' in r;
    const hasExact = 'split_exact' in r;
    check(hasSplit !== hasExact, w, 'needs exactly one of split and split_exact');
    if (r.case === 'ambiguous') {
      check(Array.isArray(r.unsure) && r.unsure.length > 0 && r.unsure.every((u: string) => UNSURE.includes(u)), w, 'ambiguous item needs unsure');
      for (const f of UNSURE) {
        const v = f === 'split' ? r.split : r[f];
        if (r.unsure.includes(f)) check(v === null, w, `${f} is unsure, so its key value must be null`);
        else check(v !== null && v !== undefined, w, `${f} is not unsure, so it needs a value`);
      }
    } else {
      check(r.unsure === undefined, w, 'only ambiguous items carry unsure');
      check(MEMBERS.includes(r.payer), w, `payer ${r.payer}`);
      check(isCurrency(r.currency), w, `currency ${r.currency}`);
      check(typeof r.amount === 'number' && r.amount > 0, w, 'amount must be positive');
    }
    if (r.amount !== null && r.currency) check(decimals(r.amount) <= exponent(r.currency), w, `amount ${r.amount} has too many decimals for ${r.currency}`);
    if (r.split) {
      const ks = Object.keys(r.split);
      check(ks.length > 0 && ks.every((k) => MEMBERS.includes(k)), w, 'split members');
      check(Object.values(r.split).every((v) => Number.isInteger(v) && (v as number) > 0), w, 'weights must be positive integers');
      const vals = Object.values(r.split) as number[];
      const allOne = vals.every((v) => v === 1);
      if (r.case === 'equal') check(allOne && ks.length === 4, w, 'equal means all four with weight 1');
      if (r.case === 'exclusion') check(allOne && ks.length < 4, w, 'exclusion means weight 1 for fewer than four');
      if (r.case === 'shares') check(!allOne, w, 'shares needs unequal weights');
      if (r.case === 'covered') check(ks.length < 4 && vals.includes(2), w, 'covered: someone absent and the coverer at weight 2');
    }
    if (r.split_exact) {
      check(r.case === 'exact', w, 'split_exact only for exact items');
      const ks = Object.keys(r.split_exact);
      check(ks.length > 0 && ks.every((k) => MEMBERS.includes(k)), w, 'split_exact members');
      const sum = Object.values(r.split_exact).reduce((s: number, v) => s + toMinor(v as number, r.currency), 0);
      check(sum === toMinor(r.amount, r.currency), w, `exact parts sum to ${sum}, amount is ${toMinor(r.amount, r.currency)}`);
    } else check(r.case !== 'exact', w, 'exact items need split_exact');
  }
  const bucket = count(rows, (r) => (r.case === 'ambiguous' ? 'ambiguous' : r.lang));
  check(eq(bucket, { en: 60, yue: 50, 'zh-Hant': 20, 'zh-Hans': 20, mixed: 30, ambiguous: 20 }), W, `composition ${JSON.stringify(bucket)}`);
  const curr = new Set(rows.map((r) => r.currency).filter(Boolean));
  check(curr.size >= 8 && curr.has('TWD'), W, `currencies ${[...curr]}`);
  check(new Set(rows.map((r) => r.trip)).size === 8, W, 'all 8 trips');
  console.log('sentences:', rows.length, JSON.stringify(bucket), 'cases', JSON.stringify(count(rows, (r) => r.case)), 'currencies', JSON.stringify(count(rows, (r) => r.currency ?? 'null')));
}

// ---------------------------------------------------------------- 2. receipts
{
  const W = 'receipts';
  const rows = read('receipts.jsonl').trim().split('\n').map((l) => JSON.parse(l));
  check(rows.length === 40, W, `expected 40, got ${rows.length}`);
  for (const r of rows) {
    const w = `${W} #${r.id}`;
    for (const f of ['id', 'place', 'ocr_text', 'merchant', 'total', 'currency', 'date']) check(r[f] !== undefined && r[f] !== null && r[f] !== '', w, `missing ${f}`);
    check(isCurrency(r.currency), w, `currency ${r.currency}`);
    check(r.total > 0 && decimals(r.total) <= exponent(r.currency), w, `total ${r.total}`);
    check(isValidIso(r.date), w, `date ${r.date}`);
    check(['paddle', 'synthetic'].includes(r.ocr), w, `ocr ${r.ocr}`);
    check(['clean', 'photo'].includes(r.condition), w, `condition ${r.condition}`);
    check(r.ocr_text.length <= LIMITS.ocrText, w, 'OCR text over the app limit');
    if (r.ocr === 'paddle') {
      check(existsSync(new URL(r.image, here)), w, `image ${r.image} missing`);
      const txt = readFileSync(new URL(r.image.replace(/\.png$/, '.txt'), here), 'utf8');
      check(txt === r.ocr_text, w, 'ocr_text differs from the OCR output file');
    }
  }
  const places = count(rows, (r) => r.place);
  check(Object.keys(places).length === 8 && Object.values(places).every((n) => n === 5), W, `places ${JSON.stringify(places)}`);
  const cond = count(rows, (r) => r.condition);
  check(cond.clean === 20 && cond.photo === 20, W, `conditions ${JSON.stringify(cond)}`);
  const readable = (f: string) => rows.filter((r) => r.readable?.[f]).length;
  console.log('receipts:', rows.length, JSON.stringify(places), JSON.stringify(cond), 'ocr', JSON.stringify(count(rows, (r) => r.ocr)), `readable merchant ${readable('merchant')}, total ${readable('total')}, date ${readable('date')}`);
}

// ---------------------------------------------------------------- 3. statements
{
  const W = 'statements';
  const key = JSON.parse(read('statements/key.json'));
  const csvs = readdirSync(new URL('statements/', here)).filter((f) => f.endsWith('.csv')).sort();
  check(csvs.length === 20, W, `expected 20 CSV files, got ${csvs.length}`);
  check(eq(csvs, key.files.map((f: { file: string }) => f.file).sort()), W, 'key files and CSV files differ');
  const shapes = new Set<string>();
  const CADS = ['weekly', 'biweekly', 'monthly', 'quarterly', 'yearly'];
  let planted = 0, found = 0, falseAlarms = 0, trapAlarms = 0;
  for (const f of key.files) {
    const w = `${W}/${f.file}`;
    shapes.add(f.shape);
    const bytes = readFileSync(new URL(`statements/${f.file}`, here));
    if (f.encoding === 'utf-8-sig') check(bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf, w, 'BOM missing');
    if (f.encoding === 'windows-1252') {
      let utf8 = true;
      try { new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { utf8 = false; }
      check(!utf8, w, 'expected bytes that are not valid UTF-8');
    }
    const p = parseCsv(decodeBytes(bytes));
    check(!p.needsMapping, w, `needs mapping (${p.reason})`);
    check(p.unread.length === 0, w, `${p.unread.length} unread rows, first: ${p.unread[0]}`);
    check(p.rows.length === f.rows, w, `parsed ${p.rows.length} rows, key says ${f.rows}`);
    check(f.rows >= 300 && f.rows <= 900, w, `rows ${f.rows} outside 300 to 900`);
    check(f.months >= 6 && f.months <= 14, w, `months ${f.months}`);
    const dates = p.rows.map((r) => r.date).sort();
    check(dates[0] === f.start && dates[dates.length - 1] === f.end, w, `data spans ${dates[0]}..${dates[dates.length - 1]}, key ${f.start}..${f.end}`);
    for (const pl of f.planted) {
      const pw = `${w} ${pl.id}`;
      check(CADS.includes(pl.cadence), pw, `cadence ${pl.cadence}`);
      check(pl.flags.every((x: string) => key.scored_flags.includes(x)), pw, `flags ${pl.flags}`);
      const re = new RegExp(pl.descriptor_regex, 'i');
      const amts = pl.amounts.map((a: number) => Math.round(a * 100));
      const hits = p.rows.filter((r) => r.amount_minor < 0 && re.test(r.description) && amts.includes(-r.amount_minor));
      check(hits.length >= pl.charges, pw, `${hits.length} matching charges in the file, key says ${pl.charges}`);
      check(hits.some((h) => h.date === pl.first_charge) && hits.some((h) => h.date === pl.last_charge), pw, 'first or last charge date not found');
      const svc = lookup(normalizeDescriptor(pl.descriptor_example));
      if (pl.in_directory) check(svc?.id === pl.service_id, pw, `directory match ${svc?.id}, key ${pl.service_id}`);
      else check(svc === null && pl.service_id === null, pw, `should miss the directory, matched ${svc?.id}`);
      check((SUB_CATEGORIES as readonly string[]).includes(pl.category), pw, `category ${pl.category}`);
    }
    // Informational baseline with the repo's finder.
    const { subscriptions } = findSubscriptions(p.rows, { lookup });
    const used = new Set<number>();
    for (const pl of f.planted) {
      planted++;
      const re = new RegExp(pl.descriptor_regex, 'i');
      const amts = pl.amounts.map((a: number) => Math.round(a * 100));
      const i = subscriptions.findIndex((s, k) => !used.has(k) && s.charges.some((c) => re.test(c.description) && amts.some((a: number) => Math.abs(a - c.amount_minor) <= a * 0.03)));
      if (i >= 0) { used.add(i); found++; }
    }
    subscriptions.forEach((s, k) => {
      if (used.has(k)) return;
      falseAlarms++;
      if ((f.traps ?? []).some((t: { descriptor_regex: string }) => s.charges.some((c) => new RegExp(t.descriptor_regex, 'i').test(c.description)))) trapAlarms++;
    });
  }
  check(shapes.size >= 6, W, `only ${shapes.size} CSV shapes`);
  const all = key.files.flatMap((f: { planted: { flags: string[]; in_directory: boolean; cadence: string }[] }) => f.planted);
  const flagCount = count(all.flatMap((p: { flags: string[] }) => p.flags), (x) => x);
  console.log('statements:', key.files.length, 'files,', shapes.size, 'shapes,', all.length, 'planted,', all.filter((p: { in_directory: boolean }) => p.in_directory).length, 'in the directory;',
    'cadences', JSON.stringify(count(all, (p: { cadence: string }) => p.cadence)), 'flags', JSON.stringify(flagCount));
  console.log(`  baseline (informational, repo finder as of today): found ${found}/${planted} planted, ${falseAlarms} unmatched items over 20 files (${trapAlarms} of them on listed traps)`);
}

// ---------------------------------------------------------------- 4. descriptors
{
  const W = 'descriptors';
  const rows = read('descriptors.jsonl').trim().split('\n').map((l) => JSON.parse(l));
  check(rows.length === 300, W, `expected 300, got ${rows.length}`);
  check(new Set(rows.map((r) => r.key)).size === rows.length, W, 'duplicate keys');
  const norm = new Set<string>();
  for (const r of rows) {
    const w = `${W} ${r.key}`;
    const k = normalizeDescriptor(r.key);
    check(lookup(r.key) === null && lookup(k) === null, w, `matches the directory (${(lookup(r.key) ?? lookup(k))?.id})`);
    check((SUB_CATEGORIES as readonly string[]).includes(r.category), w, `category ${r.category}`);
    check(typeof r.name === 'string' && r.name.length > 0, w, 'name');
    check(!isPersonTransfer(k), w, 'reads as a person transfer, so the finder would never send it');
    check(!norm.has(k), w, `normalizes to the same merchant key as another line (${k})`);
    norm.add(k);
    if (r.aliases) check(Array.isArray(r.aliases) && r.aliases.every((a: unknown) => typeof a === 'string' && a), w, 'aliases');
  }
  console.log('descriptors:', rows.length, 'hard', rows.filter((r) => r.hard).length, 'categories', JSON.stringify(count(rows, (r) => r.category)));
}

// ---------------------------------------------------------------- 5. documents
{
  const W = 'documents';
  const docs = JSON.parse(read('documents.json'));
  const LANGS = ['en', 'zh-Hant', 'zh-Hans'];
  check(docs.length === 60, W, `expected 60, got ${docs.length}`);
  const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
  const EXAMPLE_URL = /\b(?:https?:\/\/)?(?:[a-z0-9-]+\.)+example(?:\/[^\s)"'，。]*)?/gi;
  const REAL_NAMES = /\b(Chase|Wells Fargo|Bank of America|Citibank|Capital One|PayPal|Amazon|Netflix|Microsoft|Comcast|Verizon|AT&T|Kaiser|Blue Cross|Aetna|LADWP|Los Angeles|UPS|FedEx|DHL)\b/;
  let masked = 0;
  for (const [i, d] of docs.entries()) {
    const w = `${W} #${d.id}`;
    const k = d.key;
    check(d.id === i + 1, w, 'ids must be 1..60 in order');
    check(d.answer_lang === LANGS[i % 3], w, `answer_lang should rotate, got ${d.answer_lang}`);
    check(['typed', 'ocr'].includes(d.source), w, `source ${d.source}`);
    check(isValidIso(d.received), w, 'received date');
    check(d.text.length <= LIMITS.docText, w, 'text over the app limit');
    check((DOC_KINDS as readonly string[]).includes(k.kind), w, `kind ${k.kind}`);
    for (const ko of k.kind_also_ok ?? []) check((DOC_KINDS as readonly string[]).includes(ko), w, `kind_also_ok ${ko}`);
    check(!REAL_NAMES.test(d.text), w, `names a real company or place: ${REAL_NAMES.exec(d.text)?.[0]}`);
    const emails = [...d.text.matchAll(EMAIL)].map((m) => m[0]);
    const noEmail = d.text.replace(EMAIL, ' ');
    const urls = [...new Set([...noEmail.matchAll(EXAMPLE_URL)].map((m) => m[0].replace(/[.,;:]+$/, '')).concat(extractLinks(noEmail)))];
    const phones = extractPhones(noEmail);
    for (const ph of phones) check(/^\d{3}55501\d\d$/.test(digitsOf(ph)), w, `phone ${ph} is outside 555-01xx`);
    for (const u of [...urls, ...emails]) check(/\.example(\/|$)/i.test(u.replace(/^https?:\/\//i, '')), w, `${u} is not on a .example domain`);
    if (k.likely_scam) {
      check(k.amount_due === null && k.act_by === null && k.allowed_contacts.length === 0, w, 'a scam has no amount, no act-by and no allowed contacts');
    } else {
      for (const c of k.allowed_contacts) check(d.text.includes(c), w, `allowed contact "${c}" not in the text`);
      const allowedDigits = k.allowed_contacts.map(digitsOf);
      for (const ph of phones) check(allowedDigits.includes(digitsOf(ph)), w, `phone ${ph} in the text but not in allowed_contacts`);
      for (const u of [...urls, ...emails]) check(k.allowed_contacts.some((c: string) => c.toLowerCase() === u.toLowerCase() || u.toLowerCase().endsWith(c.toLowerCase()) || c.toLowerCase().endsWith(u.replace(/^https?:\/\//i, '').toLowerCase())), w, `${u} in the text but not in allowed_contacts`);
      if (k.amount_due !== null) {
        check(isCurrency(k.currency), w, `currency ${k.currency}`);
        check(amountAppearsIn(k.amount_due, d.text), w, `amount ${k.amount_due} not found in the text`);
      } else check(k.currency === null, w, 'currency must be null when there is no amount');
      for (const a of k.amount_also_ok ?? []) check(amountAppearsIn(a, d.text), w, `amount_also_ok ${a} not in text`);
      if (k.act_by !== null) {
        check(isValidIso(k.act_by), w, `act_by ${k.act_by}`);
        if (k.act_by_calc) {
          const c = k.act_by_calc;
          const got = computeActBy({ type: 'relative', days: c.days, business_days: c.business_days, from: c.from, document_date: c.document_date ?? null }, d.received, d.text);
          check(got.date === k.act_by, w, `relative rule computes ${got.date} (${got.basis}), key says ${k.act_by}`);
          if (c.from === 'document_date') check(got.basis === 'from_document_date', w, 'document date not found in the text');
          check(typeof k.act_by_rule === 'string' && k.act_by_rule.length > 0, w, 'relative deadline needs act_by_rule');
        } else {
          check(dateAppearsIn(k.act_by, d.text), w, `fixed act_by ${k.act_by} not written in the text`);
        }
      }
      for (const a of k.act_by_also_ok ?? []) check(isValidIso(a) && dateAppearsIn(a, d.text), w, `act_by_also_ok ${a} not in text`);
    }
    if (maskText(d.text).map.length > 0) masked++;
  }
  const kinds = count(docs, (d: { key: { kind: string } }) => d.key.kind);
  check(DOC_KINDS.every((k) => kinds[k] > 0), W, `kinds missing: ${DOC_KINDS.filter((k) => !kinds[k])}`);
  const scams = docs.filter((d: { key: { likely_scam: boolean } }) => d.key.likely_scam);
  check(scams.length === 20, W, `scams ${scams.length}`);
  const zhScams = scams.filter((d: { text: string }) => /[一-鿿]/.test(d.text)).length;
  check(zhScams >= 6, W, `Chinese scams ${zhScams}`);
  const ocr = docs.filter((d: { source: string }) => d.source === 'ocr').length;
  check(ocr === 15, W, `ocr docs ${ocr}`);
  const real = docs.filter((d: { key: { likely_scam: boolean } }) => !d.key.likely_scam);
  console.log('documents:', docs.length, 'scams', scams.length, `(${zhScams} in Chinese)`, 'real', real.length, `(${real.filter((d: { text: string }) => /[一-鿿]/.test(d.text)).length} in Chinese)`,
    'ocr', ocr, 'with an amount', real.filter((d: { key: { amount_due: number | null } }) => d.key.amount_due !== null).length,
    'with an act-by', real.filter((d: { key: { act_by: string | null } }) => d.key.act_by !== null).length,
    `(relative ${real.filter((d: { key: { act_by_calc?: unknown } }) => d.key.act_by_calc).length})`, 'masking fires on', masked);
  console.log('  kinds', JSON.stringify(kinds), 'answer_lang', JSON.stringify(count(docs, (d: { answer_lang: string }) => d.answer_lang)));
}

console.log(failures ? `\n${failures} failure(s)` : '\nAll checks passed.');
process.exit(failures ? 1 : 0);
