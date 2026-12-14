// Finds subscriptions and bills in statement rows with rules in code (specs/subscriptions.md).
import { normalizeDescriptor, isPersonTransfer } from './descriptor';
import { dayNumber, fromDayNumber } from './dates';

export interface StatementRow {
  date: string; // YYYY-MM-DD
  description: string;
  amount_minor: number; // charges negative, credits positive
  file?: string;
}

export interface ServiceEntry {
  id: string;
  name: string;
  name_zh_hant: string;
  name_zh_hans: string;
  patterns: string[];
  category: string;
  kind: 'subscription' | 'bill';
  yearly_possible: boolean;
  cancel_method: string;
  cancel_url: string;
  cancel_steps: Record<string, string[]>;
  source_url: string;
  checked_on: string;
}

export type Cadence = 'weekly' | 'biweekly' | 'monthly' | 'quarterly' | 'yearly';
export type FlagKind = 'price_rise' | 'trial' | 'duplicate' | 'cancelled' | 'renews_soon' | 'new' | 'probably_yearly' | 'amount_varies';

export interface Flag {
  kind: FlagKind;
  from_minor?: number;
  to_minor?: number;
  date?: string;
}

export interface Charge {
  date: string;
  amount_minor: number; // positive
  description: string;
}

export interface Subscription {
  id: string;
  group: string; // service id or merchant key
  key: string; // most common merchant key in the series
  service_id: string | null;
  kind: 'subscription' | 'bill';
  cadence: Cadence;
  charges: Charge[];
  refunds: Charge[];
  latest_minor: number;
  monthly_minor: number;
  yearly_minor: number;
  first_date: string;
  last_date: string;
  next_expected: string;
  active: boolean;
  flags: Flag[];
}

interface CadenceRule {
  cadence: Cadence;
  days: number;
  lo: number;
  hi: number;
  tol: number;
  min: number;
  perYear: number;
}

export const CADENCES: CadenceRule[] = [
  { cadence: 'monthly', days: 30.44, lo: 27, hi: 33, tol: 4, min: 3, perYear: 12 },
  { cadence: 'weekly', days: 7, lo: 6, hi: 8, tol: 2, min: 4, perYear: 52 },
  { cadence: 'biweekly', days: 14, lo: 13, hi: 15, tol: 2, min: 3, perYear: 26 },
  { cadence: 'quarterly', days: 91.3, lo: 85, hi: 97, tol: 7, min: 2, perYear: 4 },
  { cadence: 'yearly', days: 365.25, lo: 350, hi: 380, tol: 10, min: 2, perYear: 1 },
];
const RULE = Object.fromEntries(CADENCES.map((c) => [c.cadence, c])) as Record<Cadence, CadenceRule>;

export function compileDirectory(services: ServiceEntry[]): (key: string) => ServiceEntry | null {
  const compiled = services.map((s) => ({ s, res: s.patterns.map((p) => new RegExp(p)) }));
  return (key: string) => compiled.find(({ res }) => res.some((r) => r.test(key)))?.s ?? null;
}

