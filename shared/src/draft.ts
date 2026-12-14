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
  const t = text.replace(/<think>[\s\S]*?<\/think>/g, '');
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
