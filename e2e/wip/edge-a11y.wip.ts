// Unfinished: the agent writing this stopped mid-rewrite. Not run (the file name does not end in .spec.ts). Its BUG tests are listed as known gaps in handoff.md.
// Accessibility, translation and responsive-layout checks across every Pocket screen.
// Tests named "BUG: ..." fail on purpose: each one pins a real problem and passes once it is fixed.
import { test, expect, type Page, type TestInfo } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { axe, axeContrast, overflow, shot, useTheme, useLang, englishLeft, tabStops, remember, type Lang, type Theme } from './edge-a11y-helpers';
import { SCREENS, seedStandard, prepare, nav } from './edge-a11y-screens';

// Traces off: other suites share test-results/, and their cleanup has deleted our trace files mid-run.
test.use({ navigationTimeout: 15_000, actionTimeout: 10_000, trace: 'off' });

const only = (info: TestInfo, ...names: string[]) => test.skip(!names.includes(info.project.name), `runs on ${names.join(', ')} only`);
const DESK = 'chromium-desktop';
const PHONE = 'chromium-390';
const IPHONE = 'webkit-390';

// Problems that have their own BUG test below, so the per-screen axe sweep stays green for everything else.
const KNOWN = (line: string) =>
  /^color-contrast .*tag--pear/.test(line) || // BUG: pear tag contrast in dark
  /^landmark-unique .*sheet--pear/.test(line) || // BUG: duplicate region name on Subscriptions
  /^target-size .*#\/(privacy|terms|about)/.test(line) || // BUG: small link targets in Chinese
  /^target-size \.small /.test(line); // same BUG: Paperwork source links

const flat = (v: Awaited<ReturnType<typeof axe>>) => v.flatMap((x) => x.nodes.map((n) => `${x.id} ${n}`));

