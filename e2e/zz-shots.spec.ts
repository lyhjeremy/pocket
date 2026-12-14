// Screenshots for review and for the write-up. Runs only with SHOTS=1 (npm run never sets it), against the mock-AI test Worker.
// SHOTS=1 npx playwright test e2e/zz-shots.spec.ts --project=chromium-desktop
import { test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { apiCreateTrip, apiAdd, openTrip } from './edge-trips-api';

const OUT = process.env.SHOTS_OUT ?? '.hallmark/shots/2026-12-14';
test.skip(!process.env.SHOTS, 'screenshots only on request');
test.setTimeout(240_000);

const SIZES = [
  { tag: 'desktop', width: 1280, height: 800 },
  { tag: '390', width: 390, height: 844 },
];

async function shoot(page: Page, name: string) {
  mkdirSync(OUT, { recursive: true });
  for (const s of SIZES) {
    for (const scheme of ['light', 'dark'] as const) {
      await page.setViewportSize({ width: s.width, height: s.height });
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
      await page.waitForTimeout(300);
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: `${OUT}/${name}-${s.tag}-${scheme}.png` });
      await page.screenshot({ path: `${OUT}/full/${name}-${s.tag}-${scheme}.png`, fullPage: true });
    }
  }
  await page.setViewportSize({ width: 1280, height: 800 });
}

test('capture the main screens', async ({ page, request }) => {
  await page.goto('#/');
  await page.getByRole('heading', { level: 1 }).waitFor();
  await shoot(page, '01-home');

  const t = await apiCreateTrip(request, 'Tokyo in spring', ['Amy', 'Ben', 'Chloe', 'Jamie'], 'USD', 'JPY', 'Tokyo');
  const [amy, ben, chloe, jamie] = t.members.map((m) => m.id);
  const all = t.members.map((m) => ({ member_id: m.id, weight: 1 }));
  await apiAdd(request, t, { payer: ben, amount_minor: 6400, currency: 'USD', description: 'airport train', date: '2026-12-08', split: all });
  await apiAdd(request, t, { payer: amy, amount_minor: 18400, currency: 'JPY', description: 'hotel, first night', date: '2026-12-08', split: [amy, ben, jamie].map((id) => ({ member_id: id, weight: 1 })) });
  await apiAdd(request, t, { payer: jamie, amount_minor: 3200, currency: 'JPY', description: 'ramen for everyone', date: '2026-12-09', split: all });
  await apiAdd(request, t, { payer: chloe, amount_minor: 8800, currency: 'JPY', description: 'karaoke', date: '2026-12-09', split_mode: 'shares', split: [{ member_id: amy, weight: 1 }, { member_id: ben, weight: 2 }, { member_id: chloe, weight: 1 }, { member_id: jamie, weight: 2 }] });
  await apiAdd(request, t, { payer: amy, amount_minor: 2600, currency: 'JPY', description: 'teamLab tickets', date: '2026-12-10', split: all });
  await openTrip(page, t, { me: jamie });
  const who = page.getByRole('button', { name: 'Jamie' });
  await Promise.race([who.waitFor(), page.locator('.bal').first().waitFor()]);
  if (await who.isVisible()) await who.click();
  await page.locator('.bal').first().waitFor();
  await shoot(page, '02-trip');

  await page.goto(`#/trips/${t.id}/settle`);
  await page.locator('.pay').first().waitFor();
  await shoot(page, '03-settle');

  await page.goto('#/subs');
  await page.getByRole('button', { name: 'Try a sample statement' }).click();
  await page.getByText(/Pocket read \d+ transactions/).waitFor({ timeout: 30_000 });
  await page.waitForTimeout(1500);
  await page.locator('details.sub summary').first().click();
  await shoot(page, '04-subscriptions');

  await page.goto('#/paper');
  await page.getByRole('button', { name: 'Water bill' }).click();
  await page.getByText(/will be hidden before sending/).waitFor();
  await shoot(page, '05-paper-check');
});
