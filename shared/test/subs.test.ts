import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseCsv, findSubscriptions, compileDirectory, normalizeDescriptor, mergeRows, type ServiceEntry } from '../src';

const services = JSON.parse(readFileSync(new URL('../../data/services.json', import.meta.url), 'utf8')) as ServiceEntry[];
const lookup = compileDirectory(services);
const csv = readFileSync(new URL('../../eval/seeds/statement.csv', import.meta.url), 'utf8');

describe('normalizeDescriptor', () => {
  it.each([
    ['NETFLIX.COM 866-579-7172 CA', 'NETFLIX.COM'],
    ['NETFLIX.COM LOS GATOS CA', 'NETFLIX.COM'],
    ['SPOTIFY USA 877-778-1161 NY', 'SPOTIFY USA'],
    ['SPOTIFY 8777781161 NY', 'SPOTIFY'],
    ['Spotify P2A9C1F3E', 'SPOTIFY'],
    ['GOOGLE *Google One g.co/helppay#CA', 'GOOGLE*GOOGLE ONE'],
    ['Amazon Prime*2K4LM8QZ1 Amzn.com/bill WA', 'AMAZON PRIME'],
    ['SQ *BLUE BOTTLE COFFEE 4117', 'BLUE BOTTLE COFFEE'],
    ['TRADER JOE S #8674 LOS ANGELES CA', 'TRADER JOE S'],
    ['HLU*Hulu 1234567890', 'HLU*HULU'],
    ['APPLE.COM/BILL 866-712-7753 CA', 'APPLE.COM/BILL'],
    ['OPENAI *CHATGPT SUBSCR SAN FRANCISCO CA', 'OPENAI*CHATGPT SUBSCR'],
  ])('%s -> %s', (raw, key) => expect(normalizeDescriptor(raw)).toBe(key));
});

describe('seed statement (2026-12-13)', () => {
  const parsed = parseCsv(csv);
  const { subscriptions } = findSubscriptions(parsed.rows, { lookup });
  const by = (id: string) => subscriptions.filter((s) => s.service_id === id || s.group === id);

  it('reads every row', () => {
    expect(parsed.needsMapping).toBe(false);
    expect(parsed.unread).toEqual([]);
    expect(parsed.rows.length).toBe(684);
  });
  it('finds all 15 planted subscriptions', () => {
    const want = ['netflix', 'spotify', 'google_one', 'chatgpt', 'planet_fitness', 'amazon_prime', 'nytimes', 'duolingo', 'hulu', 'microsoft_365', 'tmobile', 'peloton'];
    for (const id of want) expect(by(id).length, id).toBeGreaterThan(0);
    expect(by('spotify').length).toBe(2); // two accounts
    const apple = by('apple');
    expect(apple.map((s) => s.latest_minor).sort((a, b) => a - b)).toEqual([299, 999]); // iCloud+ and Apple TV+
  });
  it('flags price rises, the duplicate, the cancellation, the trial and the yearly ones', () => {
    const flag = (id: string, k: string) => by(id).some((s) => s.flags.some((f) => f.kind === k));
    expect(flag('netflix', 'price_rise')).toBe(true);
    expect(flag('planet_fitness', 'price_rise')).toBe(true);
    expect(flag('nytimes', 'price_rise')).toBe(true);
    expect(flag('spotify', 'duplicate')).toBe(true);
    expect(flag('peloton', 'cancelled')).toBe(true);
    expect(flag('hulu', 'trial')).toBe(true);
    for (const id of ['amazon_prime', 'duolingo', 'microsoft_365']) expect(by(id)[0].cadence, id).toBe('yearly');
    const rise = by('netflix')[0].flags.find((f) => f.kind === 'price_rise')!;
    expect([rise.from_minor, rise.to_minor, rise.date?.slice(0, 7)]).toEqual([1549, 1799, '2026-04']);
  });
  it('raises no false alarms', () => {
    const known = new Set(['netflix', 'spotify', 'google_one', 'chatgpt', 'planet_fitness', 'amazon_prime', 'nytimes', 'duolingo', 'hulu', 'microsoft_365', 'tmobile', 'peloton', 'apple']);
    const extra = subscriptions.filter((s) => !known.has(s.service_id ?? ''));
    expect(extra.map((s) => `${s.key} ${s.latest_minor}`)).toEqual([]);
    expect(by('apple').length).toBe(2);
  });
  it('classes T-Mobile as a bill', () => {
    expect(by('tmobile')[0].kind).toBe('bill');
  });
});