// ---------------------------------------------------------------------------------------------
// 1. axe on every screen, light and dark, on all three projects (desktop Chrome, Pixel, iPhone).
// ---------------------------------------------------------------------------------------------
test.describe('axe sweep', () => {
  for (const theme of ['light', 'dark'] as Theme[]) {
    for (const s of SCREENS) {
      test(`axe: ${s.name} (${theme}) has no violations beyond the BUG tests`, async ({ page, request }, info) => {
        const trip = await seedStandard(request);
        await prepare(page, trip, 'en');
        await useTheme(page, theme);
        await s.open(page, { trip });
        const all = [...flat(await axe(page)), ...(await axeContrast(page))];
        const rest = all.filter((l) => !KNOWN(l));
        if (rest.length) await shot(page, `axe-${info.project.name}-${theme}-${s.name}`);
        expect(rest).toEqual([]);
      });
    }
  }

  for (const lang of ['zh-Hant', 'zh-Hans'] as Lang[]) {
    test(`axe: every screen in ${lang} (light) has no violations beyond the BUG tests`, async ({ page, request }, info) => {
      only(info, PHONE);
      test.setTimeout(240_000);
      const trip = await seedStandard(request);
      await prepare(page, trip, lang);
      const bad: string[] = [];
      for (const s of SCREENS) {
        await s.open(page, { trip });
        for (const l of [...flat(await axe(page)), ...(await axeContrast(page))]) if (!KNOWN(l)) bad.push(`${s.name}: ${l}`);
      }
      expect(bad).toEqual([]);
    });
  }

  test('BUG: "Trial ended" and "New" tags are 3.5:1 in dark mode (Subscriptions)', async ({ page }, info) => {
    only(info, PHONE);
    await useTheme(page, 'dark');
    await nav(page, '#/subs');
    await page.getByRole('button', { name: 'Try a sample statement' }).click();
    await expect(page.locator('.tag--pear').first()).toBeVisible();
    const cc = (await axeContrast(page)).filter((l) => l.includes('tag--pear'));
    if (cc.length) await shot(page, 'bug-dark-pear-tag-contrast', false);
    expect(cc).toEqual([]);
  });

  test('BUG: the summary card and the list share one region name on Subscriptions', async ({ page }, info) => {
    only(info, PHONE);
    await nav(page, '#/subs');
    await page.getByRole('button', { name: 'Try a sample statement' }).click();
    await expect(page.locator('details.sub').first()).toBeVisible();
    const names = await page.locator('main section[aria-label]').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
    expect(new Set(names).size, `region names: ${names.join(' | ')}`).toBe(names.length);
  });

  test('BUG: footer links and Paperwork source links are under 24 px targets in Chinese (WCAG 2.5.8)', async ({ page }, info) => {
    only(info, PHONE);
    await useLang(page, 'zh-Hant');
    await nav(page, '#/paper');
    await page.locator('main .row .linkbtn').first().click();
    await page.locator('main .btn--primary').click();
    await expect(page.locator('.facts')).toBeVisible();
    const lines = flat(await axe(page)).filter((l) => l.startsWith('target-size'));
    if (lines.length) await shot(page, 'bug-target-size-zh-Hant');
    expect(lines).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------
// 2. Structure: headings, landmarks, labels, images, titles.
// ---------------------------------------------------------------------------------------------
test.describe('structure', () => {
  test('every screen has one h1, no skipped heading levels, and main/nav/header landmarks', async ({ page, request }, info) => {
    only(info, DESK);
    test.setTimeout(180_000);
    const trip = await seedStandard(request);
    await prepare(page, trip, 'en');
    const bad: string[] = [];
    for (const s of SCREENS) {
      await s.open(page, { trip });
      const r = await page.evaluate(() => {
        const hs = [...document.querySelectorAll('h1,h2,h3,h4,h5,h6')].map((h) => Number(h.tagName[1]));
        const skips = hs.filter((h, i) => i > 0 && h > hs[i - 1] + 1);
        return { h1: hs.filter((h) => h === 1).length, skips, main: document.querySelectorAll('main').length, nav: document.querySelectorAll('nav').length, header: document.querySelectorAll('header').length };
      });
      if (r.h1 !== 1 || r.skips.length || r.main !== 1 || r.nav < 1 || r.header !== 1) bad.push(`${s.name}: ${JSON.stringify(r)}`);
    }
    expect(bad).toEqual([]);
  });

  test('every SVG is hidden from assistive tech or has a name, and every form control has a label', async ({ page, request }, info) => {
    only(info, DESK);
    test.setTimeout(180_000);
    const trip = await seedStandard(request);
    await prepare(page, trip, 'en');
    const bad: string[] = [];
    for (const s of SCREENS) {
      await s.open(page, { trip });
      const r = await page.evaluate(() => {
        const out: string[] = [];
        for (const svg of document.querySelectorAll('svg')) if (svg.getAttribute('aria-hidden') !== 'true' && !svg.getAttribute('aria-label') && !svg.querySelector('title')) out.push('svg without name');
        for (const img of document.querySelectorAll('img')) if (!img.hasAttribute('alt')) out.push('img without alt');
        for (const el of document.querySelectorAll<HTMLInputElement>('input, select, textarea')) {
          if (el.hidden || el.type === 'file' || el.type === 'hidden') continue;
          const named = (el.labels && el.labels.length > 0) || el.getAttribute('aria-label') || el.getAttribute('aria-labelledby');
          if (!named) out.push(`unlabeled ${el.tagName} #${el.id}`);
        }
        return out;
      });
      for (const x of r) bad.push(`${s.name}: ${x}`);
    }
    expect(bad).toEqual([]);
  });

  test('BUG: the page title is "Pocket" on every screen (WCAG 2.4.2)', async ({ page, request }, info) => {
    only(info, DESK);
    const trip = await seedStandard(request);
    await prepare(page, trip, 'en');
    const titles = new Set<string>();
    for (const s of SCREENS.filter((x) => ['home', 'ledger', 'settle', 'subs', 'paper', 'privacy'].includes(x.name))) {
      await s.open(page, { trip });
      titles.add(await page.title());
    }
    expect([...titles], 'distinct document titles across six screens').toHaveLength(6);
  });

  test('BUG: Trip menu has two inputs both labelled "Trip name" (rename and delete-confirm)', async ({ page, request }, info) => {
    only(info, DESK);
    const trip = await seedStandard(request);
    await prepare(page, trip, 'en');
    await nav(page, `#/trips/${trip.id}/menu`);
    await expect(page.getByLabel('Trip name', { exact: true })).toHaveCount(1);
  });

  test('BUG: the expense list on the trip screen is a region named "Add a cost"', async ({ page, request }, info) => {
    only(info, DESK);
    const trip = await seedStandard(request);
    await prepare(page, trip, 'en');
    await nav(page, `#/trips/${trip.id}`);
    await expect(page.locator('.bal').first()).toBeVisible();
    await expect(page.getByRole('region', { name: 'Add a cost' })).toHaveCount(0);
  });

  test('BUG: an unknown route silently shows Home with no "page not found" message', async ({ page }, info) => {
    only(info, DESK);
    await nav(page, '#/no-such-page');
    await expect(page.locator('main h1')).toBeVisible();
    await expect(page.locator('main')).toContainText(/not found|no longer exists|找不到|不存在/i, { timeout: 2000 });
  });

  test('BUG: a missing expense shows a bare notice with no heading or way back', async ({ page, request }, info) => {
    only(info, DESK);
    const trip = await seedStandard(request);
    await prepare(page, trip, 'en');
    await nav(page, `#/trips/${trip.id}/e/zzzzzzzzzzzzzzzz`);
    await expect(page.locator('main .notice')).toBeVisible();
    await expect.soft(page.locator('main h1')).toHaveCount(1, { timeout: 1000 });
    await expect.soft(page.locator('main a.back')).toHaveCount(1, { timeout: 1000 });
  });
});

// ---------------------------------------------------------------------------------------------
// 3. Keyboard: tasks without a mouse, focus visibility and order.
// ---------------------------------------------------------------------------------------------
async function tabTo(page: Page, css: string, max = 60) {
  for (let i = 0; i < max; i++) {
    await page.keyboard.press('Tab');
    if (await page.evaluate((c) => !!document.activeElement?.matches(c), css)) return;
  }
  throw new Error(`Tab never reached ${css}`);
}

const focusedIsBody = (page: Page) => page.evaluate(() => document.activeElement === document.body || document.activeElement === null);

test.describe('keyboard', () => {
  test('keyboard only: create a trip, pick who I am, add a cost with the form, settle up', async ({ page }, info) => {
    only(info, DESK, PHONE);
    await nav(page, '#/trips/new');
    await tabTo(page, '#tn');
    await page.keyboard.type('Keys only');
    await tabTo(page, 'input[aria-label="Name 1"]');
    await page.keyboard.type('Kim');
    await page.keyboard.press('Tab');
    await page.keyboard.type('Lee');
    await tabTo(page, 'button[type=submit]');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: 'Share Keys only' })).toBeVisible();
    await tabTo(page, 'a.btn--primary');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: 'Which one are you?' })).toBeVisible();
    await tabTo(page, 'button.choice');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: 'Keys only' })).toBeVisible();

    await tabTo(page, 'a[href$="/add"]');
    await page.keyboard.press('Enter');
    await tabTo(page, '[role=tab]:nth-child(3)');
    await page.keyboard.press('Enter');
    await tabTo(page, '#xd');
    await page.keyboard.type('Bus tickets');
    await tabTo(page, '#xa');
    await page.keyboard.type('24');
    await tabTo(page, 'button[type=submit]');
    await page.keyboard.press('Enter');
    await expect(page.getByText('Bus tickets')).toBeVisible();

    await tabTo(page, 'a[href$="/settle"]');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: 'Settle up' })).toBeVisible();
    await tabTo(page, 'button.btn--small');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: 'All settled.' })).toBeVisible();
  });

  test('details rows on Subscriptions open and close with Enter', async ({ page }, info) => {
    only(info, DESK);
    await nav(page, '#/subs');
    await page.getByRole('button', { name: 'Try a sample statement' }).click();
    await expect(page.locator('details.sub').first()).toBeVisible();
    await page.locator('details.sub summary').first().focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('details.sub').first()).toHaveAttribute('open', '');
    await page.keyboard.press('Enter');
    await expect(page.locator('details.sub').first()).not.toHaveAttribute('open', '');
  });

  for (const theme of ['light', 'dark'] as Theme[]) {
    test(`focus is visible on every tab stop (${theme})`, async ({ page, request }, info) => {
      only(info, DESK, PHONE);
      test.setTimeout(180_000);
      const trip = await seedStandard(request);
      await prepare(page, trip, 'en');
      await useTheme(page, theme);
      const bad: string[] = [];
      for (const s of SCREENS.filter((x) => ['home', 'new-trip', 'ledger', 'add-form', 'detail', 'settle', 'menu', 'subs', 'paper-check', 'paper-answer-scam'].includes(x.name))) {
        await s.open(page, { trip });
        await page.evaluate(() => { (document.activeElement as HTMLElement | null)?.blur(); window.scrollTo(0, 0); });
        // The skip link is its own BUG test; leave it out here.
        const stops = (await tabStops(page, 45)).filter((x) => !/Skip to content/.test(x.el));
        for (const x of stops) if (!x.visible) bad.push(`${s.name}: ${x.el}`);
      }
      expect(bad).toEqual([]);
    });
  }

  test('BUG: the skip link stays invisible when it has focus, and is English in Chinese', async ({ page }, info) => {
    only(info, DESK, PHONE);
    await useLang(page, 'zh-Hant');
    await nav(page, '#/paper');
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press('Tab');
    const a = page.locator(':focus');
    await expect(a).toHaveAttribute('href', '#main');
    const box = await a.boundingBox();
    expect.soft(!!box && box.width > 8 && box.height > 8, `skip link box ${JSON.stringify(box)}`).toBe(true);
    expect.soft(await a.textContent()).not.toBe('Skip to content');
  });

  test('BUG: focused controls end up under the sticky bottom tab bar on phones (WCAG 2.4.11)', async ({ page, request }, info) => {
    only(info, PHONE);
    const trip = await seedStandard(request, 'long');
    await prepare(page, trip, 'en');
    await nav(page, `#/trips/${trip.id}/menu`);
    await expect(page.locator('#mn')).toBeVisible();
    const hidden: string[] = [];
    for (let i = 0; i < 30; i++) {
      const [st] = await tabStops(page, 1);
      if (!st) break;
      if (st.obscured && !/Skip to content/.test(st.el)) {
        if (!hidden.length) await shot(page, 'bug-focus-under-bottom-tabs', false);
        hidden.push(st.el);
      }
    }
    expect(hidden).toEqual([]);
  });

  test('BUG: after a route change focus is dropped and nothing announces the new screen', async ({ page, request }, info) => {
    only(info, DESK);
    const trip = await seedStandard(request);
    await prepare(page, trip, 'en');
    await nav(page, `#/trips/${trip.id}`);
    await expect(page.locator('.bal').first()).toBeVisible();
    await tabTo(page, 'a[href$="/settle"]');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: 'Settle up' })).toBeVisible();
    const where = await page.evaluate(() => document.activeElement?.tagName ?? 'none');
    expect(where, 'focus after opening Settle up').toMatch(/^(H1|MAIN)$/);
  });

  test('BUG: "Mark paid" drops focus to <body> when its row goes away', async ({ page, request }, info) => {
    only(info, DESK);
    const trip = await seedStandard(request);
    await prepare(page, trip, 'en');
    await nav(page, `#/trips/${trip.id}/settle`);
    await expect(page.locator('button.btn--small').first()).toBeVisible();
    const before = await page.locator('button.btn--small').count();
    await tabTo(page, 'button.btn--small');
    await page.keyboard.press('Enter');
    await expect(page.locator('button.btn--small')).toHaveCount(before - 1);
    expect(await focusedIsBody(page)).toBe(false);
  });

  test('BUG: "add a cost" tabs are role=tab with no tabpanel and no arrow-key support', async ({ page, request }, info) => {
    only(info, DESK);
    const trip = await seedStandard(request);
    await prepare(page, trip, 'en');
    await nav(page, `#/trips/${trip.id}/add`);
    await expect.soft(page.getByRole('tabpanel'), 'a tabpanel for the selected tab').toHaveCount(1, { timeout: 1000 });
    await page.getByRole('tab', { name: 'Say what happened' }).focus();
    await page.keyboard.press('ArrowRight');
    await expect.soft(page.getByRole('tab', { name: 'Photo of a receipt' })).toBeFocused({ timeout: 1000 });
  });

  test('BUG: Save on the cost form stays disabled with no message saying what is missing', async ({ page, request }, info) => {
    only(info, DESK);
    const trip = await seedStandard(request);
    await prepare(page, trip, 'en');
    await nav(page, `#/trips/${trip.id}/add`);
    await page.getByRole('tab', { name: 'Fill in myself' }).click();
    await page.getByLabel('What for').fill('Snacks');
    // No amount yet: the button is disabled, so "Type an amount above zero." can never appear.
    await page.getByLabel('What for').press('Enter');
    const told = await page.getByText('Type an amount above zero.').isVisible();
    const enabled = await page.getByRole('button', { name: 'Save' }).isEnabled();
    expect(told || enabled, 'some way to learn why Save does nothing').toBe(true);
  });

  test('BUG: the missing trip name error is not announced and focus does not move to the field', async ({ page }, info) => {
    only(info, DESK);
    await nav(page, '#/trips/new');
    await page.getByLabel('Name 1').fill('A');
    await page.getByLabel('Name 2').fill('B');
    await page.getByRole('button', { name: 'Create trip' }).click();
    const err = page.getByText('Give the trip a name.');
    await expect(err).toBeVisible();
    const announced = (await err.getAttribute('role')) === 'alert' || (await page.locator('#tn').evaluate((e) => e === document.activeElement));
    expect(announced).toBe(true);
  });

  test('missing people error is announced with role=alert', async ({ page }, info) => {
    only(info, DESK);
    await nav(page, '#/trips/new');
    await page.getByLabel('Trip name').fill('Solo');
    await page.getByRole('button', { name: 'Create trip' }).click();
    await expect(page.getByRole('alert')).toHaveText('Add at least two people.');
  });

  test('no modal dialogs exist to trap focus (Dialog in bits.tsx is unused); Escape changes nothing', async ({ page, request }, info) => {
    only(info, DESK);
    const trip = await seedStandard(request);
    await prepare(page, trip, 'en');
    for (const h of [`#/trips/${trip.id}/menu`, `#/trips/${trip.id}/e/${trip.expenseIds[0]}`, '#/paper']) {
      await nav(page, h);
      await expect(page.locator('main h1')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.locator('dialog[open]')).toHaveCount(0);
      await expect(page.locator('main h1')).toBeVisible();
    }
  });
});

