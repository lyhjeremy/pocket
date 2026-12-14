// Helpers for edge-trips.spec.ts: direct Worker calls, local rate seeding and layout checks.
// Rates are written into the test Worker's local D1 so no request ever goes to Frankfurter.
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, type Page, type APIRequestContext } from '@playwright/test';
import { computeShares, rateToString } from '../shared/src/index';

export const API_PORT = Number(process.env.E2E_API_PORT || 8788);
export const WEB_PORT = Number(process.env.E2E_WEB_PORT || 5174);
export const API = `http://127.0.0.1:${API_PORT}`;
export const WEB = `http://localhost:${WEB_PORT}/pocket/`;

// Invented cross rates: units per 1 USD. JPY 156.25 makes 1 JPY = 0.0064 USD exactly.
const PER_USD: Record<string, number> = { USD: 1, JPY: 156.25, EUR: 0.952, HKD: 7.8, KRW: 1450, GBP: 0.79, CNY: 7.25 };

function iso(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function localIso(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** The ECB working day used for a date: weekends fall back to Friday; "today" falls back one more day (before 16:00 CET). */
function workingDay(date: string, isToday: boolean): string {
  const d = new Date(`${date}T12:00:00Z`);
  if (isToday) d.setUTCDate(d.getUTCDate() - 1);
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6) d.setUTCDate(d.getUTCDate() - 1);
  return iso(d);
}

export const FIXED_DATE = '2026-11-03';

export function seedRates(): void {
  const now = new Date();
  const todayUtc = iso(now);
  const dates = new Set<string>([FIXED_DATE, '2026-11-02', todayUtc, localIso(now)]);
  for (let i = 1; i <= 10; i++) dates.add(iso(new Date(now.getTime() - i * 86400000)));
  for (let i = 1; i <= 2; i++) dates.add(iso(new Date(now.getTime() + i * 86400000)));
  const rows: string[] = [];
  for (const date of dates) {
    for (const base of Object.keys(PER_USD)) {
      const rates: Record<string, number> = {};
      for (const [c, v] of Object.entries(PER_USD)) rates[c] = c === base ? 1 : Number((v / PER_USD[base]).toPrecision(10));
      rows.push(`('${date}','${base}','${workingDay(date, date >= todayUtc)}','${JSON.stringify(rates)}','2099-01-01T00:00:00Z')`);
    }
  }
  const sql = `INSERT OR REPLACE INTO rates (date, base, rate_date, rates, fetched_at) VALUES ${rows.join(',\n')};`;
  // Every Playwright worker runs beforeAll; a marker inside the test database folder lets only the first one write each day.
  const marker = join(process.cwd(), 'worker', '.wrangler', `e2e-${API_PORT}`, `edge-trips-rates-${todayUtc}-${localIso(now)}`);
  if (existsSync(marker)) return;
  const dir = mkdtempSync(join(tmpdir(), 'edge-trips-'));
  const file = join(dir, 'rates.sql');
  writeFileSync(file, sql);
  for (let attempt = 0; ; attempt++) {
    try {
      execFileSync('npx', ['wrangler', 'd1', 'execute', 'pocket-test', '-c', 'wrangler.test.toml', '--local', '--persist-to', `.wrangler/e2e-${API_PORT}`, '--file', file], {
        cwd: join(process.cwd(), 'worker'),
        env: { ...process.env, WRANGLER_SEND_METRICS: 'false', CLOUDFLARE_API_TOKEN: '' },
        stdio: 'pipe',
      });
      writeFileSync(marker, 'ok');
      return;
    } catch (e) {
      if (attempt >= 8 || !/SQLITE_BUSY|locked/.test(String((e as { stderr?: Buffer }).stderr ?? e))) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500 + attempt * 500);
    }
  }
}

export interface ApiTrip {
  id: string;
  edit: string;
  view: string;
  members: { id: string; name: string }[];
  settle: string;
}

let n = 0;
export function memberIds(names: string[]): { id: string; name: string; aliases: string[] }[] {
  return names.map((name, i) => ({ id: `m${i}x${(n++ % 1000).toString()}`.slice(0, 12), name, aliases: [] }));
}

export async function apiCreateTrip(req: APIRequestContext, name: string, names: string[], settle = 'USD', def = settle, place = ''): Promise<ApiTrip> {
  const members = memberIds(names);
  const r = await req.post(`${API}/api/trips`, { data: { name, place, settle_currency: settle, default_currency: def, members } });
  expect(r.status(), await r.text()).toBe(201);
  const out = await r.json();
  return { id: out.id, edit: out.edit_key, view: out.view_key, members: members.map(({ id, name: nm }) => ({ id, name: nm })), settle };
}

