// Helpers for edge-a11y.spec.ts: seed trips through the Worker API, open screens, run axe, measure layout.
import { expect, type Page, type APIRequestContext } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { mkdirSync } from 'node:fs';
import { computeShares, randomId } from '../shared/src/index.ts';

export const API = `http://127.0.0.1:${process.env.E2E_API_PORT || 8788}`;
export const SHOTS = '/private/tmp/claude-501/s/342200059027/scratchpad/edge-a11y';
mkdirSync(SHOTS, { recursive: true });

export type Lang = 'en' | 'zh-Hant' | 'zh-Hans';
export type Theme = 'light' | 'dark';

export interface SeedExpense {
  description: string;
  amount_minor: number;
  currency?: string;
  rate?: string; // for a currency the ECB does not publish (manual)
  payer?: number;
  only?: number[]; // member indexes in the split; default everyone
  date?: string;
  deleted?: boolean;
}

export interface Seeded {
  id: string;
  edit: string;
  view: string;
  members: { id: string; name: string }[];
  expenseIds: string[];
}

/** Creates a trip and its costs through the Worker. Only same-currency or manual-rate currencies, so the Worker never fetches ECB rates. */
export async function seedTrip(
  request: APIRequestContext,
  o: { name: string; place?: string; settle?: string; names: string[]; expenses?: SeedExpense[] },
): Promise<Seeded> {
  const settle = o.settle ?? 'USD';
  const members = o.names.map((name) => ({ id: randomId(8), name, aliases: [] as string[] }));
  const r = await request.post(`${API}/api/trips`, {
    data: { name: o.name, place: o.place ?? '', settle_currency: settle, default_currency: settle, members },
  });
  expect(r.ok(), await r.text()).toBeTruthy();
  const t = (await r.json()) as { id: string; edit_key: string; view_key: string };
  const ids: string[] = [];
  for (const e of o.expenses ?? []) {
    const currency = e.currency ?? settle;
    const same = currency === settle;
    const rate = same ? '1' : e.rate!;
    const split = (e.only ?? members.map((_, i) => i)).map((i) => ({ member_id: members[i].id, weight: 1 }));
    const sh = computeShares({ amount_minor: e.amount_minor, currency, settle_currency: settle, rate, split_mode: 'equal', split, member_order: members.map((m) => m.id) });
    const date = e.date ?? '2026-11-20';
    const x = await request.post(`${API}/api/trips/${t.id}/expenses`, {
      headers: { authorization: `Bearer ${t.edit_key}` },
      data: {
        kind: 'expense', date, description: e.description, payer_id: members[e.payer ?? 0].id, amount_minor: e.amount_minor, currency, rate, rate_date: date,
        rate_source: same ? 'same' : 'manual', rate_entered_by: same ? undefined : members[0].name, settle_minor: sh.settle_minor, split_mode: 'equal', split,
        shares_minor: sh.shares_minor, source: 'form',
      },
    });
    expect(x.ok(), await x.text()).toBeTruthy();
    const eid = ((await x.json()) as { id: string }).id;
    ids.push(eid);
    if (e.deleted) {
      const d = await request.delete(`${API}/api/trips/${t.id}/expenses/${eid}`, { headers: { authorization: `Bearer ${t.edit_key}` } });
      expect(d.ok()).toBeTruthy();
    }
  }
  return { id: t.id, edit: t.edit_key, view: t.view_key, members: members.map(({ id, name }) => ({ id, name })), expenseIds: ids };
}

/** Saves the trip on this device (and who I am) before the page loads. */
export async function remember(page: Page, s: Seeded, o: { lang?: Lang; me?: number; kind?: 'edit' | 'view'; name?: string } = {}) {
  await page.addInitScript(
    ([id, key, kind, name, me, lang, viewKey]) => {
      localStorage.setItem('pocket.trips', JSON.stringify([{ id, key, kind, name, opened_at: new Date().toISOString() }]));
      if (me) localStorage.setItem(`pocket.me.${id}`, me);
      if (lang) localStorage.setItem('pocket.lang', lang);
      sessionStorage.setItem(`pocket.view.${id}`, viewKey);
    },
    [s.id, o.kind === 'view' ? s.view : s.edit, o.kind ?? 'edit', o.name ?? '', o.me === undefined ? s.members[0].id : o.me < 0 ? '' : s.members[o.me].id, o.lang ?? '', s.view] as const,
  );
}

export async function useLang(page: Page, lang: Lang) {
  await page.addInitScript((l) => localStorage.setItem('pocket.lang', l), lang);
}

/** Theme through prefers-color-scheme (the app has no switch; data-theme is covered separately). */
export async function useTheme(page: Page, theme: Theme) {
  await page.emulateMedia({ colorScheme: theme });
}

export async function axe(page: Page) {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']).analyze();
  return r.violations.map((v) => ({
    id: v.id,
    impact: v.impact,
    help: v.help,
    nodes: v.nodes.map((n) => `${n.target.join(' ')} :: ${(n.failureSummary ?? '').replace(/\s+/g, ' ').slice(0, 220)}`),
  }));
}

