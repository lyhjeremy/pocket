// Edge-case probes for statement parsing and recurring-charge detection (specs/subscriptions.md).
// All data is invented. Tests named "BUG:" fail today and should pass once the bug is fixed.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseCsv, parseAmount, parseDate, decodeBytes, mergeRows, findSubscriptions, compileDirectory, normalizeDescriptor, type ServiceEntry, type StatementRow } from '../src';
import { statementRowsFromPdf } from '../src/pdfrows';

const services = JSON.parse(readFileSync(new URL('../../data/services.json', import.meta.url), 'utf8')) as ServiceEntry[];
const lookup = compileDirectory(services);

const iso = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);
const addDays = (s: string, n: number) => {
  const d = new Date(s + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const monthly = (description: string, minor: number, y: number, m: number, n: number, day = 15): StatementRow[] =>
  Array.from({ length: n }, (_, i) => ({ date: iso(y, m + i, day), description, amount_minor: -minor }));
const every = (description: string, minor: number, start: string, days: number, n: number): StatementRow[] =>
  Array.from({ length: n }, (_, i) => ({ date: addDays(start, days * i), description, amount_minor: -minor }));
/** Gas-station noise every 3 days over 2026 with varying amounts. */
const noise = (): StatementRow[] => {
  const out: StatementRow[] = [];
  for (let i = 0, d = '2026-01-02'; d <= '2026-12-12'; i++, d = addDays(d, 3)) out.push({ date: d, description: 'SHELL OIL 9062', amount_minor: -(3000 + ((i * 137) % 2000)) });
  return out;
};
const find = (rows: StatementRow[]) => {
  const all = mergeRows([[...rows, ...noise()]]);
  return findSubscriptions(all, { lookup, dataStart: '2026-01-01', dataEnd: '2026-12-13' }).subscriptions;
};

describe('amounts', () => {
  it.each([
    ['-15.49', -1549],
    ['(15.49)', -1549],
    ['15.49-', -1549],
    ['$1,234.56', 123456],
    ['-$1,234.56', -123456],
    ['1.234,56', 123456],
    ['1 234,56', 123456],
    ['€ 15,49', 1549],
    ['15,49 €', 1549],
    ['USD 15.49', 1549],
    ['+20.00', 2000],
    ['1234', 123400],
    ['0.00', 0],
  ])('%s -> %i', (s, want) => expect(parseAmount(s)).toBe(want));

  it('rejects text that is not an amount', () => {
    for (const s of ['', 'abc', '12.345.678', '--']) expect(parseAmount(s), s).toBeNull();
  });

  it('BUG: a "CR" suffix marks a credit, but it is read as a charge', () => {
    // Card exports with positive charges mark refunds as "15.49 CR". The parser drops "CR" and keeps the sign.
    const r = parseCsv('Date,Description,Amount\n11/01/2026,NETFLIX.COM,15.49\n11/05/2026,REFUND ACME STORE,15.49 CR\n11/06/2026,STARBUCKS,5.00\n');
    expect(r.rows.find((x) => x.description === 'NETFLIX.COM')!.amount_minor).toBe(-1549);
    expect(r.rows.find((x) => x.description === 'REFUND ACME STORE')!.amount_minor).toBe(1549);
  });

  it('BUG: a European amount with one decimal ("12,5") is read as 125.00', () => {
    expect(parseAmount('12,5')).toBe(1250);
    expect(parseAmount('-12,5')).toBe(-1250);
  });
});

describe('dates', () => {
  it.each([
    ['2026-11-03', 'MDY', '2026-11-03'],
    ['2026/11/03', 'MDY', '2026-11-03'],
    ['11/03/2026', 'MDY', '2026-11-03'],
    ['11/3/26', 'MDY', '2026-11-03'],
    ['03/11/2026', 'DMY', '2026-11-03'],
    ['03.11.2026', 'DMY', '2026-11-03'],
    ['Dec 3, 2026', 'MON', '2026-12-03'],
    ['Sept 3, 2026', 'MON', '2026-09-03'],
    ['2026年11月3日', 'YMD', '2026-11-03'],
    ['2026-11-03 10:22:00', 'YMD', '2026-11-03'],
  ] as const)('%s (%s) -> %s', (s, order, want) => expect(parseDate(s, order)).toBe(want));

  it('rejects impossible dates', () => {
    for (const s of ['02/30/2026', '13/13/2026', '2026-02-29', '']) expect(parseDate(s, 'MDY'), s).toBeNull();
  });

  it('day-first is chosen when a first part is over 12', () => {
    const r = parseCsv('Date;Description;Amount\n25/11/2026;SPOTIFY;-11,99\n03/12/2026;SPOTIFY;-11,99\n');
    expect(r.rows.map((x) => x.date)).toEqual(['2026-11-25', '2026-12-03']);
  });

  it('asks for the date order when every value fits both and the file is not a US layout', () => {
    const r = parseCsv('Date;Description;Amount\n01/02/2026;GYM;-10,00\n01/03/2026;GYM;-10,00\n', { usLayout: false });
    expect(r.needsMapping).toBe(true);
    expect(r.reason).toBe('date_order');
  });

  it('BUG: a slash date with a time ("11/03/2026 10:22") is unreadable', () => {
    const r = parseCsv('Date,Description,Amount\n11/03/2026 10:22,NETFLIX.COM,-17.99\n12/03/2026 09:01,NETFLIX.COM,-17.99\n');
    expect(r.unread).toEqual([]);
    expect(r.rows.map((x) => x.date)).toEqual(['2026-11-03', '2026-12-03']);
  });
});

describe('CSV layouts and encodings', () => {
  it('Chase-style header: first date column, Description over Memo, negative charges', () => {
    const r = parseCsv('Transaction Date,Post Date,Description,Category,Type,Amount,Memo\n11/02/2026,11/03/2026,NETFLIX.COM,Entertainment,Sale,-17.99,note\n11/04/2026,11/04/2026,PAYMENT THANK YOU,,Payment,500.00,\n');
    expect(r.rows).toEqual([
      { date: '2026-11-02', description: 'NETFLIX.COM', amount_minor: -1799 },
      { date: '2026-11-04', description: 'PAYMENT THANK YOU', amount_minor: 50000 },
    ]);
  });

  it('Capital One-style debit and credit columns', () => {
    const r = parseCsv('Transaction Date,Posted Date,Card No.,Description,Category,Debit,Credit\n2026-11-02,2026-11-03,4417,SPOTIFY USA,Music,11.99,\n2026-11-05,2026-11-05,4417,CAPITAL ONE AUTOPAY,Payment,,250.00\n');
    expect(r.rows.map((x) => x.amount_minor)).toEqual([-1199, 25000]);
  });

  it('debit column holding negative numbers still counts as a charge', () => {
    const r = parseCsv('Date,Description,Withdrawals,Deposits\n11/02/2026,GYM,-40.00,\n11/03/2026,PAYROLL,,2000.00\n');
    expect(r.rows.map((x) => x.amount_minor)).toEqual([-4000, 200000]);
  });

  it('tab separator, quoted commas and doubled quotes', () => {
    const r = parseCsv('Date\tDescription\tAmount\n2026-11-01\t"ACME, ""PRO"" PLAN"\t-9.99\n');
    expect(r.rows).toEqual([{ date: '2026-11-01', description: 'ACME, "PRO" PLAN', amount_minor: -999 }]);
  });

  it('UTF-8 with BOM and Windows-1252 are decoded', () => {
    const bom = new Uint8Array([0xef, 0xbb, 0xbf, ...Buffer.from('Date,Description,Amount\n2026-11-01,CAFÉ,-1.00\n')]);
    expect(parseCsv(decodeBytes(bom)).rows[0].description).toBe('CAFÉ');
    const cp = new Uint8Array(Buffer.from('Date,Description,Amount\n2026-11-01,CAFÉ CRÈME,-1.00\n', 'latin1'));
    expect(parseCsv(decodeBytes(cp)).rows[0].description).toBe('CAFÉ CRÈME');
  });

  it('BUG: UTF-16LE with a BOM (Excel "Unicode text") is decoded as Windows-1252 garbage', () => {
    const buf = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Date\tDescription\tAmount\r\n2026-11-01\tNETFLIX.COM\t-17.99\r\n', 'utf16le')]);
    const r = parseCsv(decodeBytes(new Uint8Array(buf)));
    expect(r.needsMapping).toBe(false);
    expect(r.rows).toEqual([{ date: '2026-11-01', description: 'NETFLIX.COM', amount_minor: -1799 }]);
  });

  it('BUG: a quoted field with a line break splits the row into two unreadable rows', () => {
    const r = parseCsv('Date,Description,Amount\n2026-11-01,"ACME CLOUD\nREF 7781",-9.99\n2026-11-02,STARBUCKS,-5.00\n');
    expect(r.unread).toEqual([]);
    expect(r.rows).toHaveLength(2);
  });

  it('empty file and header-only file', () => {
    expect(parseCsv('').needsMapping).toBe(true);
    const h = parseCsv('Date,Description,Amount\n');
    expect(h.needsMapping).toBe(false);
    expect(h.rows).toEqual([]);
  });

  it('overlapping files: shared rows counted once, a repeat inside one file kept', () => {
    const a: StatementRow[] = [
      { date: '2026-11-01', description: 'COFFEE', amount_minor: -500 },
      { date: '2026-11-01', description: 'COFFEE', amount_minor: -500 },
      { date: '2026-11-02', description: 'GYM', amount_minor: -4000 },
    ];
    const b: StatementRow[] = [
      { date: '2026-11-01', description: 'coffee', amount_minor: -500 },
      { date: '2026-11-02', description: 'GYM', amount_minor: -4000 },
      { date: '2026-11-03', description: 'GYM', amount_minor: -4000 },
    ];
    expect(mergeRows([a, b])).toHaveLength(4);
  });
});

describe('descriptors', () => {
  it('Netflix descriptor variants land on one service', () => {
    const rows = [...monthly('NETFLIX.COM 866-579', 1799, 2026, 1, 6, 5), ...monthly('NETFLIX.COM LOS GATOS CA', 1799, 2026, 7, 6, 5)];
    const subs = find(rows).filter((s) => s.service_id === 'netflix');
    expect(subs).toHaveLength(1);
    expect(subs[0].charges).toHaveLength(12);
  });

  it('BUG: an unknown merchant whose descriptor alternates a short phone fragment and a city is split in two and missed', () => {
    const rows: StatementRow[] = Array.from({ length: 8 }, (_, i) => ({ date: addDays('2026-05-03', 30 * i), description: i % 2 ? 'ACME CLOUD 866-579 CA' : 'ACME CLOUD LOS GATOS CA', amount_minor: -499 }));
    expect(normalizeDescriptor('ACME CLOUD 866-579 CA')).toBe(normalizeDescriptor('ACME CLOUD LOS GATOS CA'));
    expect(find(rows).filter((s) => s.key.startsWith('ACME CLOUD'))).toHaveLength(1);
  });

  it('BUG: the purchase date inside a debit-card descriptor stays in the merchant key', () => {
    // Wells Fargo-style: "PURCHASE AUTHORIZED ON MM/DD <merchant> <ref> CARD nnnn". The key is what goes to the AI.
    expect(normalizeDescriptor('PURCHASE AUTHORIZED ON 03/04 MIDTOWN YOGA S386307551234567 CARD 4417')).toBe('MIDTOWN YOGA');
  });

  it('BUG: an unknown monthly merchant on a debit card with dated descriptors is never found', () => {
    const rows: StatementRow[] = monthly('', 8900, 2026, 1, 12, 4).map((r) => ({ ...r, description: `PURCHASE AUTHORIZED ON ${r.date.slice(5, 7)}/${r.date.slice(8)} MIDTOWN YOGA S38630755${r.date.slice(5, 7)}34567 CARD 4417` }));
    expect(find(rows).filter((s) => s.key.includes('MIDTOWN YOGA'))).toHaveLength(1);
  });

  it('BUG: the original amount in a foreign-currency descriptor stays in the merchant key', () => {
    expect(normalizeDescriptor('STUDIO PILATES LONDON GBP 12.00')).not.toMatch(/12\.00/);
  });
});

describe('cadences and flags', () => {
  it('monthly with a price rise merges into one series and flags the rise', () => {
    const subs = find([...monthly('NETFLIX.COM 866-579-7172 CA', 1549, 2026, 1, 6, 5), ...monthly('NETFLIX.COM 866-579-7172 CA', 1799, 2026, 7, 6, 5)]);
    const n = subs.filter((s) => s.service_id === 'netflix');
    expect(n).toHaveLength(1);
    expect(n[0].flags).toContainEqual({ kind: 'price_rise', from_minor: 1549, to_minor: 1799, date: '2026-07-05' });
    expect(n[0].monthly_minor).toBe(1799);
  });

  it('a new price seen only on the latest charge counts as a rise', () => {
    const subs = find([...monthly('ACME GYM', 4000, 2026, 1, 11, 10), { date: '2026-12-10', description: 'ACME GYM', amount_minor: -4500 }]);
    expect(subs).toHaveLength(1);
    expect(subs[0].latest_minor).toBe(4500);
    expect(subs[0].flags.some((f) => f.kind === 'price_rise')).toBe(true);
  });

  it('a price drop is not flagged as a rise', () => {
    const subs = find([...monthly('ACME GYM', 4500, 2026, 1, 6, 10), ...monthly('ACME GYM', 4000, 2026, 7, 6, 10)]);
    expect(subs).toHaveLength(1);
    expect(subs[0].flags.some((f) => f.kind === 'price_rise')).toBe(false);
  });

  it('a charge that stopped three months before the end is cancelled and inactive', () => {
    const subs = find(monthly('ACME CLOUD STORAGE', 999, 2026, 1, 9));
    expect(subs[0].active).toBe(false);
    expect(subs[0].flags).toContainEqual({ kind: 'cancelled', date: '2026-09-15' });
  });

  it('BUG: one missed monthly charge marks the subscription cancelled (spec: 1.5 periods past the expected date)', () => {
    // Last charge Oct 15, next expected Nov 15; the data ends Dec 13, before Nov 15 + 1.5 months.
    const subs = find(monthly('ACME CLOUD STORAGE', 999, 2026, 1, 10));
    expect(subs[0].active).toBe(true);
  });

  it('a $0 trial followed by full-price charges is flagged, and a recent start is "new"', () => {
    const subs = find([{ date: '2026-09-12', description: 'HULU 877-8244858 CA', amount_minor: 0 }, ...monthly('HULU 877-8244858 CA', 1899, 2026, 10, 3, 1)]);
    const h = subs.find((s) => s.service_id === 'hulu')!;
    expect(h.flags.map((f) => f.kind).sort()).toEqual(['new', 'trial']);
  });

  it('two Spotify accounts at once are flagged as a duplicate', () => {
    const subs = find([...monthly('SPOTIFY USA 877-778-1161 NY', 1199, 2026, 1, 12, 3), ...monthly('SPOTIFY P2A9C1F3E', 1699, 2026, 1, 12, 21)]);
    const s = subs.filter((x) => x.service_id === 'spotify');
    expect(s).toHaveLength(2);
    expect(s.every((x) => x.flags.some((f) => f.kind === 'duplicate'))).toBe(true);
  });

  it('a switch from one Spotify plan to another is one series, not a duplicate', () => {
    const subs = find([...monthly('SPOTIFY USA', 1999, 2026, 1, 6, 5), ...monthly('SPOTIFY USA', 1199, 2026, 7, 6, 5)]);
    expect(subs.filter((x) => x.service_id === 'spotify')).toHaveLength(1);
    expect(subs[0].flags.some((f) => f.kind === 'duplicate')).toBe(false);
  });

  it('Apple at two price points is two subscriptions without a duplicate flag', () => {
    const subs = find([...monthly('APPLE.COM/BILL 866-712-7753 CA', 299, 2026, 1, 12, 2), ...monthly('APPLE.COM/BILL 866-712-7753 CA', 999, 2026, 1, 12, 9)]);
    const a = subs.filter((s) => s.service_id === 'apple');
    expect(a.map((s) => s.latest_minor).sort((x, y) => x - y)).toEqual([299, 999]);
    expect(a.some((s) => s.flags.some((f) => f.kind === 'duplicate'))).toBe(false);
  });

  it('a single Amazon Prime charge is probably yearly', () => {
    const subs = find([{ date: '2026-03-04', description: 'Amazon Prime*2K4LM8QZ1 Amzn.com/bill WA', amount_minor: -13900 }]);
    const p = subs.find((s) => s.service_id === 'amazon_prime')!;
    expect(p.cadence).toBe('yearly');
    expect(p.flags.map((f) => f.kind)).toContain('probably_yearly');
    expect(p.monthly_minor).toBe(1158);
  });

  it('quarterly charges are quarterly', () => {
    const subs = find(every('ACME WATER DISTRICT', 8800, '2026-01-20', 91, 4));
    expect(subs.map((s) => s.cadence)).toEqual(['quarterly']);
  });

  it('BUG: a weekly charge becomes four monthly series flagged as duplicates', () => {
    const subs = find(every('FRESHBOX MEAL KIT', 6999, '2026-05-04', 7, 30));
    expect(subs.map((s) => s.cadence)).toEqual(['weekly']);
    expect(subs[0].monthly_minor).toBe(30329);
    expect(subs[0].flags.some((f) => f.kind === 'duplicate')).toBe(false);
  });

  it('BUG: an every-two-weeks charge becomes two monthly series flagged as duplicates', () => {
    const subs = find(every('HOUSE CLEANING CO', 12000, '2026-04-03', 14, 18));
    expect(subs.map((s) => s.cadence)).toEqual(['biweekly']);
  });

  it('BUG: amounts within 3% (a foreign-currency plan) are not one cluster, so three charges are missed', () => {
    const rows: StatementRow[] = [1123, 1131, 1119].map((a, i) => ({ date: addDays('2026-09-10', 30 * i), description: 'STUDIO GHIBLI FAN CLUB', amount_minor: -a }));
    expect(find(rows)).toHaveLength(1);
  });

  it('Zelle rent and Venmo are left out', () => {
    expect(find([...monthly('ZELLE TO LANDLORD RENT', 285000, 2026, 1, 12, 1), ...monthly('VENMO PAYMENT 1023', 4000, 2026, 1, 12, 10)])).toEqual([]);
  });

  it('weekly groceries at varying amounts raise no alarm', () => {
    const rows: StatementRow[] = Array.from({ length: 48 }, (_, i) => ({ date: addDays('2026-01-05', 7 * i), description: 'TRADER JOE S #8674 LOS ANGELES CA', amount_minor: -(6000 + ((i * 977) % 5000)) }));
    expect(find(rows)).toEqual([]);
  });

  it('BUG: a monthly warehouse-club grocery run at varying amounts is listed as a subscription', () => {
    const amts = [18734, 21290, 15402, 19911, 17320, 22105, 16550, 20012, 18800, 19340, 17777];
    const rows: StatementRow[] = amts.map((a, i) => ({ date: addDays('2026-01-07', 31 * i + (i % 3)), description: 'COSTCO WHSE #0479 ALHAMBRA CA', amount_minor: -a }));
    expect(find(rows)).toEqual([]);
  });

  it('BUG: "Rent the Runway" is dropped as a rent payment', () => {
    expect(find(monthly('RENT THE RUNWAY', 9400, 2026, 1, 12, 3))).toHaveLength(1);
  });

  it('refunds within 10 days are attached to the subscription', () => {
    const subs = find([...monthly('ACME GYM', 4000, 2026, 1, 12, 10), { date: '2026-06-14', description: 'ACME GYM', amount_minor: 4000 }]);
    expect(subs[0].refunds).toEqual([{ date: '2026-06-14', amount_minor: 4000, description: 'ACME GYM' }]);
  });

  it('50,000 rows parse and scan in under 3 seconds', () => {
    const lines = ['Date,Description,Amount'];
    for (let i = 0; i < 50_000; i++) lines.push(`${iso(2026, 1, 1 + Math.floor((i / 50_000) * 340))},MERCHANT ${i % 1500} STORE,-${(5 + ((i * 7919) % 9000) / 100).toFixed(2)}`);
    const t0 = performance.now();
    const p = parseCsv(lines.join('\n'));
    findSubscriptions(mergeRows([p.rows]), { lookup });
    expect(p.rows).toHaveLength(50_000);
    expect(performance.now() - t0).toBeLessThan(3000);
  });
});

describe('PDF text lines (app/src/lib/pdf.ts)', () => {
  it('reads MM/DD lines with the year from the closing date', () => {
    const rows = statementRowsFromPdf(['TEST DATA, NOT A REAL STATEMENT\nStatement closing date 12/03/2026\n11/05 NETFLIX.COM 17.99\n11/20 SHELL OIL 40.00\n12/01 SPOTIFY USA 11.99'], 'a.pdf');
    expect(rows.map((r) => [r.date, r.amount_minor])).toEqual([
      ['2026-11-05', -1799],
      ['2026-11-20', -4000],
      ['2026-12-01', -1199],
    ]);
  });

  it('BUG: an "Opening/Closing Date" range takes the opening date as the close and puts December in the year before', () => {
    const rows = statementRowsFromPdf(['TEST DATA, NOT A REAL STATEMENT\nOpening/Closing Date 11/04/26 - 12/03/26\n11/05 NETFLIX.COM 17.99\n11/20 SHELL OIL 40.00\n12/01 SPOTIFY USA 11.99'], 'a.pdf');
    expect(rows.map((r) => r.date)).toEqual(['2026-11-05', '2026-11-20', '2026-12-01']);
  });
});