export async function apiGet(req: APIRequestContext, t: ApiTrip, key = t.edit) {
  return req.get(`${API}/api/trips/${t.id}`, { headers: { authorization: `Bearer ${key}` } });
}

export async function ecb(req: APIRequestContext, date: string, from: string, to: string): Promise<{ rate: string; rate_date: string }> {
  const r = await req.get(`${API}/api/rates?date=${date}&base=${from}`);
  expect(r.ok()).toBeTruthy();
  const b = await r.json();
  return { rate: rateToString(b.rates[to]), rate_date: b.rate_date };
}

export interface ExpenseOpts {
  description?: string;
  payer: string;
  amount_minor: number;
  currency?: string;
  date?: string;
  rate?: string;
  rate_source?: 'ecb' | 'manual' | 'same';
  split_mode?: 'equal' | 'shares' | 'exact';
  split?: { member_id: string; weight?: number; amount_minor?: number }[];
  kind?: 'expense' | 'transfer';
  version?: number;
  override?: Record<string, unknown>;
}

/** Builds a body the Worker accepts, computing shares with the shared money code. */
export async function expenseBody(req: APIRequestContext, t: ApiTrip, o: ExpenseOpts) {
  const currency = o.currency ?? t.settle;
  const date = o.date ?? FIXED_DATE;
  let rate = o.rate ?? '1';
  let rate_date = date;
  let rate_source = o.rate_source ?? (currency === t.settle ? 'same' : 'ecb');
  if (rate_source === 'ecb') ({ rate, rate_date } = await ecb(req, date, currency, t.settle));
  const split_mode = o.split_mode ?? 'equal';
  const split = o.split ?? t.members.map((m) => ({ member_id: m.id, weight: 1 }));
  let shares = { settle_minor: 0, shares_minor: [] as { member_id: string; settle_minor: number }[] };
  try {
    shares = computeShares({ amount_minor: o.amount_minor, currency, settle_currency: t.settle, rate, split_mode, split, member_order: t.members.map((m) => m.id) });
  } catch {
    /* invalid on purpose; the Worker should reject it */
  }
  return {
    kind: o.kind ?? 'expense',
    date,
    description: o.description ?? 'Test cost',
    payer_id: o.payer,
    amount_minor: o.amount_minor,
    currency,
    rate,
    rate_date,
    rate_source,
    settle_minor: shares.settle_minor,
    split_mode,
    split,
    shares_minor: shares.shares_minor.length ? shares.shares_minor : [{ member_id: o.payer, settle_minor: 0 }],
    source: 'form',
    ...(o.version !== undefined ? { version: o.version } : {}),
    ...(o.override ?? {}),
  };
}

export async function apiAdd(req: APIRequestContext, t: ApiTrip, o: ExpenseOpts, key = t.edit) {
  const body = await expenseBody(req, t, o);
  return req.post(`${API}/api/trips/${t.id}/expenses`, { data: body, headers: { authorization: `Bearer ${key}` } });
}

/** Opens a trip in the page as if the link had been tapped, and answers "Which one are you?" ahead of time. */
export async function openTrip(page: Page, t: ApiTrip, opts: { kind?: 'edit' | 'view'; me?: string } = {}) {
  const kind = opts.kind ?? 'edit';
  if (opts.me) await page.addInitScript(([id, me]) => localStorage.setItem(`pocket.me.${id}`, me), [t.id, opts.me]);
  await page.goto(`#${kind === 'edit' ? 't' : 'v'}=${t.id}.${kind === 'edit' ? t.edit : t.view}`);
  await expect(page).toHaveURL(new RegExp(`#/trips/${t.id}$`));
}

/** Elements inside <main> whose box sticks out past the right edge of the viewport. */
export async function overflowing(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const w = document.documentElement.clientWidth;
    const out: string[] = [];
    for (const el of Array.from(document.querySelectorAll('main *'))) {
      const r = (el as HTMLElement).getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (r.right > w + 1 || r.left < -1) {
        const txt = ((el as HTMLElement).innerText || el.tagName).slice(0, 40).replace(/\s+/g, ' ');
        out.push(`${el.tagName.toLowerCase()}.${(el as HTMLElement).className}: ${txt} (${Math.round(r.left)}-${Math.round(r.right)} of ${w})`);
      }
    }
    return out;
  });
}