// ---------------------------------------------------------------------------------------------
// 4. Live regions, language attribute, motion, themes.
// ---------------------------------------------------------------------------------------------
test.describe('live regions, lang, motion, theme', () => {
  test('html lang follows the language switch', async ({ page }, info) => {
    only(info, DESK, IPHONE);
    await nav(page, '#/');
    for (const l of ['zh-Hant', 'zh-Hans', 'en']) {
      await page.locator('select.lang').selectOption(l);
      await expect(page.locator('html')).toHaveAttribute('lang', l);
    }
  });

  test('BUG: "Copied" toast on Settle up is not announced (its live region is created along with the text)', async ({ page, request }, info) => {
    only(info, DESK);
    const trip = await seedStandard(request);
    await prepare(page, trip, 'en');
    await nav(page, `#/trips/${trip.id}/settle`);
    await expect(page.getByRole('button', { name: 'Copy summary' })).toBeVisible();
    // A status region has to be in the page before its text changes for screen readers to read it.
    expect(await page.locator('[role=status], [aria-live]').count(), 'live regions present before the toast').toBeGreaterThan(0);
  });

  test('BUG: Paperwork answer in Chinese keeps the scam warning in the interface language and has no lang attribute', async ({ page }, info) => {
    only(info, DESK);
    await nav(page, '#/paper');
    await page.getByRole('button', { name: 'Toll text' }).click();
    await page.getByLabel('Answer in').selectOption('zh-Hant');
    await page.getByRole('button', { name: 'Explain it' }).click();
    await expect(page.locator('.verdict')).toBeVisible();
    await expect(page.getByText('如果你認為這是詐騙', { exact: false })).toBeVisible();
    await shot(page, 'bug-paper-answer-mixed-language');
    const langs = await page.locator('main [lang]').evaluateAll((els) => els.map((e) => e.getAttribute('lang')));
    expect.soft(langs, 'elements marked lang="zh-Hant" in the answer').toContain('zh-Hant');
    await expect.soft(page.locator('.verdict h2')).toContainText('詐騙', { timeout: 1000 });
  });

  test('prefers-reduced-motion stops the skeleton pulse and button transitions', async ({ page, request }, info) => {
    only(info, DESK, IPHONE);
    const trip = await seedStandard(request);
    await prepare(page, trip, 'en');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.route(`**/api/trips/${trip.id}`, async (r) => { await new Promise((ok) => setTimeout(ok, 1500)); await r.continue(); });
    await nav(page, `#/trips/${trip.id}`);
    const skel = page.locator('.skel').first();
    await expect(skel).toBeVisible();
    const anim = await skel.evaluate((e) => { const cs = getComputedStyle(e); return { name: cs.animationName, dur: parseFloat(cs.animationDuration) }; });
    expect(anim.name === 'none' || anim.dur <= 0.001, JSON.stringify(anim)).toBe(true);
    await expect(page.locator('.bal').first()).toBeVisible();
    const tr = await page.locator('.btn').first().evaluate((e) => Math.max(...getComputedStyle(e).transitionDuration.split(',').map(parseFloat)));
    expect(tr).toBeLessThanOrEqual(0.001);
  });

  test('data-theme="dark" on a light system and data-theme="light" on a dark system both win', async ({ page }, info) => {
    only(info, DESK, IPHONE);
    await nav(page, '#/');
    const bg = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--color-paper').trim());
    await useTheme(page, 'light');
    const light = await bg();
    await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
    const forcedDark = await bg();
    await useTheme(page, 'dark');
    await page.evaluate(() => document.documentElement.removeAttribute('data-theme'));
    const systemDark = await bg();
    await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'));
    const forcedLight = await bg();
    expect(forcedDark).toBe(systemDark);
    expect(forcedLight).toBe(light);
    expect(light).not.toBe(systemDark);
  });

  test('data-theme="dark" passes contrast on the ledger, settle, menu and the scam answer', async ({ page, request }, info) => {
    only(info, DESK);
    const trip = await seedStandard(request);
    await prepare(page, trip, 'en');
    await page.addInitScript(() => document.documentElement.setAttribute('data-theme', 'dark'));
    const bad: string[] = [];
    for (const s of SCREENS.filter((x) => ['ledger', 'settle', 'paper-answer-scam', 'menu'].includes(x.name))) {
      await s.open(page, { trip });
      for (const l of await axeContrast(page)) if (!KNOWN(l)) bad.push(`${s.name}: ${l}`);
    }
    expect(bad).toEqual([]);
  });

  test('BUG: dark mode can flash white: index.html has no color-scheme meta and a light-only theme-color', async ({ page }, info) => {
    only(info, DESK);
    const html = readFileSync(new URL('../app/index.html', import.meta.url), 'utf8');
    expect.soft(html, 'meta name=color-scheme').toMatch(/<meta name="color-scheme" content="light dark"/);
    expect.soft(html, 'theme-color for dark').toMatch(/theme-color"[^>]*prefers-color-scheme: dark/);
    // The first paint before any stylesheet or script has loaded, on a dark system.
    await useTheme(page, 'dark');
    await page.route(/\.(tsx?|css)(\?|$)|@vite|node_modules/, (r) => r.abort());
    await page.goto('#/');
    const scheme = await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme);
    expect.soft(scheme, 'color-scheme before CSS').toContain('dark');
  });
});

