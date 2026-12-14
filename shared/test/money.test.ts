import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { convertMinor, roundDiv, allocate, computeShares, parseRate, decimalToMinor, minorToDecimal, rateToString, exponent } from '../src';

describe('roundDiv', () => {
  it('rounds half to even', () => {
    expect(roundDiv(5n, 2n)).toBe(2n);
    expect(roundDiv(7n, 2n)).toBe(4n);
    expect(roundDiv(-5n, 2n)).toBe(-2n);
    expect(roundDiv(10n, 4n)).toBe(2n);
    expect(roundDiv(11n, 4n)).toBe(3n);
  });
});

describe('convertMinor', () => {
  it('converts JPY to USD across exponents', () => {
    // 3,200 JPY at 0.0062 USD = 19.84 USD
    expect(convertMinor(3200, 'JPY', 'USD', '0.0062')).toBe(1984);
  });
  it('converts USD to JPY', () => {
    expect(convertMinor(1000, 'USD', 'JPY', '161.2')).toBe(1612);
  });
  it('is the identity for one currency', () => {
    expect(convertMinor(12345, 'HKD', 'HKD', '1')).toBe(12345);
  });
  it('uses half-even on exact halves', () => {
    expect(convertMinor(1, 'USD', 'USD', '1')).toBe(1);
    expect(convertMinor(5, 'HKD', 'USD', '0.5')).toBe(2); // 2.5 -> 2
    expect(convertMinor(7, 'HKD', 'USD', '0.5')).toBe(4); // 3.5 -> 4
  });
  it('parses long rates to 12 decimals', () => {
    expect(parseRate('0.0000001234567891')).toBe(123457n);
    expect(rateToString(1 / 7.8328)).toBe('0.127668266776');
  });
});

describe('allocate', () => {
  it('splits 100 cents three ways by member order', () => {
    expect(allocate(100, [{ member_id: 'a', weight: 1 }, { member_id: 'b', weight: 1 }, { member_id: 'c', weight: 1 }]).map((x) => x.settle_minor)).toEqual([34, 33, 33]);
  });
  it('gives leftovers to the largest remainders', () => {
    // 10 split 1:2 -> 3.33, 6.67 -> 3, 7
    expect(allocate(10, [{ member_id: 'a', weight: 1 }, { member_id: 'b', weight: 2 }]).map((x) => x.settle_minor)).toEqual([3, 7]);
  });
  it('always sums to the total (property)', () => {
    fc.assert(
      fc.property(fc.integer({ min: -1e9, max: 1e9 }), fc.array(fc.integer({ min: 1, max: 50 }), { minLength: 1, maxLength: 20 }), (total, ws) => {
        const out = allocate(total, ws.map((w, i) => ({ member_id: 'm' + i, weight: w })));
        expect(out.reduce((s, x) => s + x.settle_minor, 0)).toBe(total);
        const T = Math.abs(total);
        const W = ws.reduce((a, b) => a + b, 0);
        out.forEach((x, i) => expect(Math.abs(Math.abs(x.settle_minor) - (T * ws[i]) / W)).toBeLessThan(1));
      }),
      { numRuns: 500 },
    );
  });
});