interface C {
  day: number;
  amount: number;
  key: string;
  description: string;
  date: string;
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Greedy chain building: each charge joins the chain whose last charge is closest to one period earlier. */
function buildChains(items: C[], rule: CadenceRule): C[][] {
  const chains: C[][] = [];
  for (const it of items) {
    let best = -1;
    let bestErr = Infinity;
    chains.forEach((ch, i) => {
      const gap = it.day - ch[ch.length - 1].day;
      if (gap >= rule.lo - rule.tol && gap <= rule.hi + rule.tol) {
        const err = Math.abs(gap - rule.days);
        if (err < bestErr) {
          bestErr = err;
          best = i;
        }
      }
    });
    if (best >= 0) chains[best].push(it);
    else chains.push([it]);
  }
  return chains;
}

function chainValid(ch: C[], rule: CadenceRule, dataEnd: number): boolean {
  if (ch.length >= rule.min) {
    const gaps = ch.slice(1).map((c, i) => c.day - ch[i].day);
    const med = median(gaps);
    if (med < rule.lo || med > rule.hi) return false;
    const ok = gaps.filter((g) => g >= rule.lo - rule.tol && g <= rule.hi + rule.tol).length;
    return ok / gaps.length >= 0.75;
  }
  if (rule.cadence === 'monthly' && ch.length === 2) {
    const d1 = Number(ch[0].date.slice(8));
    const d2 = Number(ch[1].date.slice(8));
    const dd = Math.min(Math.abs(d1 - d2), 31 - Math.abs(d1 - d2));
    return dd <= 3 && dataEnd - ch[1].day <= 45;
  }
  return false;
}

interface Series {
  rule: CadenceRule;
  items: C[];
  steps: { from: number; to: number; day: number }[];
}

export interface FindOptions {
  lookup: (key: string) => ServiceEntry | null;
  dataStart?: string;
  dataEnd?: string;
  /** Merchant keys the AI named as bills (utilities, phone, internet, insurance). */
  billKeys?: Set<string>;
}

const BILL_WORDS = /\b(?:WTR|WATER|PWR|POWER|ELECTRIC|EDISON|PG&E|PGE|GAS CO|SOCALGAS|UTIL(?:ITY|ITIES)?|SEWER|TRASH|REFUSE|DWP|INTERNET|COMCAST|XFINITY|SPECTRUM|COX COMM|FRONTIER|VERIZON|AT&T|T-MOBILE|TMOBILE|MINT MOBILE|INSURANCE|INS PREM|GEICO|STATE FARM|PROGRESSIVE|ALLSTATE)\b/;

export interface FindResult {
  subscriptions: Subscription[];
  keys: Map<string, ServiceEntry | null>; // merchant key -> directory match
}

export function findSubscriptions(rows: StatementRow[], opts: FindOptions): FindResult {
  const keys = new Map<string, ServiceEntry | null>();
  const keyOf = (desc: string) => normalizeDescriptor(desc);
  const charges: C[] = [];
  const credits: C[] = [];
  let minDay = Infinity;
  let maxDay = -Infinity;
  for (const r of rows) {
    const day = dayNumber(r.date);
    minDay = Math.min(minDay, day);
    maxDay = Math.max(maxDay, day);
    const key = keyOf(r.description);
    if (!keys.has(key)) keys.set(key, opts.lookup(key));
    if (isPersonTransfer(key)) continue;
    const c: C = { day, amount: Math.abs(r.amount_minor), key, description: r.description, date: r.date };
    if (r.amount_minor <= 0) charges.push(c);
    else credits.push(c);
  }
  if (opts.dataStart) minDay = Math.min(minDay, dayNumber(opts.dataStart));
  if (opts.dataEnd) maxDay = Math.max(maxDay, dayNumber(opts.dataEnd));
  const dataEnd = maxDay;
  const dataStart = minDay;

  const groupOf = (key: string) => keys.get(key)?.id ?? key;
  const groups = new Map<string, C[]>();
  for (const c of charges) {
    const g = groupOf(c.key);
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g)!.push(c);
  }

