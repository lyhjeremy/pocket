import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { watch, setLang } from './helpers';

test.describe('subscriptions', () => {
  test('sample statement finds the planted subscriptions without uploading amounts', async ({ page }) => {
    const w = watch(page);
    const sent: string[] = [];
    page.on('request', (r) => {
      if (r.method() === 'POST') sent.push(r.postData() ?? '');
    });
    await page.goto('#/subs');
    await page.getByRole('button', { name: 'Try a sample statement' }).click();
    await expect(page.getByRole('heading', { name: /\d+ subscriptions/ })).toBeVisible();
    await expect(page.getByText('Netflix').first()).toBeVisible();
    await expect(page.getByText('Price went up').first()).toBeVisible();
    await expect(page.getByText('Paying twice').first()).toBeVisible();
    await expect(page.getByText(/Pocket read 684 transactions from 1 file,/)).toBeVisible();
    // Nothing posted contains an amount or a date.
    for (const body of sent) {
      expect(body).not.toMatch(/\d+\.\d{2}/);
      expect(body).not.toMatch(/20\d\d-\d\d-\d\d/);
    }
    // Expand one and see cancel steps.
    await page.locator('summary', { hasText: 'Netflix' }).first().click();
    await expect(page.locator('details[open]').getByText('How to cancel')).toBeVisible();
    w.check();
  });

  test('an unknown CSV layout asks for the columns', async ({ page }) => {
    await page.goto('#/subs');
    const csv = 'Fecha;Concepto;Importe\n' + Array.from({ length: 6 }, (_, i) => `0${i + 1}/03/2026;NETFLIX.COM;-15,49`).join('\n');
    await page.locator('input[type=file]').first().setInputFiles({ name: 'odd.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
    await expect(page.getByRole('heading', { name: 'Help Pocket read odd.csv' })).toBeVisible();
    await page.getByLabel('Description column').selectOption('1');
    await page.getByLabel('Amount column').selectOption('2');
    await page.getByRole('button', { name: 'Use these columns' }).click();
    await expect(page.getByText(/Pocket read 6 transactions/)).toBeVisible();
  });
});

test.describe('paperwork', () => {
  test('paste, see what is masked, get a checked answer', async ({ page }) => {
    const w = watch(page);
    let explainBody = '';
    page.on('request', (r) => {
      if (r.url().endsWith('/api/ai/explain')) explainBody = r.postData() ?? '';
    });
    await page.goto('#/paper');
    await page.getByLabel('Paste the text').fill('ACME CARD SERVICES\nCard 4111 1111 1111 1111\nPlease pay $45.10 by 01/05/2027.');
    await page.getByRole('button', { name: 'Done' }).click();
    await expect(page.getByText(/1 numbers will be hidden before sending: card/)).toBeVisible();
    await page.getByRole('button', { name: 'Explain it' }).click();
    await expect(page.getByText('Test answer: a document Pocket read in test mode.')).toBeVisible();
    await expect(page.getByText('$45.10', { exact: true })).toBeVisible();
    expect(explainBody).not.toContain('4111 1111 1111 1111');
    w.check();
  });

  test('a gift-card text is flagged as a scam by the code rules', async ({ page }) => {
    await page.goto('#/paper');
    await page.getByLabel('Paste the text').fill('This is the IRS. You owe back taxes. Pay today with Google Play gift cards or you will be arrested. Do not tell your bank.');
    await page.getByRole('button', { name: 'Done' }).click();
    await page.getByRole('button', { name: 'Explain it' }).click();
    await expect(page.getByRole('heading', { name: 'This looks like a scam' })).toBeVisible();
    await expect(page.getByText('Asks for gift cards or crypto')).toBeVisible();
  });

  test('a receipt photo is read on the device', async ({ page }) => {
    test.slow();
    // Seed receipt photos stay outside the repo; set POCKET_SEEDS to the folder that holds receipts/.
    const png = `${process.env.POCKET_SEEDS ?? ''}/receipts/hk_receipt_photo.png`;
    let buf: Buffer;
    try {
      buf = readFileSync(png);
    } catch {
      test.skip(true, 'seed photo not on this machine');
      return;
    }
    await page.goto('#/paper');
    await page.locator('input[type=file][accept="image/*"]').setInputFiles({ name: 'r.png', mimeType: 'image/png', buffer: buf });
    await expect(page.getByRole('heading', { name: 'Is this what it says?' })).toBeVisible({ timeout: 60_000 });
    await expect(page.locator('textarea')).toHaveValue(/340/);
  });
});

test.describe('languages', () => {
  for (const [lang, title, tab] of [
    ['zh-Hant', '小小的錢事，大家一起搞定。', '旅行分帳'],
    ['zh-Hans', '小小的钱事，大家一起搞定。', '旅行分账'],
  ] as const) {
    test(`interface in ${lang}`, async ({ page }) => {
      await setLang(page, lang);
      await page.goto('');
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
      await expect(page.locator('html')).toHaveAttribute('lang', lang);
      await expect(page.getByRole('link', { name: tab }).first()).toBeVisible();
    });
  }
});