/** Color contrast with the paper grain images switched off, since axe skips text over background images. */
export async function axeContrast(page: Page) {
  const tag = await page.addStyleTag({ content: '*, *::before, *::after { background-image: none !important; } .bar, .ledger, .bottom-tabs { filter: none !important; }' });
  const r = await new AxeBuilder({ page }).withRules(['color-contrast', 'link-in-text-block']).analyze();
  await tag.evaluate((el) => el.remove());
  return r.violations.flatMap((v) => v.nodes.map((n) => `${v.id} ${n.target.join(' ')} :: ${(n.failureSummary ?? '').replace(/\s+/g, ' ').replace('Fix any of the following: ', '').slice(0, 200)} "${(n.html ?? '').replace(/\s+/g, ' ').slice(0, 60)}"`));
}

/** Pixels the page is wider than the viewport (0 means no sideways scroll), plus the widest offenders. */
export async function overflow(page: Page) {
  return page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const extra = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - vw;
    const wide: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>('main *, header *, nav *, footer *')) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || getComputedStyle(el).position === 'fixed') continue;
      // Skip things inside a scroller that is meant to scroll.
      let p = el.parentElement;
      let scrolls = false;
      while (p) {
        const ox = getComputedStyle(p).overflowX;
        if (ox === 'auto' || ox === 'scroll' || ox === 'hidden' || ox === 'clip') { if (p !== document.body && p !== document.documentElement) { scrolls = true; break; } }
        p = p.parentElement;
      }
      if (!scrolls && (r.right > vw + 1 || r.left < -1)) wide.push(`${el.tagName.toLowerCase()}.${el.className}`.slice(0, 80) + ` [${Math.round(r.left)}..${Math.round(r.right)}] "${(el.textContent ?? '').trim().slice(0, 40)}"`);
    }
    return { extra, wide: wide.slice(0, 8) };
  });
}

/** Elements whose own text is clipped by overflow hidden or ellipsis. */
export async function clipped(page: Page) {
  return page.evaluate(() => {
    const out: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>('main *, header *, nav *')) {
      if (!el.childNodes.length || ![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim())) continue;
      const cs = getComputedStyle(el);
      if ((cs.overflowX === 'hidden' || cs.overflowX === 'clip' || cs.textOverflow === 'ellipsis') && el.scrollWidth > el.clientWidth + 1) out.push(`${el.tagName.toLowerCase()}.${el.className} "${el.textContent!.trim().slice(0, 40)}"`);
    }
    return out;
  });
}

export async function shot(page: Page, name: string, full = true) {
  const path = `${SHOTS}/${name}.png`;
  await page.screenshot({ path, fullPage: full });
  return path;
}

/** Text nodes inside main that still read as English on a Chinese screen (three or more Latin letters in a row, minus known names). */
export async function englishLeft(page: Page, allow: RegExp) {
  return page.evaluate((src) => {
    const re = new RegExp(src, 'g');
    const out: string[] = [];
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let n: Node | null;
    while ((n = walk.nextNode())) {
      const p = n.parentElement!;
      if (p.closest('script,style,noscript,option,[translate=no],pre,textarea')) continue;
      const s = (n.textContent ?? '').replace(re, '');
      if (/[A-Za-z]{3,}/.test(s)) out.push(s.trim().slice(0, 60));
    }
    for (const el of document.querySelectorAll('[aria-label],[placeholder],[title]')) {
      for (const a of ['aria-label', 'placeholder', 'title']) {
        const v = el.getAttribute(a);
        if (v && /[A-Za-z]{3,}/.test(v.replace(re, ''))) out.push(`@${a}=${v.slice(0, 60)}`);
      }
    }
    return out;
  }, allow.source);
}

/** Tabs through the page and returns, for each stop, a short description and whether a focus indicator is visible. */
export async function tabStops(page: Page, max = 60) {
  const stops: { el: string; visible: boolean; rect: { top: number; bottom: number }; obscured: boolean }[] = [];
  for (let i = 0; i < max; i++) {
    await page.keyboard.press('Tab');
    const s = await page.evaluate(() => {
      const a = document.activeElement as HTMLElement | null;
      if (!a || a === document.body) return null;
      const cs = getComputedStyle(a);
      const outline = cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0;
      const ring = (cs.boxShadow !== 'none' && /0px 0px 0px [1-9]/.test(cs.boxShadow)) || (a as HTMLInputElement).type === 'date'; // date fields highlight the focused segment natively
      const r = a.getBoundingClientRect();
      const tabs = document.querySelector('.bottom-tabs') as HTMLElement | null;
      const tr = tabs && getComputedStyle(tabs).display !== 'none' ? tabs.getBoundingClientRect() : null;
      const bar = document.querySelector('header.bar') as HTMLElement | null;
      const br = bar?.getBoundingClientRect();
      const inTabs = !!a.closest('.bottom-tabs');
      const inBar = !!a.closest('header.bar');
      const obscured = (!inTabs && !!tr && r.bottom > tr.top + 4 && r.top < tr.bottom) || (!inBar && !!br && r.top < br.bottom - 4 && r.bottom > 0);
      const label = (a.getAttribute('aria-label') || a.textContent || (a as HTMLInputElement).value || a.id || '').trim().replace(/\s+/g, ' ').slice(0, 40);
      const tiny = r.width <= 2 || r.height <= 2;
      return { el: `${a.tagName.toLowerCase()}${a.className ? '.' + String(a.className).split(' ')[0] : ''} "${label}"`, visible: (outline || ring) && !tiny, rect: { top: r.top, bottom: r.bottom }, obscured };
    });
    if (!s) break;
    if (stops.length && stops[0].el === s.el && i > 2) break;
    stops.push(s);
  }
  return stops;
}
