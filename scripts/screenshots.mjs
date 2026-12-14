// Walks the main screens once and saves each at desktop and 390 px, light and dark.
// Usage: node scripts/screenshots.mjs <app url> <out dir>
// With the live Worker this makes about 6 AI calls.
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const base = process.argv[2] ?? 'http://localhost:5173/pocket/';
const out = process.argv[3] ?? 'screenshots';
mkdirSync(out, { recursive: true });

const SIZES = [
  { tag: 'desktop', width: 1280, height: 800 },
  { tag: '390', width: 390, height: 844 },
];

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const outside = [];
page.on('request', (r) => {
  const h = new URL(r.url()).host;
  if (!['localhost:5173', '127.0.0.1:8787'].includes(h) && !r.url().startsWith('data:') && !r.url().startsWith('blob:')) outside.push(r.url());
});

async function shoot(name) {
  for (const s of SIZES) {
    for (const scheme of ['light', 'dark']) {
      await page.setViewportSize({ width: s.width, height: s.height });
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
      await page.waitForTimeout(250);
      // Full-page captures stretch the viewport; sticky bars would land mid-page, so they sit in normal flow while capturing.
      await page.addStyleTag({ content: '.bar, .bottom-tabs { position: relative !important; }' });
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: `${out}/${name}-${s.tag}-${scheme}.png`, fullPage: true });
    }
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  console.log('saved', name);
}

await page.goto(base);
await page.waitForLoadState('networkidle');
await shoot('01-home');

// A trip with four people and costs entered as sentences.
await page.goto(base + '#/trips/new');
await page.getByLabel('Trip name').fill('Tokyo in spring');
await page.getByLabel('Where (optional)').fill('Tokyo');
const people = ['Amy', 'Ben', 'Chloe', 'Jamie'];
for (let i = 0; i < people.length; i++) {
  if (i >= 2) await page.getByRole('button', { name: 'Add person' }).click();
  await page.getByLabel(`Name ${i + 1}`).fill(people[i]);
}
await page.getByRole('button', { name: 'Create trip' }).click();
await page.getByRole('link', { name: 'Go to the trip' }).click();
await page.getByRole('button', { name: 'Jamie' }).click();

const sentences = [
  'I paid 3,200 yen for ramen for all of us',
  'Amy paid 18,400 yen for the hotel, split between Amy, Ben and me',
  'Ben paid $64 for the airport train for everyone',
];
for (const [i, s] of sentences.entries()) {
  await page.getByRole('link', { name: 'Add a cost' }).click();
  await page.getByLabel('Say what happened').fill(s);
  await page.getByRole('button', { name: 'Read it' }).click();
  await page.getByRole('heading', { name: 'Check and save' }).waitFor({ timeout: 60_000 });
  await page.getByText(/ECB rate|In USD/).first().waitFor({ timeout: 15_000 }).catch(() => {});
  if (i === 2) await shoot('03-review-from-sentence');
  // The person checks highlighted fields; "$64" must be dollars.
  if (s.includes('$') && (await page.getByLabel('Currency').inputValue()) !== 'USD') await page.getByLabel('Currency').selectOption('USD');
  await page.getByRole('button', { name: 'Save' }).click();
  await page.getByRole('link', { name: 'Settle up' }).waitFor();
}
await shoot('02-trip');
await page.getByRole('link', { name: 'Settle up' }).click();
await page.getByText('This is the smallest number', { exact: false }).waitFor();
await shoot('04-settle');

// Subscriptions from the sample statement.
await page.goto(base + '#/subs');
await page.getByRole('button', { name: 'Try a sample statement' }).click();
await page.getByText(/Pocket read \d+ transactions/).waitFor({ timeout: 30_000 });
await page.waitForTimeout(4000); // merchant naming
await page.locator('summary', { hasText: 'Netflix' }).first().click();
await shoot('05-subscriptions');

// Paperwork: a scam text, answered by the live model and checked by code.
await page.goto(base + '#/paper');
await page.getByRole('button', { name: 'Toll text' }).click();
await page.getByRole('button', { name: 'Explain it' }).click();
await page.getByRole('heading', { name: 'What it is' }).waitFor({ timeout: 90_000 });
await shoot('06-paper-scam');

await page.getByRole('button', { name: 'Another document' }).click();
await page.getByRole('button', { name: 'Water bill' }).click();
await shoot('07-paper-check');
await page.getByRole('button', { name: 'Explain it' }).click();
await page.getByRole('heading', { name: 'What it is' }).waitFor({ timeout: 90_000 });
await shoot('08-paper-bill');

await browser.close();
console.log(outside.length ? `OUTSIDE REQUESTS: ${outside.join(', ')}` : 'no outside requests');
