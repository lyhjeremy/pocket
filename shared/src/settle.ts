// Balances and the exact minimum settle-up plan.

export interface ExpenseLike {
  payer_id: string;
  settle_minor: number;
  shares_minor: { member_id: string; settle_minor: number }[];
  deleted_at?: string | null;
}

/** Paid minus owed, per member, in settle minor units. Transfers are stored as expenses, so one formula covers both. */
export function balances(memberIds: string[], expenses: ExpenseLike[]): Map<string, number> {
  const b = new Map(memberIds.map((id) => [id, 0]));
  for (const e of expenses) {
    if (e.deleted_at) continue;
    b.set(e.payer_id, (b.get(e.payer_id) ?? 0) + e.settle_minor);
    for (const s of e.shares_minor) b.set(s.member_id, (b.get(s.member_id) ?? 0) - s.settle_minor);
  }
  return b;
}

export interface Transfer {
  from: string;
  to: string;
  amount_minor: number;
}

/**
 * Minimum number of transfers that zero every balance.
 * best[mask] = max over i in mask of best[mask without i], plus 1 when the balances in mask sum to zero.
 * Minimum transfers = (non-zero members) - best[full]. `order` lists member ids in display order for tie-breaks.
 */
export function settleUp(bal: Map<string, number>, order: string[]): Transfer[] {
  const ids = order.filter((id) => (bal.get(id) ?? 0) !== 0);
  const n = ids.length;
  if (n === 0) return [];
  const total = ids.reduce((s, id) => s + bal.get(id)!, 0);
  if (total !== 0) throw new Error(`Balances sum to ${total}, not 0`);
  if (n > 20) throw new Error('Settle-up supports at most 20 members');
  const vals = ids.map((id) => bal.get(id)!);
  const size = 1 << n;
  const sum = new Float64Array(size);
  const best = new Uint8Array(size);
  for (let mask = 1; mask < size; mask++) {
    const low = mask & -mask;
    const i = 31 - Math.clz32(low);
    sum[mask] = sum[mask ^ low] + vals[i];
    let m = 0;
    for (let rest = mask; rest; rest &= rest - 1) {
      const bit = rest & -rest;
      const v = best[mask ^ bit];
      if (v > m) m = v;
    }
    best[mask] = m + (sum[mask] === 0 ? 1 : 0);
  }
  // Walk down from the full set. Elements removed between consecutive zero-sum masks form one group.
  const groups: number[][] = [];
  let mask = size - 1;
  let current: number[] = [];
  while (mask) {
    const need = best[mask] - (sum[mask] === 0 ? 1 : 0);
    let pick = -1;
    for (let i = 0; i < n; i++) {
      if (mask & (1 << i) && best[mask ^ (1 << i)] === need) {
        pick = i;
        break;
      }
    }
    current.push(pick);
    mask ^= 1 << pick;
    if (mask === 0 || sum[mask] === 0) {
      groups.push(current);
      current = [];
    }
  }
  const transfers: Transfer[] = [];
  for (const g of groups) {
    const left = new Map(g.map((i) => [i, vals[i]]));
    for (;;) {
      const live = g.filter((i) => left.get(i) !== 0);
      if (live.length === 0) break;
      // Largest debtor pays the largest creditor; ties by member order.
      let d = -1;
      let c = -1;
      for (const i of [...live].sort((a, b) => a - b)) {
        const v = left.get(i)!;
        if (v < 0 && (d < 0 || v < left.get(d)!)) d = i;
        if (v > 0 && (c < 0 || v > left.get(c)!)) c = i;
      }
      const amt = Math.min(-left.get(d)!, left.get(c)!);
      transfers.push({ from: ids[d], to: ids[c], amount_minor: amt });
      left.set(d, left.get(d)! + amt);
      left.set(c, left.get(c)! - amt);
    }
  }
  return transfers;
}

/** Brute-force minimum transfer count for small cases, used by tests. */
export function bruteMinTransfers(values: number[]): number {
  const n = values.length;
  let bestParts = 0;
  // Max number of disjoint zero-sum groups covering all non-zero values, by trying every set partition.
  const nz = values.filter((v) => v !== 0);
  const m = nz.length;
  if (m === 0) return 0;
  const assign = new Array(m).fill(0);
  const rec = (i: number, k: number) => {
    if (i === m) {
      const sums = new Array(k).fill(0);
      for (let j = 0; j < m; j++) sums[assign[j]] += nz[j];
      if (sums.every((s) => s === 0) && k > bestParts) bestParts = k;
      return;
    }
    for (let g = 0; g <= k; g++) {
      assign[i] = g;
      rec(i + 1, Math.max(k, g + 1));
    }
  };
  rec(0, 0);
  void n;
  return m - bestParts;
}
