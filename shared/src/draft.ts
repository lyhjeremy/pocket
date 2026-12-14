// Turns validated T1 and T2 outputs into an expense draft for the Review screen.
import { isCurrency, exponent } from './currencies';
import { isValidIso } from './dates';
import type { T1Output, T2Output } from './schemas';

export interface MemberRef {
  id: string;
  name: string;
  aliases: string[];
}

export interface Draft {
  payer_id: string | null;
  amount_minor: number | null;
  currency: string | null;
  date: string | null;
  description: string;
  split_mode: 'equal' | 'shares' | 'exact';
  split: { member_id: string; weight?: number; amount_minor?: number }[];
  unsure: string[];
  notes: string[];
  items?: { name: string; amount_minor: number }[];
  items_mismatch?: boolean;
}

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

export function resolveMember(name: string | null | undefined, members: MemberRef[], meId: string | null): string | null {
  if (!name) return null;
  const n = norm(name);
  if (['me', 'i', 'myself', '我', '我自己'].includes(n)) return meId;
  for (const m of members) if (norm(m.name) === n || m.aliases.some((a) => norm(a) === n)) return m.id;
  // A unique prefix or containment match ("Ben" for "Ben Ho").
  const partial = members.filter((m) => norm(m.name).startsWith(n) || n.startsWith(norm(m.name)));
  return partial.length === 1 ? partial[0].id : null;
}

export function toMinor(amount: number | null | undefined, currency: string | null): number | null {
  if (amount === null || amount === undefined || !Number.isFinite(amount) || amount <= 0 || !currency || !isCurrency(currency)) return null;
  const e = exponent(currency);
  const v = Math.round(amount * 10 ** e);
  return Number.isSafeInteger(v) && v > 0 ? v : null;
}

const DOLLARS = new Set(['USD', 'HKD', 'TWD', 'SGD', 'AUD', 'CAD', 'NZD', 'MXN']);

/** A "$" in the sentence with a non-dollar currency is a guess the person must check ("$640" in Tokyo). */
/** Words for covering someone, treating, or uneven shares, in English and Chinese. */
const UNEVEN_SPLIT = /\bcover(?:ing|s|ed)?\b|\btreat(?:ing|s)?\b|\bon me\b|\bhalf a share\b|\b(?:two|2|double) shares?\b|\bshares? each\b|我包|包埋|嗰份|那份|的份|幫.{0,3}出|帮.{0,3}出|請客|请客|兩份|两份|雙份|双份/i;

export function dollarMismatch(sentence: string, currency: string | null): boolean {
  return /\$/.test(sentence) && currency !== null && !DOLLARS.has(currency);
}

export function draftFromT1(out: T1Output, members: MemberRef[], meId: string | null, today: string, sentence = ''): Draft {
  const unsure = new Set(out.unsure.map((u) => u.toLowerCase()));
  const notes: string[] = [];
  const payer_id = resolveMember(out.payer, members, meId);
  if (!payer_id) unsure.add('payer');
  const currency = out.currency && isCurrency(out.currency.toUpperCase()) ? out.currency.toUpperCase() : null;
  if (!currency || dollarMismatch(sentence, currency)) unsure.add('currency');
  const amount_minor = toMinor(out.amount, currency);
  if (amount_minor === null) unsure.add('amount');
  // "12.345" in dollars was rounded to fit the currency, so the person should look at it.
  else if (currency && out.amount !== null && Math.abs(out.amount * 10 ** exponent(currency) - amount_minor) > 1e-6) unsure.add('amount');
  const date = out.date && isValidIso(out.date) ? out.date : today;
  let mode = out.split_mode ?? 'equal';
  let split: Draft['split'] = [];
  const entries = Object.entries(out.split ?? {});
  // Models sometimes put each person's amount where a weight belongs. Values that add up to the total are amounts.
  const vals = entries.map(([, v]) => v);
  if (mode !== 'exact' && vals.length > 1 && out.amount && Math.abs(vals.reduce((a, b) => a + b, 0) - out.amount) < 0.005 && vals.some((v) => v > 1)) {
    mode = vals.every((v) => Math.abs(v - vals[0]) < 0.005) ? 'equal' : 'exact';
  }
  for (const [name, v] of entries) {
    const id = resolveMember(name, members, meId);
    if (!id) {
      unsure.add('split');
      notes.push(`unknown_member:${name}`);
      continue;
    }
    if (split.some((s) => s.member_id === id)) continue;
    if (mode === 'exact') {
      const m = toMinor(v, currency);
      split.push({ member_id: id, amount_minor: m ?? 0 });
    } else split.push({ member_id: id, weight: mode === 'equal' ? 1 : Math.max(1, Math.round(v)) });
  }
  if (split.length === 0) {
    split = members.map((m) => ({ member_id: m.id, weight: 1 }));
    if (entries.length) unsure.add('split');
  }
  // Stage B: the model's misses were all in the split, mostly "I'm covering Amy's share" and uneven shares.
  // When a sentence talks that way, the person checks the split. A name in "unsure" also points at the split.
  if (UNEVEN_SPLIT.test(sentence)) unsure.add('split');
  if ([...unsure].some((u) => !['payer', 'amount', 'currency', 'date', 'split', 'description'].includes(u))) unsure.add('split');
  let split_mode: Draft['split_mode'] = mode;
  if (mode !== 'exact' && split.every((s) => s.weight === 1)) split_mode = 'equal';
  if (mode === 'shares' && split.some((s) => s.weight !== 1)) split_mode = 'shares';
  if (split_mode === 'exact' && amount_minor !== null) {
    const sum = split.reduce((t, s) => t + (s.amount_minor ?? 0), 0);
    if (sum !== amount_minor) {
      unsure.add('split');
      notes.push('exact_mismatch');
    }
  }
  return { payer_id, amount_minor, currency, date, description: (out.description ?? '').slice(0, 120), split_mode, split, unsure: [...unsure], notes };
}