  const out: Subscription[] = [];
  for (const [group, list] of groups) {
    list.sort((a, b) => a.day - b.day || a.amount - b.amount);
    const svc = keys.get(list[0].key) ?? null;
    const used = new Set<C>();
    const series: Series[] = [];

    // 1. Exact-amount clusters, each tried with every cadence; the cadence covering the most charges wins.
    const byAmount = new Map<number, C[]>();
    for (const c of list) {
      // Tiny charges (trials, card checks) are kept for the trial flag, not as series.
      if (c.amount < 150) continue;
      if (!byAmount.has(c.amount)) byAmount.set(c.amount, []);
      byAmount.get(c.amount)!.push(c);
    }
    for (const [, cluster] of byAmount) {
      let bestChains: C[][] = [];
      let bestRule: CadenceRule | null = null;
      let bestCover = 0;
      for (const rule of CADENCES) {
        const valid = buildChains(cluster, rule).filter((ch) => chainValid(ch, rule, dataEnd));
        const cover = valid.reduce((s, ch) => s + ch.length, 0);
        // On a tie, the cadence that explains the charges with fewer series wins (weekly, not four monthly series).
        if (cover > bestCover || (cover === bestCover && cover > 0 && valid.length < bestChains.length)) {
          bestCover = cover;
          bestChains = valid;
          bestRule = rule;
        }
      }
      for (const ch of bestChains) {
        ch.forEach((c) => used.add(c));
        series.push({ rule: bestRule!, items: ch, steps: [] });
      }
    }

    // 1b. Charges left over, clustered within 3% (a plan billed in another currency), tried the same way.
    const rest = list.filter((c) => !used.has(c) && c.amount >= 150).sort((a, b) => a.amount - b.amount);
    const near: C[][] = [];
    for (const c of rest) {
      const last = near[near.length - 1];
      if (last && c.amount <= last[0].amount * 1.03) last.push(c);
      else near.push([c]);
    }
    for (const raw of near) {
      if (raw.length < 2 || new Set(raw.map((c) => c.amount)).size < 2) continue;
      // Only when these charges are most of what the merchant charges: a gas station's similar fill-ups are not a plan.
      if (raw.length < 0.8 * list.filter((c) => c.amount >= 150).length) continue;
      const cluster = [...raw].sort((a, b) => a.day - b.day);
      for (const rule of CADENCES) {
        const valid = buildChains(cluster, rule).filter((ch) => chainValid(ch, rule, dataEnd));
        if (valid.length === 1 && valid[0].length === cluster.length) {
          valid[0].forEach((c) => used.add(c));
          series.push({ rule, items: valid[0], steps: [] });
          break;
        }
      }
    }

    // 2. Merge series that follow one another (a price change): B starts after A ends, within 1.5 periods.
    series.sort((a, b) => a.items[0].day - b.items[0].day);
    let merged = true;
    while (merged) {
      merged = false;
      outer: for (let i = 0; i < series.length; i++) {
        for (let j = 0; j < series.length; j++) {
          if (i === j) continue;
          const A = series[i];
          const B = series[j];
          const aLast = A.items[A.items.length - 1];
          const bFirst = B.items[0];
          const gap = bFirst.day - aLast.day;
          const period = Math.max(A.rule.days, B.rule.days);
          if (gap > 0 && gap <= period * 1.5 && aLast.amount !== bFirst.amount) {
            A.items.push(...B.items);
            A.steps.push(...B.steps, { from: aLast.amount, to: bFirst.amount, day: bFirst.day });
            A.rule = B.rule;
            series.splice(j, 1);
            merged = true;
            break outer;
          }
        }
      }
    }

    // 3. A latest charge at a new amount, on time, extends a series as a price change.
    for (const s of series) {
      const last = s.items[s.items.length - 1];
      const later = list.filter((c) => !used.has(c) && c.day > last.day && c.amount >= 150);
      if (later.length === 0) continue;
      const nxt = later[0];
      const gap = nxt.day - last.day;
      if (gap >= s.rule.lo - s.rule.tol && gap <= s.rule.hi + s.rule.tol && nxt === later[later.length - 1] && dataEnd - nxt.day <= s.rule.days) {
        used.add(nxt);
        s.items.push(nxt);
        if (nxt.amount !== last.amount) s.steps.push({ from: last.amount, to: nxt.amount, day: nxt.day });
      }
    }

    // 4. Varying monthly bills (utilities, phone, insurance): the whole group forms one monthly chain.
    // Only for known bills, or merchants whose name or AI category marks a bill, so a monthly grocery run is not a subscription.
    const billLike = svc?.kind === 'bill' || opts.billKeys?.has(list[0].key) || BILL_WORDS.test(list[0].key);
    if (series.length === 0 && list.length >= 4 && billLike) {
      const rule = RULE.monthly;
      const chains = buildChains(list, rule).filter((ch) => chainValid(ch, rule, dataEnd));
      const top = chains.sort((a, b) => b.length - a.length)[0];
      if (top && top.length >= 4 && top.length / list.length >= 0.8) {
        const amts = top.map((c) => c.amount);
        const med = median(amts);
        if (amts.every((a) => a >= med * 0.5 && a <= med * 1.5)) {
          top.forEach((c) => used.add(c));
          series.push({ rule, items: top, steps: [] });
          (series[series.length - 1] as Series & { varies?: boolean }).varies = true;
        }
      }
    }

    // 5. A single charge from a service that bills yearly.
    const leftovers = list.filter((c) => !used.has(c) && c.amount >= 1000);
    if (series.length === 0 && leftovers.length >= 1 && leftovers.length <= 2) {
      const yearlyHint = svc?.yearly_possible || leftovers.some((c) => /ANNUAL|YEARLY|RENEWAL/.test(c.key));
      if (yearlyHint) {
        const c = leftovers[leftovers.length - 1];
        used.add(c);
        series.push({ rule: RULE.yearly, items: [c], steps: [] });
        (series[series.length - 1] as Series & { probable?: boolean }).probable = true;
      }
    }

    for (const s of series) {
      const items = s.items.sort((a, b) => a.day - b.day);
      const last = items[items.length - 1];
      const first = items[0];
      const rule = s.rule;
      const next = Math.round(last.day + rule.days);
      // Still active until 1.5 periods have passed after the next expected charge.
      const active = dataEnd - last.day <= rule.days * 2.5;
      const flags: Flag[] = [];
      for (const st of s.steps) {
        const rise = st.to - st.from;
        if (rise >= 50 && rise / st.from >= 0.02) flags.push({ kind: 'price_rise', from_minor: st.from, to_minor: st.to, date: fromDayNumber(st.day) });
      }
      const trial = list.find((c) => c.amount < 150 && c.day < first.day && first.day - c.day <= 45);
      if (trial) flags.push({ kind: 'trial', from_minor: trial.amount, to_minor: first.amount, date: first.date });
      if (!active) flags.push({ kind: 'cancelled', date: last.date });
      if (rule.cadence === 'yearly' && active && next <= dataEnd + 60) flags.push({ kind: 'renews_soon', date: fromDayNumber(next) });
      if ((s as Series & { probable?: boolean }).probable) flags.push({ kind: 'probably_yearly' });
      if ((s as Series & { varies?: boolean }).varies) flags.push({ kind: 'amount_varies' });
      if (items.length > 1 && first.day - dataStart > 90 && dataEnd - first.day <= 90) flags.push({ kind: 'new', date: first.date });
      const keyCount = new Map<string, number>();
      items.forEach((c) => keyCount.set(c.key, (keyCount.get(c.key) ?? 0) + 1));
      const key = [...keyCount].sort((a, b) => b[1] - a[1])[0][0];
      const refunds = credits
        .filter((cr) => groupOf(cr.key) === group && items.some((c) => Math.abs(cr.day - c.day) <= 10))
        .map((cr) => ({ date: cr.date, amount_minor: cr.amount, description: cr.description }));
      const perYear = rule.perYear;
      out.push({
        id: `${group}:${first.date}:${last.amount}`,
        group,
        key,
        service_id: svc?.id ?? null,
        // A known service says what it is; otherwise the AI's category marks a bill.
        kind: svc?.kind ?? (opts.billKeys?.has(key) ? 'bill' : 'subscription'),
        cadence: rule.cadence,
        charges: items.map((c) => ({ date: c.date, amount_minor: c.amount, description: c.description })),
        refunds,
        latest_minor: last.amount,
        monthly_minor: Math.round((last.amount * perYear) / 12),
        yearly_minor: last.amount * perYear,
        first_date: first.date,
        last_date: last.date,
        next_expected: fromDayNumber(next),
        active,
        flags,
      });
    }
  }

  // Duplicates: two active series of the same service whose periods overlap.
  const byGroup = new Map<string, Subscription[]>();
  for (const s of out) {
    if (!byGroup.has(s.group)) byGroup.set(s.group, []);
    byGroup.get(s.group)!.push(s);
  }
  for (const [, ss] of byGroup) {
    if (ss.length < 2 || ss[0].service_id === 'apple') continue;
    for (const a of ss)
      for (const b of ss)
        if (a !== b && a.first_date <= b.last_date && b.first_date <= a.last_date && a.cadence === b.cadence && !a.flags.some((f) => f.kind === 'duplicate'))
          a.flags.push({ kind: 'duplicate' });
  }

  out.sort((a, b) => Number(b.active) - Number(a.active) || b.yearly_minor - a.yearly_minor);
  return { subscriptions: out, keys };
}