// ---------------------------------------------------------------------------------------------
// 5. Translations.
// ---------------------------------------------------------------------------------------------
const ALLOW = /Pocket|CSV|PDF|ECB|USD|TWD|PaddleOCR|Gemma|Cloudflare|Workers|Cookie|Amy|Ben|Jamie|Hong Kong weekend|Dim sum|Night market snacks|Ferry|Cancelled tour|MB|AI|IP|Mum|English|Skip to content|needs JavaScript to run\. Everything happens in your browser\.|[a-z0-9.-]+\.(com|gov|example|org)|Test answer: a document (Pocket )?read in test mode\.|Read the document again carefully\.|MAPLE VALLEY WATER DISTRICT|Toll Services[^]*|Netflix|Spotify|Amazon|iPhone|iPad|Google|Prime|One|Hulu|Planet Fitness|Amazon Prime|Microsoft|Duolingo|ChatGPT Plus|Apple|App Store|iCloud|Music|Google One|Peloton|T-Mobile|Memberships and Subscriptions|[a-z2-7]{16}/g;

test.describe('translations', () => {
  for (const lang of ['zh-Hant', 'zh-Hans'] as Lang[]) {
    test(`${lang}: no raw keys and no English left on any screen (skip link aside, see its BUG test)`, async ({ page, request }, info) => {
      only(info, PHONE);
      test.setTimeout(180_000);
      const trip = await seedStandard(request);
      await prepare(page, trip, lang);
      const bad: string[] = [];
      for (const s of SCREENS) {
        await s.open(page, { trip });
        for (const x of await englishLeft(page, ALLOW)) bad.push(`${s.name}: ${x}`);
        const raw = await page.locator('body').innerText();
        const keys = raw.match(/\b(?:common|trips?|new|share|who|add|review|detail|settle|menu|deleted|subs|cad|flag|paper|kind|signal|mask|ocr|nav|lang|home|app)\.[a-z_.]+\b/g) ?? [];
        for (const k of keys.filter((k) => !/\.(com|gov|example|org)$/.test(k))) bad.push(`${s.name}: raw key ${k}`);
      }
      expect(bad).toEqual([]);
    });
  }

  test('no Traditional characters in Simplified text and no Simplified characters in Traditional text', async ({}, info) => {
    only(info, DESK);
    // Common characters whose Traditional and Simplified forms differ (Traditional first).
    const T = '這個們來時會為說對國應過還裡於樣與從後現點發開關單帳戶號額費錢訂閱檔簡體設備裝連結網頁碼條認識別讀寫輸資訊電話郵貨幣幫幾兩處務稅險醫療學陪審傳駕車罰銀標記錄導刪選擇儲動態顯隱藏數據經濟歷歲餘轉灣東陽詳細協議價格漲續約試驗證麼嗎聽見覺讓請問題實際辦啟準週戲劇場邊視頻腦線種類圖書館機區級調整確計劃專業許總異報廣遠運紀購買賣須產頭髮換盤統紙張夠負擔';
    const S = '这个们来时会为说对国应过还里于样与从后现点发开关单帐户号额费钱订阅档简体设备装连结网页码条认识别读写输资讯电话邮货币帮几两处务税险医疗学陪审传驾车罚银标记录导删选择储动态显隐藏数据经济历岁余转湾东阳详细协议价格涨续约试验证么吗听见觉让请问题实际办启准周戏剧场边视频脑线种类图书馆机区级调整确计划专业许总异报广远运纪购买卖须产头发换盘统纸张够负担';
    expect(T.length).toBe(S.length);
    const trad = new Set([...T].filter((c, i) => c !== S[i]));
    const simp = new Set([...S].filter((c, i) => c !== T[i] && c !== '里')); // 里 is also Traditional (公里, 里斯本)
    const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');
    const hans = read('../app/src/i18n/zh-Hans.ts');
    const hant = read('../app/src/i18n/zh-Hant.ts');
    const infoSrc = read('../app/src/pages/Info.tsx');
    const block = (l: string) => [...infoSrc.matchAll(new RegExp(`'${l}': \\[([\\s\\S]*?)\\n    \\],`, 'g'))].map((m) => m[1]).join('');
    const svc = JSON.parse(read('../data/services.json')) as { name_zh_hant: string; name_zh_hans: string; cancel_steps: Record<string, string[]> }[];
    const hansAll = hans + block('zh-Hans') + svc.map((s) => s.name_zh_hans + (s.cancel_steps['zh-Hans'] ?? []).join('')).join('');
    const hantAll = hant + block('zh-Hant') + svc.map((s) => s.name_zh_hant + (s.cancel_steps['zh-Hant'] ?? []).join('')).join('');
    expect(block('zh-Hans').length).toBeGreaterThan(100);
    expect([...new Set([...hansAll].filter((c) => trad.has(c)))], 'Traditional characters in Simplified text').toEqual([]);
    expect([...new Set([...hantAll].filter((c) => simp.has(c)))], 'Simplified characters in Traditional text').toEqual([]);
  });

  test('BUG: Traditional text mixes 裡 (app strings) and 裏 (cancel steps)', async ({}, info) => {
    only(info, DESK);
    const hant = readFileSync(new URL('../app/src/i18n/zh-Hant.ts', import.meta.url), 'utf8');
    const svc = readFileSync(new URL('../data/services.json', import.meta.url), 'utf8');
    const variants = new Set([...(hant + svc)].filter((c) => c === '裡' || c === '裏'));
    expect([...variants]).toHaveLength(1);
  });

  test('dates and big amounts are formatted per language', async ({ page, request }, info) => {
    only(info, DESK);
    const trip = await seedStandard(request, 'long');
    const cases: [Lang, RegExp, RegExp][] = [
      ['en', /Nov 20, 2026/, /^\$1,234,567,890\.12$/],
      ['zh-Hant', /2026年11月20日/, /^\$1,234,567,890\.12$/],
      ['zh-Hans', /2026年11月20日/, /^\$1,234,567,890\.12$/],
    ];
    for (const [lang, date, amount] of cases) {
      const p = await page.context().newPage();
      await remember(p, trip, { lang });
      await nav(p, `#/trips/${trip.id}/e/${trip.expenseIds[0]}`);
      await expect(p.locator('main')).toContainText(date);
      await expect(p.locator('.figure-big')).toHaveText(amount);
      await p.close();
    }
  });

  test('BUG: a cost in TWD shows as "$900.00", the same symbol as the USD trip total', async ({ page, request }, info) => {
    only(info, DESK);
    const trip = await seedStandard(request);
    await prepare(page, trip, 'en');
    await nav(page, `#/trips/${trip.id}`);
    const row = page.locator('a.item', { hasText: 'Night market snacks' });
    await expect(row).toBeVisible();
    const amt = (await row.locator('.item-amt').innerText()).split('\n')[0].trim();
    await row.screenshot({ path: '/private/tmp/claude-501/s/342200059027/scratchpad/edge-a11y/bug-twd-shown-as-dollars.png' });
    expect(amt, 'TWD amount must not look like US dollars').not.toMatch(/^\$/);
  });

  test('BUG: Chinese screens use English punctuation between parts (", " ". " ": ")', async ({ page, request }, info) => {
    only(info, DESK);
    const trip = await seedStandard(request);
    await prepare(page, trip, 'zh-Hant');
    await nav(page, `#/trips/${trip.id}`);
    await expect(page.locator('.item-sub').first()).toBeVisible();
    expect.soft(await page.locator('.item-sub').first().innerText(), 'ledger line (TripRoutes.tsx:113)').not.toContain(', ');
    await nav(page, `#/trips/${trip.id}/e/${trip.expenseIds[1]}`);
    await expect(page.locator('.figure-big')).toBeVisible();
    expect.soft(await page.locator('main .sheet p').first().innerText(), 'detail line (TripRoutes.tsx:223)').not.toContain(', ');
    expect.soft(await page.locator('main .sheet p.help').first().innerText(), 'manual rate line (TripRoutes.tsx:229)').not.toContain('. ');
    await nav(page, '#/paper');
    await page.locator('#pp').fill('Card 4111 1111 1111 1111 account number 4471229011 pay $5');
    await page.locator('#pp').locator('xpath=../..').locator('button.btn').click();
    await expect(page.locator('#pt')).toBeVisible();
    expect.soft(await page.locator('.notice').first().innerText(), 'masked kinds (Paper.tsx:123)').not.toMatch(/[一-鿿], [一-鿿]/);
    await nav(page, '#/paper');
    expect.soft(await page.locator('main .row .help').innerText(), 'sample label (Paper.tsx:181)').not.toMatch(/:$/);
  });

  test('BUG: trial flag reads "Free or $0.00 trial" when the trial was free', async ({ page }, info) => {
    only(info, DESK);
    await nav(page, '#/subs');
    await page.getByRole('button', { name: 'Try a sample statement' }).click();
    await page.locator('details.sub summary', { hasText: 'Trial ended' }).first().click();
    await expect(page.locator('details[open] .sub-body p').first()).toBeVisible();
    await expect(page.locator('details[open] .sub-body')).not.toContainText('Free or $0.00', { timeout: 1000 });
  });

  test('BUG: Chinese text gets no CJK font stack and the Latin line height (brief asks for about 1.7)', async ({ page }, info) => {
    only(info, DESK);
    await useLang(page, 'zh-Hant');
    await nav(page, '#/privacy');
    const r = await page.locator('article li').first().evaluate((e) => { const cs = getComputedStyle(e); return { lh: parseFloat(cs.lineHeight) / parseFloat(cs.fontSize), font: cs.fontFamily }; });
    expect.soft(r.lh, 'line-height ratio').toBeGreaterThanOrEqual(1.65);
    expect.soft(r.font, 'font stack names a Traditional Chinese face').toMatch(/PingFang TC|Noto Sans (CJK )?TC|JhengHei/);
  });
});