describe('CSV shapes', () => {
  it('reads debit and credit columns with extra header lines', () => {
    const t = 'Account Summary\nGenerated 12/01/2026\n\nPosting Date,Description,Debit,Credit,Balance\n11/03/2026,NETFLIX.COM,15.49,,100\n11/04/2026,PAYROLL,,2000.00,2100\n';
    const r = parseCsv(t);
    expect(r.rows).toEqual([
      { date: '2026-11-03', description: 'NETFLIX.COM', amount_minor: -1549 },
      { date: '2026-11-04', description: 'PAYROLL', amount_minor: 200000 },
    ]);
  });
  it('reads semicolons, day-first dates and comma decimals', () => {
    const t = 'Date;Description;Amount\n25/11/2026;SPOTIFY;-11,99\n03/12/2026;SALARY;2500,00\n';
    const r = parseCsv(t);
    expect(r.rows[0]).toEqual({ date: '2026-11-25', description: 'SPOTIFY', amount_minor: -1199 });
  });
  it('flips the sign when charges are positive', () => {
    const t = 'Transaction Date,Description,Amount\n2026-11-01,NETFLIX.COM,15.49\n2026-11-02,STARBUCKS,6.50\n2026-11-03,PAYMENT THANK YOU,-500.00\n';
    const r = parseCsv(t);
    expect(r.mapping?.chargesNegative).toBe(false);
    expect(r.rows[0].amount_minor).toBe(-1549);
  });
  it('reads Chinese headers', () => {
    const t = '交易日期,描述,金額\n2026/11/01,NETFLIX.COM,-15.49\n';
    expect(parseCsv(t).rows).toEqual([{ date: '2026-11-01', description: 'NETFLIX.COM', amount_minor: -1549 }]);
  });
  it('asks for mapping when columns are unknown', () => {
    expect(parseCsv('a,b,c\n1,2,3\n').needsMapping).toBe(true);
  });
  it('merges overlapping files without double counting', () => {
    const a = [{ date: '2026-11-01', description: 'X', amount_minor: -100 }];
    expect(mergeRows([a, a]).length).toBe(1);
  });
});

describe('manual column mapping', () => {
  it('reads a file with an unknown header once the person maps the columns', () => {
    const csv = 'Fecha;Concepto;Importe\n03/01/2026;NETFLIX.COM;-15,49\n04/01/2026;NETFLIX.COM;-15,49\n';
    const first = parseCsv(csv);
    expect(first.needsMapping).toBe(true);
    const r = parseCsv(csv, { mapping: { date: 0, description: 1, amount: 2, dateOrder: 'MDY', chargesNegative: true } });
    expect(r.needsMapping).toBe(false);
    expect(r.rows).toHaveLength(2);
    expect(r.rows[0]).toMatchObject({ date: '2026-03-01', description: 'NETFLIX.COM', amount_minor: -1549 });
    expect(r.unread).toHaveLength(0);
  });
  it('reads a file with no header at all', () => {
    const r = parseCsv('03/01/2026,SPOTIFY,-11.99\n04/01/2026,SPOTIFY,-11.99\n', { mapping: { date: 0, description: 1, amount: 2, dateOrder: 'MDY', chargesNegative: true } });
    expect(r.rows).toHaveLength(2);
  });
});
