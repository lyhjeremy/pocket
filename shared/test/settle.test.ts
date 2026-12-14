import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { settleUp, bruteMinTransfers, balances } from '../src';

function apply(bal: Map<string, number>, plan: { from: string; to: string; amount_minor: number }[]) {
  const b = new Map(bal);
  for (const t of plan) {
    b.set(t.from, b.get(t.from)! + t.amount_minor);
    b.set(t.to, b.get(t.to)! - t.amount_minor);
  }
  return b;
}

describe('settleUp', () => {
  it('settles a simple trip', () => {
    const bal = new Map([['a', 300], ['b', -100], ['c', -200]]);
    const plan = settleUp(bal, ['a', 'b', 'c']);
    expect(plan).toEqual([{ from: 'c', to: 'a', amount_minor: 200 }, { from: 'b', to: 'a', amount_minor: 100 }]);
  });
  it('finds disjoint zero groups', () => {
    // {a:+5, b:-5} and {c:+3, d:-1, e:-2}: 1 + 2 = 3 transfers, where greedy on all may take 4.
    const bal = new Map([['a', 5], ['b', -5], ['c', 3], ['d', -1], ['e', -2]]);
    const plan = settleUp(bal, ['a', 'b', 'c', 'd', 'e']);
    expect(plan.length).toBe(3);
    expect([...apply(bal, plan).values()].every((v) => v === 0)).toBe(true);
  });
  it('is minimal and zeroes balances on random small cases (property, against brute force)', () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: -50, max: 50 }), { minLength: 1, maxLength: 7 }), (xs) => {
        const vals = [...xs, -xs.reduce((a, b) => a + b, 0)];
        const ids = vals.map((_, i) => 'm' + i);
        const bal = new Map(ids.map((id, i) => [id, vals[i]]));
        const plan = settleUp(bal, ids);
        expect([...apply(bal, plan).values()].every((v) => v === 0)).toBe(true);
        expect(plan.length).toBe(bruteMinTransfers(vals));
        plan.forEach((t) => expect(t.amount_minor).toBeGreaterThan(0));
      }),
      { numRuns: 300 },
    );
  });
  it('handles 20 members with every balance non-zero within a second', () => {
    const vals = Array.from({ length: 19 }, (_, i) => (i % 2 ? 1 : -1) * (1000 + i * 37));
    vals.push(-vals.reduce((a, b) => a + b, 0));
    const ids = vals.map((_, i) => 'm' + i);
    const bal = new Map(ids.map((id, i) => [id, vals[i]]));
    const t0 = performance.now();
    const plan = settleUp(bal, ids);
    const ms = performance.now() - t0;
    expect([...apply(bal, plan).values()].every((v) => v === 0)).toBe(true);
    expect(ms).toBeLessThan(1000);
  });
  it('is deterministic', () => {
    const bal = new Map([['a', 10], ['b', 10], ['c', -10], ['d', -10]]);
    expect(settleUp(bal, ['a', 'b', 'c', 'd'])).toEqual(settleUp(new Map(bal), ['a', 'b', 'c', 'd']));
  });
});

describe('balances', () => {
  it('counts transfers like expenses and skips deleted ones', () => {
    const b = balances(['a', 'b'], [
      { payer_id: 'a', settle_minor: 1000, shares_minor: [{ member_id: 'a', settle_minor: 500 }, { member_id: 'b', settle_minor: 500 }] },
      { payer_id: 'b', settle_minor: 500, shares_minor: [{ member_id: 'a', settle_minor: 500 }] },
      { payer_id: 'b', settle_minor: 999, shares_minor: [{ member_id: 'a', settle_minor: 999 }], deleted_at: '2026-12-01' },
    ]);
    expect(b.get('a')).toBe(0);
    expect(b.get('b')).toBe(0);
  });
});