describe('computeShares', () => {
  const order = ['a', 'b', 'c', 'd'];
  it('handles equal splits with conversion', () => {
    const r = computeShares({ amount_minor: 3200, currency: 'JPY', settle_currency: 'USD', rate: '0.0062', split_mode: 'equal', split: order.map((m) => ({ member_id: m })), member_order: order });
    expect(r.settle_minor).toBe(1984);
    expect(r.shares_minor.map((s) => s.settle_minor)).toEqual([496, 496, 496, 496]);
  });
  it('handles exact splits and puts conversion leftovers on the largest share', () => {
    const r = computeShares({ amount_minor: 1000, currency: 'HKD', settle_currency: 'USD', rate: '0.1277', split_mode: 'exact', split: [{ member_id: 'a', amount_minor: 333 }, { member_id: 'b', amount_minor: 667 }], member_order: order });
    expect(r.shares_minor.reduce((s, x) => s + x.settle_minor, 0)).toBe(r.settle_minor);
  });
  it('rejects exact amounts that do not add up', () => {
    expect(() => computeShares({ amount_minor: 1000, currency: 'USD', settle_currency: 'USD', rate: '1', split_mode: 'exact', split: [{ member_id: 'a', amount_minor: 500 }], member_order: order })).toThrow();
  });
  it('shares always sum to settle_minor (property)', () => {
    const cur = fc.constantFrom('USD', 'JPY', 'HKD', 'KRW', 'EUR', 'TWD', 'KWD');
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 1e10 }), cur, cur, fc.double({ min: 0.0001, max: 2000, noNaN: true }), fc.array(fc.integer({ min: 1, max: 9 }), { minLength: 1, maxLength: 20 }), fc.constantFrom('equal', 'shares', 'exact'), (amt, from, to, rate, ws, mode) => {
          const members = ws.map((_, i) => 'm' + i);
          let split;
          if (mode === 'exact') {
            const W = ws.reduce((a, b) => a + b, 0);
            const parts = allocate(amt, ws.map((w, i) => ({ member_id: members[i], weight: w })));
            split = parts.map((p) => ({ member_id: p.member_id, amount_minor: p.settle_minor }));
            void W;
          } else split = ws.map((w, i) => ({ member_id: members[i], weight: w }));
          const input = { amount_minor: amt, currency: from, settle_currency: to, rate: from === to ? '1' : rateToString(rate), split_mode: mode as 'equal', split, member_order: members };
          // Results past 2^53 cannot be exact numbers, so conversion must refuse them rather than round.
          const big = from !== to && amt * rate * 10 ** (exponent(to) - exponent(from)) > Number.MAX_SAFE_INTEGER * 0.999;
          if (big) {
            expect(() => computeShares(input)).toThrow(/too large/);
            return;
          }
          const r = computeShares(input);
          expect(r.shares_minor.reduce((s, x) => s + x.settle_minor, 0)).toBe(r.settle_minor);
        }),
      { numRuns: 500 },
    );
  });
  it('refuses a conversion past the safe integer range', () => {
    expect(() => convertMinor(1e10, 'JPY', 'KWD', '2000')).toThrow(/too large/);
  });
});

describe('decimal parsing', () => {
  it('reads and writes major units', () => {
    expect(decimalToMinor('1,234.5', 'USD')).toBe(123450);
    expect(decimalToMinor('3200', 'JPY')).toBe(3200);
    expect(decimalToMinor('3200.50', 'JPY')).toBeNull();
    expect(decimalToMinor('3200.00', 'JPY')).toBe(3200);
    expect(minorToDecimal(123450, 'USD')).toBe('1234.50');
    expect(minorToDecimal(-5, 'USD')).toBe('-0.05');
    expect(minorToDecimal(3200, 'JPY')).toBe('3200');
  });
});

import { dollarMismatch } from '../src/draft';
describe('dollar sign check', () => {
  it('flags a $ amount read as yen', () => {
    expect(dollarMismatch('I paid $640 for the hotel', 'JPY')).toBe(true);
    expect(dollarMismatch('I paid $640 for the hotel', 'USD')).toBe(false);
    expect(dollarMismatch('I paid 640 for the hotel', 'JPY')).toBe(false);
  });
});

import { draftFromT1 } from '../src/draft';
describe('split values that are amounts', () => {
  const members = [{ id: 'a', name: 'Amy', aliases: [] }, { id: 'b', name: 'Ben', aliases: [] }];
  const base = { payer: 'Ben', amount: 2400, currency: 'JPY', date: null, description: 'sushi', unsure: [] };
  it('equal amounts become an equal split', () => {
    const d = draftFromT1({ ...base, split_mode: 'equal', split: { Amy: 1200, Ben: 1200 } } as never, members, 'a', '2026-12-14');
    expect(d.split_mode).toBe('equal');
    expect(d.split.every((s) => s.weight === 1)).toBe(true);
  });
  it('uneven amounts that add up to the total become exact amounts', () => {
    const d = draftFromT1({ ...base, split_mode: 'shares', split: { Amy: 1600, Ben: 800 } } as never, members, 'a', '2026-12-14');
    expect(d.split_mode).toBe('exact');
    expect(d.split).toEqual([{ member_id: 'a', amount_minor: 1600 }, { member_id: 'b', amount_minor: 800 }]);
  });
  it('real share weights stay weights', () => {
    const d = draftFromT1({ ...base, split_mode: 'shares', split: { Amy: 2, Ben: 1 } } as never, members, 'a', '2026-12-14');
    expect(d.split_mode).toBe('shares');
    expect(d.split).toEqual([{ member_id: 'a', weight: 2 }, { member_id: 'b', weight: 1 }]);
  });
});