// ---------------------------------------------------------------------------------------------
// 6. Layout across widths, zoom, long names and big numbers.
// ---------------------------------------------------------------------------------------------
const WIDTHS = [320, 360, 390, 768, 1024, 1280, 1920];

test.describe('layout', () => {
  for (const lang of ['en', 'zh-Hant'] as Lang[]) {
    test(`no sideways overflow on any screen at every width, 20 people, long names with spaces (${lang})`, async ({ page, request }, info) => {
      only(info, DESK, IPHONE);
      test.setTimeout(400_000);
      const trip = await seedStandard(request, 'long');
      await prepare(page, trip, lang);
      const bad: string[] = [];
      for (const w of info.project.name === IPHONE ? [320, 390] : WIDTHS) {
        await page.setViewportSize({ width: w, height: 900 });
        for (const s of SCREENS) {
          await s.open(page, { trip });
          const o = await overflow(page);
          if (o.extra > 0 || o.wide.length) {
            bad.push(`${w} ${s.name}: +${o.extra}px ${o.wide.slice(0, 2).join('; ')}`);
            await shot(page, `overflow-${info.project.name}-${lang}-${w}-${s.name}`);
          }
        }
      }
      expect(bad).toEqual([]);
    });
  }

  test('200% zoom (1280 px window = 640 CSS px): nothing overflows', async ({ browser, request }, info) => {
    only(info, DESK);
    test.setTimeout(240_000);
    const ctx = await browser.newContext({ viewport: { width: 640, height: 400 }, deviceScaleFactor: 2, baseURL: info.project.use.baseURL });
    const page = await ctx.newPage();
    const trip = await seedStandard(request, 'long');
    await prepare(page, trip, 'en');
    const bad: string[] = [];
    for (const s of SCREENS) {
      await s.open(page, { trip });
      const o = await overflow(page);
      if (o.extra > 0 || o.wide.length) bad.push(`${s.name}: +${o.extra}px ${o.wide.join('; ')}`);
    }
    await ctx.close();
    expect(bad).toEqual([]);
  });

  test('the bottom tab bar never covers the end of the page on phones', async ({ page, request }, info) => {
    only(info, PHONE, IPHONE);
    const trip = await seedStandard(request, 'long');
    await prepare(page, trip, 'en');
    for (const h of [`#/trips/${trip.id}`, `#/trips/${trip.id}/settle`, '#/terms']) {
      await nav(page, h);
      await expect(page.locator('main h1')).toBeVisible();
      await page.waitForTimeout(300);
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await page.waitForTimeout(200);
      const r = await page.evaluate(() => {
        const last = [...document.querySelectorAll('footer.foot a')].pop()!.getBoundingClientRect();
        const tabs = document.querySelector('.bottom-tabs')!.getBoundingClientRect();
        return { lastBottom: last.bottom, tabsTop: tabs.top };
      });
      expect(r.lastBottom, h).toBeLessThanOrEqual(r.tabsTop);
    }
  });

  test('BUG: names with no spaces run off the screen or under buttons at 320-390 px', async ({ page, request }, info) => {
    only(info, DESK, IPHONE);
    const trip = await seedStandard(request, 'unbroken');
    await prepare(page, trip, 'en');
    await page.setViewportSize({ width: 320, height: 900 });
    await nav(page, `#/trips/${trip.id}/settle`);
    await expect(page.locator('.ledger .pay').first()).toBeVisible();
    await shot(page, `bug-unbroken-names-settle-320-${info.project.name}`, false);
    const overlap = await page.locator('.ledger .pay').first().evaluate((li) => {
      const a = li.querySelector('.item-title')!.getBoundingClientRect();
      const b = li.querySelector('button')!.getBoundingClientRect();
      return a.right > b.left && a.left < b.right && a.bottom > b.top && a.top < b.bottom;
    });
    expect.soft(overlap, 'payer/payee text overlaps "Mark paid"').toBe(false);
    const back = await page.locator('a.back').evaluate((e) => e.getBoundingClientRect().right);
    expect.soft(back, 'back link fits the 320 px screen').toBeLessThanOrEqual(320);
    await page.setViewportSize({ width: 360, height: 900 });
    await nav(page, '#/trips');
    const item = await page.locator('.item-title').first().evaluate((e) => e.getBoundingClientRect().right);
    expect.soft(item, 'trip name in the list fits 360 px').toBeLessThanOrEqual(360);
  });

  test('BUG: at 320 px a 10-digit balance squeezes names into 5-letter fragments', async ({ page, request }, info) => {
    only(info, DESK, IPHONE);
    const trip = await seedStandard(request, 'long');
    await prepare(page, trip, 'en');
    await page.setViewportSize({ width: 320, height: 900 });
    await nav(page, `#/trips/${trip.id}`);
    await expect(page.locator('.bal').first()).toBeVisible();
    await page.locator('.ledger').screenshot({ path: `/private/tmp/claude-501/s/342200059027/scratchpad/edge-a11y/bug-balances-320-${info.project.name}.png` });
    const w = await page.locator('.bal-name').first().evaluate((e) => e.getBoundingClientRect().width);
    expect(w, 'name column width in px').toBeGreaterThanOrEqual(110);
  });

  test('the 1,234,567,890.12 headline amount fits the expense screen at 320 px', async ({ page, request }, info) => {
    only(info, DESK, IPHONE);
    const trip = await seedStandard(request, 'long');
    await prepare(page, trip, 'en');
    await page.setViewportSize({ width: 320, height: 900 });
    await nav(page, `#/trips/${trip.id}/e/${trip.expenseIds[0]}`);
    await expect(page.locator('.figure-big')).toBeVisible();
    const r = await page.locator('.figure-big').evaluate((e) => ({ sw: e.scrollWidth, cw: e.clientWidth }));
    expect(r.sw, JSON.stringify(r)).toBeLessThanOrEqual(r.cw);
  });
});