export function draftFromT2(out: T2Output, members: MemberRef[], meId: string | null, today: string): Draft {
  const unsure = new Set(out.unsure.map((u) => u.toLowerCase()));
  const currency = out.currency && isCurrency(out.currency.toUpperCase()) ? out.currency.toUpperCase() : null;
  if (!currency) unsure.add('currency');
  const amount_minor = toMinor(out.total, currency);
  if (amount_minor === null) unsure.add('amount');
  const items = out.items
    .map((i) => ({ name: i.name.slice(0, 60), amount_minor: toMinor(Math.abs(i.amount), currency) ?? 0 }))
    .filter((i) => i.amount_minor > 0);
  let items_mismatch = false;
  if (amount_minor !== null && items.length > 0) {
    const sum = items.reduce((t, i) => t + i.amount_minor, 0);
    const oneMajor = currency ? 10 ** exponent(currency) : 100;
    // Items here include listed tax, tip and service lines when the model returned them as items.
    if (Math.abs(sum - amount_minor) > Math.max(amount_minor * 0.01, oneMajor)) items_mismatch = true;
  }
  return {
    payer_id: meId,
    amount_minor,
    currency,
    date: out.date && isValidIso(out.date) ? out.date : today,
    description: (out.merchant ?? '').slice(0, 120),
    split_mode: 'equal',
    split: members.map((m) => ({ member_id: m.id, weight: 1 })),
    unsure: [...unsure],
    notes: [],
    items,
    items_mismatch,
  };
}

/** Pulls the first complete JSON object out of a model reply (code fences and thinking text allowed around it). */
export function extractJson(text: string): unknown {
  // Thinking blocks are dropped, including one the model never closed.
  const t = text.replace(/<think>[\s\S]*?<\/think>/g, '').replace(/<think>[\s\S]*$/, '');
  const start = t.indexOf('{');
  if (start < 0) throw new Error('No JSON object in reply');
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < t.length; i++) {
    const ch = t[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return JSON.parse(t.slice(start, i + 1));
    }
  }
  throw new Error('Unfinished JSON object in reply');
}

/**
 * Checks a draft that came over the network before the form uses it. A field that is not valid is cleared and
 * marked unsure, so the review screen opens with only the good fields filled.
 */
export function cleanDraft(d: Partial<Draft> | null | undefined, memberIds: string[], today: string): Draft {
  const unsure = new Set((Array.isArray(d?.unsure) ? d!.unsure : []).filter((u): u is string => typeof u === 'string'));
  const ids = new Set(memberIds);
  const currency = typeof d?.currency === 'string' && isCurrency(d.currency) ? d.currency : null;
  if (!currency) unsure.add('currency');
  const amount_minor = typeof d?.amount_minor === 'number' && Number.isSafeInteger(d.amount_minor) && d.amount_minor > 0 ? d.amount_minor : null;
  if (amount_minor === null) unsure.add('amount');
  const payer_id = typeof d?.payer_id === 'string' && ids.has(d.payer_id) ? d.payer_id : null;
  if (!payer_id) unsure.add('payer');
  const date = typeof d?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d.date) && !Number.isNaN(Date.parse(d.date)) ? d.date : today;
  if (date !== d?.date) unsure.add('date');
  const mode = d?.split_mode === 'shares' || d?.split_mode === 'exact' ? d.split_mode : 'equal';
  const seen = new Set<string>();
  const split = (Array.isArray(d?.split) ? d!.split : []).filter((s) => {
    if (!s || typeof s.member_id !== 'string' || !ids.has(s.member_id) || seen.has(s.member_id)) return false;
    seen.add(s.member_id);
    return true;
  });
  const okSplit = split.length > 0 && split.every((s) =>
    mode === 'equal' ? true : mode === 'shares' ? Number.isInteger(s.weight) && s.weight! >= 1 && s.weight! <= 99 : Number.isSafeInteger(s.amount_minor) && s.amount_minor! >= 0);
  if (!okSplit) unsure.add('split');
  return {
    payer_id, amount_minor, currency, date,
    description: typeof d?.description === 'string' ? d.description.slice(0, 80) : '',
    split_mode: okSplit ? mode : 'equal',
    split: okSplit ? split : memberIds.map((id) => ({ member_id: id, weight: 1 })),
    unsure: [...unsure],
    notes: (Array.isArray(d?.notes) ? d!.notes : []).filter((n): n is string => typeof n === 'string'),
    items: Array.isArray(d?.items) ? d!.items.filter((i) => i && typeof i.name === 'string' && Number.isSafeInteger(i.amount_minor)) : undefined,
    items_mismatch: d?.items_mismatch === true,
  };
}
