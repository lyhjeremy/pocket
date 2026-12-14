// Edge probes for the paperwork helper in the browser, against the mock-AI Worker.
// All numbers are invented test values. Tests named "BUG:" describe intended behavior the app does not meet yet.
import { test, expect, type Page, type Request } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { watch } from './helpers';

const FIX = (name: string) => fileURLToPath(new URL(`./fixtures/edge-paper/${name}`, import.meta.url));

/** Heavy tests run on one project only; the privacy and XSS checks also run on mobile Chromium and WebKit. */
function desktopOnly() {
  test.skip(test.info().project.name !== 'chromium-desktop', 'runs on chromium-desktop only');
}

/** Every request the page makes, with its body, so tests can prove what left the browser. */
function capture(page: Page) {
  const reqs: { url: string; method: string; body: string; bytes: number }[] = [];
  page.on('request', (r: Request) => {
    const buf = r.postDataBuffer();
    reqs.push({ url: r.url(), method: r.method(), body: buf ? buf.toString('utf8') : '', bytes: buf?.length ?? 0 });
  });
  return {
    reqs,
    explainBodies: () => reqs.filter((r) => r.url.endsWith('/api/ai/explain') && r.method === 'POST').map((r) => r.body),
    everything: () => reqs.map((r) => decodeURIComponent(r.url) + '\n' + r.body).join('\n'),
  };
}

/** The same text with separators removed, so a number split by spaces or dashes is still found. */
const flat = (s: string) => s.replace(/[\s ​.\-‐–]|\\u00a0|\\n|\\t/g, '');

async function paste(page: Page, text: string) {
  await page.goto('#/paper');
  await page.getByLabel('Paste the text').fill(text);
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('heading', { name: 'Is this what it says?' })).toBeVisible();
}

async function explain(page: Page) {
  await page.getByRole('button', { name: 'Explain it' }).click();
}

/** A full explain response for route-mocked answers (client rendering only; the Worker's checks are bypassed). */
function fakeAnswer(over: Record<string, unknown> = {}, answer: Record<string, unknown> = {}) {
  return {
    answer: {
      kind: 'utility_bill', sender_as_written: 'Oak Hollow Gas', scam_judgment: 'looks_real', scam_signals: [], amount_due: 87.45, currency: 'USD',
      act_by: null, act_by_quote: '', what_it_is: 'A gas bill.', next_steps: ['Pay the bill.'], contacts_used: [], ...answer,
    },
    judgment: 'looks_real', signals: [], rule_hits: [], act_by: { date: null, basis: 'unconfirmed' }, amount_confirmed: true, removed_count: 0, routes: [], provider: 'mock',
    ...over,
  };
}

async function mockExplain(page: Page, body: unknown, status = 200) {
  await page.route('**/api/ai/explain', (route) =>
    route.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) }),
  );
}

// ---------------------------------------------------------------- privacy: what leaves the browser

test.describe('paper edge: masking on the wire', () => {
  test('raw SSNs, cards, accounts, routing, case and Medicare numbers never leave the browser; amounts, dates, phones and ZIPs do', async ({ page }) => {
    const w = watch(page);
    const cap = capture(page);
    const secrets = ['078-05-1120', '219 09 9999', '4111 1111 1111 1111', '5555-5555-5555-4444', '5512340099', '88776655', '021000021', '26-CV-01234', '1EG4-TE5-MK73'];
    const doc = [
      'TEST DATA, NOT A REAL LETTER',
      'Applicant SSN 078-05-1120, spouse SSN: 219 09 9999',
      'Card 4111 1111 1111 1111 and backup card 5555-5555-5555-4444',
      'Account number 5512340099   帳號：88776655',
      'Routing number: 021000021   Case No. 26-CV-01234   Medicare Number: 1EG4-TE5-MK73',
      'Amount due $1,234.56 by 12/18/2026. Call 1-800-555-0142. Mail to 18 Birch Lane, Los Angeles, CA 90012.',
    ].join('\n');
    await paste(page, doc);
    await expect(page.getByText(/^9 numbers will be hidden before sending: Social Security, card, account or case, routing$/)).toBeVisible();
    await explain(page);
    await expect(page.getByText('Test answer: a document Pocket read in test mode.')).toBeVisible();
    const all = cap.everything();
    for (const s of secrets) expect(flat(all), s).not.toContain(flat(s));
    const [body] = cap.explainBodies();
    for (const kept of ['$1,234.56', '12/18/2026', '1-800-555-0142', '90012', '18 Birch Lane']) expect(body).toContain(kept);
    // The answer shows the amount, and the text Pocket read shows the real values on the device.
    await expect(page.getByText('$1,234.56', { exact: true })).toBeVisible();
    await page.getByText('Show the text Pocket read').click();
    await expect(page.locator('pre.ocr')).toContainText('078-05-1120');
    w.check();
  });

  test('BUG: numbers in common real-world formats leave the browser unmasked (NBSP card, "account number is", grouped 帳號, spoken SSN, full-width digits)', async ({ page }) => {
    desktopOnly();
    const cap = capture(page);
    const secrets = ['4111111111111111', '55667788', '078051120', '123456789012', '９８７６５４３２'];
    const doc = [
      'TEST DATA, NOT A REAL LETTER',
      'Card on file 4111 1111 1111 1111',
      'Your account number is 55667788.',
      'Your social security number is 078051120.',
      '帳號: 1234 5678 9012',
      '會員帳號：９８７６５４３２',
      'Amount due $45.10.',
    ].join('\n');
    await paste(page, doc);
    await explain(page);
    await expect(page.getByText('Test answer: a document Pocket read in test mode.')).toBeVisible();
    const leaked = secrets.filter((s) => flat(cap.everything()).includes(s));
    expect(leaked, 'raw numbers in requests').toEqual([]);
  });

  test('BUG: a text PDF that draws card and account digits as separate groups sends them unmasked', async ({ page }) => {
    desktopOnly();
    const cap = capture(page);
    await page.goto('#/paper');
    await page.locator('input[type=file][accept="application/pdf,.pdf"]').setInputFiles(FIX('split-groups.pdf'));
    await expect(page.getByRole('heading', { name: 'Is this what it says?' })).toBeVisible();
    await expect(page.getByLabel('Is this what it says?')).toHaveValue(/4111\s+1111\s+1111\s+1111/);
    await explain(page);
    await expect(page.getByText('Test answer: a document Pocket read in test mode.')).toBeVisible();
    const sent = flat(cap.explainBodies().join('\n'));
    expect(sent.includes('4111111111111111'), 'card number in explain body').toBe(false);
    expect(sent.includes('5512340099'), 'account number in explain body').toBe(false);
  });
});

// ---------------------------------------------------------------- XSS and odd text

test.describe('paper edge: hostile and odd text', () => {
  test('HTML and script tags in pasted text render as text and never run', async ({ page }) => {
    const dialogs: string[] = [];
    page.on('dialog', (d) => {
      dialogs.push(d.message());
      void d.dismiss();
    });
    const evil = '<img src=x onerror="window.__xss=1;alert(1)"><script>window.__xss=2</script>';
    await paste(page, `${evil}\nAmount due $45.10\n<a href="javascript:alert(3)">pay</a>`);
    await explain(page);
    await expect(page.getByText(`From: ${evil}`.slice(0, 66), { exact: false })).toBeVisible();
    await page.getByText('Show the text Pocket read').click();
    await expect(page.locator('pre.ocr')).toContainText('<script>window.__xss=2</script>');
    expect(await page.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined();
    expect(await page.locator('main img[src="x"], main script, a[href^="javascript:"]').count()).toBe(0);
    expect(dialogs).toEqual([]);
  });

  test('HTML in every answer field from the AI renders as text', async ({ page }) => {
    desktopOnly();
    const evil = '<img src=x onerror="window.__xss=1">';
    await mockExplain(page, fakeAnswer({ judgment: 'likely_scam', signals: ['secrecy'], routes: [{ kind: 'scam_report', text: `${evil} route`, source_url: 'https://reportfraud.ftc.gov/' }] }, {
      sender_as_written: `${evil} sender`, what_it_is: `${evil} what`, next_steps: [`${evil} step`],
    }));
    await paste(page, 'Plain letter. Amount due $87.45.');
    await explain(page);
    await expect(page.getByText(`${evil} what`)).toBeVisible();
    await expect(page.getByText(`${evil} step`)).toBeVisible();
    await expect(page.getByText(`${evil} route`)).toBeVisible();
    expect(await page.locator('img[src="x"]').count()).toBe(0);
    expect(await page.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined();
  });

  test('empty and whitespace-only input cannot be sent; digits-only input is masked and explained', async ({ page }) => {
    desktopOnly();
    await page.goto('#/paper');
    const box = page.getByLabel('Paste the text');
    const done = page.getByRole('button', { name: 'Done' });
    await expect(done).toBeDisabled();
    await box.fill('   \n\t    ');
    await expect(done).toBeDisabled();
    const cap = capture(page);
    await box.fill('4111111111111111 12345678901234');
    await done.click();
    await expect(page.getByText(/^2 numbers will be hidden before sending/)).toBeVisible();
    await explain(page);
    await expect(page.getByText('Test answer: a document Pocket read in test mode.')).toBeVisible();
    expect(cap.explainBodies()[0]).toContain('[CARD-1] [ACCOUNT-1]');
  });

  test('50,000 characters: the box asks to trim and Explain stays disabled', async ({ page }) => {
    desktopOnly();
    const cap = capture(page);
    const line = 'Line of a long statement with amount $12.34 on 12/01/2026 and nothing else.\n';
    await paste(page, line.repeat(Math.ceil(50_000 / line.length)).slice(0, 50_000));
    await expect(page.getByText('This is long. Keep the page with the amount and dates, and remove the rest.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Explain it' })).toBeDisabled();
    expect(cap.explainBodies()).toEqual([]);
  });

  test('BUG: text under 6,000 characters that grows past the limit when masked is rejected with a generic error', async ({ page }) => {
    desktopOnly();
    let doc = 'TEST DATA, NOT A REAL STATEMENT\n';
    for (let k = 0; doc.length < 5_900; k++) doc += `Ref ${100000 + k}x paid $1.00\n`;
    expect(doc.length).toBeLessThanOrEqual(6_000);
    await paste(page, doc);
    await expect(page.getByRole('button', { name: 'Explain it' })).toBeEnabled();
    await explain(page);
    await expect(page.getByText('Test answer: a document Pocket read in test mode.').or(page.getByRole('alert'))).toBeVisible();
    expect(await page.getByRole('alert').allTextContents(), 'error shown instead of an answer').toEqual([]);
  });

  test('right-to-left text and emoji go through and the amount is read', async ({ page }) => {
    desktopOnly();
    const w = watch(page);
    await paste(page, 'חשבון חשמל 🧾\nفاتورة الكهرباء ⚡️\nAmount due $45.10 💸 by 01/05/2027 ‮טקסט הפוך‬');
    await explain(page);
    await expect(page.getByText('$45.10', { exact: true })).toBeVisible();
    w.check();
  });
});

// ---------------------------------------------------------------- flow: samples, reset, language, dates

test.describe('paper edge: flow', () => {
  test.beforeEach(() => desktopOnly());

  test('water bill sample masks the account, keeps the phone and shows the amount', async ({ page }) => {
    const cap = capture(page);
    await page.goto('#/paper');
    await page.getByRole('button', { name: 'Water bill' }).click();
    await expect(page.getByText(/^1 number will be hidden before sending: account or case$/)).toBeVisible();
    await explain(page);
    await expect(page.getByText('$212.36', { exact: true })).toBeVisible();
    const body = cap.explainBodies()[0];
    expect(body).not.toContain('4471229011');
    expect(body).toContain('1-800-555-0142');
  });

  test('toll text sample is flagged by the code rules', async ({ page }) => {
    await page.goto('#/paper');
    await page.getByRole('button', { name: 'Toll text' }).click();
    await explain(page);
    await expect(page.getByRole('heading', { name: 'This looks like a scam' })).toBeVisible();
    await expect(page.getByText('Gives you only hours')).toBeVisible();
    await expect(page.getByText('No date to act by')).toBeVisible();
  });

  test('"Another document" goes back to an empty input screen', async ({ page }) => {
    await paste(page, 'A letter. Amount due $45.10.');
    await explain(page);
    await page.getByRole('button', { name: 'Another document' }).click();
    await expect(page.getByRole('heading', { name: 'Paperwork' })).toBeVisible();
    await expect(page.getByLabel('Paste the text')).toHaveValue('');
    await expect(page.getByRole('button', { name: 'Done' })).toBeDisabled();
  });

  for (const lang of ['zh-Hant', 'zh-Hans', 'en'] as const) {
    test(`answer language ${lang} is sent with the request`, async ({ page }) => {
      const cap = capture(page);
      await paste(page, 'A letter. Amount due $45.10.');
      await page.getByLabel('Answer in').selectOption(lang);
      await explain(page);
      await expect(page.getByText('Test answer: a document Pocket read in test mode.')).toBeVisible();
      expect(JSON.parse(cap.explainBodies()[0]).lang).toBe(lang);
    });
  }

  test('BUG: the answer screen has no language switch to re-run it in another language (spec: answer screen)', async ({ page }) => {
    await paste(page, 'A letter. Amount due $45.10.');
    await explain(page);
    await expect(page.getByText('Test answer: a document Pocket read in test mode.')).toBeVisible();
    await expect(page.getByLabel('Answer in')).toBeVisible({ timeout: 2_000 });
  });

  test('BUG: the answer screen has no Copy button (spec: "Copy" copies the answer as plain text)', async ({ page }) => {
    await paste(page, 'A letter. Amount due $45.10.');
    await explain(page);
    await expect(page.getByText('Test answer: a document Pocket read in test mode.')).toBeVisible();
    await expect(page.getByRole('button', { name: /copy/i })).toBeVisible({ timeout: 2_000 });
  });

  test('a past received date is sent as is, and a relative deadline shows its basis', async ({ page }) => {
    const cap = capture(page);
    await mockExplain(page, fakeAnswer({ act_by: { date: '2026-02-01', basis: 'from_receipt', days: 30, business_days: false, from_date: '2026-01-02' } }, {
      act_by: { type: 'relative', days: 30, business_days: false, from: 'receipt' },
    }));
    await paste(page, 'Respond within 30 days of receiving this notice. Amount due $87.45.');
    await page.getByLabel('When did you get this?').fill('2026-01-02');
    await explain(page);
    expect(JSON.parse(cap.explainBodies()[0]).receipt_date).toBe('2026-01-02');
    await expect(page.getByText('Feb 1, 2026')).toBeVisible();
    await expect(page.getByText('30 days from when you got it (Jan 2, 2026)')).toBeVisible();
  });

  test('an empty received date disables Explain', async ({ page }) => {
    await paste(page, 'A letter. Amount due $45.10.');
    await page.getByLabel('When did you get this?').fill('');
    await expect(page.getByRole('button', { name: 'Explain it' })).toBeDisabled();
  });

  test('an unconfirmed fixed date shows "could not confirm the date"', async ({ page }) => {
    await mockExplain(page, fakeAnswer({}, { act_by: { type: 'fixed', date: '2026-12-19' } }));
    await paste(page, 'Pay $87.45 by 12/18/2026.');
    await explain(page);
    await expect(page.getByText('Pocket could not confirm the date. Check the letter.')).toBeVisible();
  });

  test('BUG: an amount the checker could not confirm is shown as "Nothing to pay"', async ({ page }) => {
    // This is the exact shape the Worker returns when amount_due is not in the text (paper.ts applyPaperRules).
    await mockExplain(page, fakeAnswer({ amount_confirmed: false }, { amount_due: null }));
    await paste(page, 'Pay $87.45 by 12/18/2026.');
    await explain(page);
    await expect(page.getByText('What it is')).toBeVisible();
    await expect(page.getByText('Nothing to pay')).toHaveCount(0);
    await expect(page.getByText('Pocket could not confirm the amount. Check the letter.')).toBeVisible();
  });

  test('BUG: with the AI unavailable, the scam-rule matches are not shown (spec acceptance 5)', async ({ page }) => {
    await mockExplain(page, { error: 'ai_unavailable', message: 'The AI could not answer.' }, 503);
    await paste(page, 'This is the IRS. Pay today with Google Play gift cards or you will be arrested. Do not tell your bank.');
    await explain(page);
    await expect(page.getByRole('alert').filter({ hasText: "Pocket's AI can't answer" })).toContainText("Pocket's AI can't answer right now.");
    await expect(page.getByText(/This looks like a scam|Asks for gift cards or crypto/).first()).toBeVisible({ timeout: 2_000 });
  });

  test('BUG: a currency code the app does not know (for example "RMB") shows the amount as 0', async ({ page }) => {
    await mockExplain(page, fakeAnswer({}, { amount_due: 212.36, currency: 'RMB' }));
    await paste(page, '電費帳單 應付金額 212.36 元');
    await explain(page);
    await expect(page.locator('.fact').first()).toContainText('212.36');
  });

  test('BUG: a scam link in the sender line is shown on the answer screen', async ({ page }) => {
    await paste(page, 'USPS: package held. Visit https://usps-hold.top');
    await explain(page);
    await expect(page.getByRole('heading', { name: 'This looks like a scam' })).toBeVisible();
    await expect(page.locator('main').getByText(/usps-hold\.top/).filter({ visible: true })).toHaveCount(0);
  });
});

// ---------------------------------------------------------------- files: PDF and photos

test.describe('paper edge: files', () => {
  test.beforeEach(() => desktopOnly());

  test('a text PDF is read on the device, masked, and the file never leaves', async ({ page }) => {
    const w = watch(page);
    const cap = capture(page);
    await page.goto('#/paper');
    await page.locator('input[type=file][accept="application/pdf,.pdf"]').setInputFiles(FIX('text-letter.pdf'));
    const box = page.getByLabel('Is this what it says?');
    await expect(box).toHaveValue(/Amount due: \$87\.45/);
    await expect(page.getByText(/^2 numbers will be hidden before sending: account or case, card$/)).toBeVisible();
    await explain(page);
    await expect(page.getByText('$87.45', { exact: true })).toBeVisible();
    const all = cap.everything();
    expect(all).not.toContain('%PDF');
    expect(all).not.toContain('5512340099');
    expect(flat(all)).not.toContain('4111111111111111');
    expect(Math.max(...cap.reqs.map((r) => r.bytes))).toBeLessThan(2_000);
    w.check();
  });

  test('a 0-byte PDF shows an error and the page keeps working', async ({ page }) => {
    await page.goto('#/paper');
    await page.locator('input[type=file][accept="application/pdf,.pdf"]').setInputFiles({ name: 'empty.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(0) });
    await expect(page.getByRole('alert')).toBeVisible();
    await page.getByLabel('Paste the text').fill('A letter. Amount due $45.10.');
    await expect(page.getByRole('button', { name: 'Done' })).toBeEnabled();
  });

  test('an encrypted PDF shows an error and the page keeps working', async ({ page }) => {
    await page.goto('#/paper');
    await page.locator('input[type=file][accept="application/pdf,.pdf"]').setInputFiles(FIX('encrypted.pdf'));
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Choose a PDF' })).toBeEnabled();
  });

  test('BUG: an encrypted PDF gives the raw pdf.js message instead of a plain one', async ({ page }) => {
    await page.goto('#/paper');
    await page.locator('input[type=file][accept="application/pdf,.pdf"]').setInputFiles(FIX('encrypted.pdf'));
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(page.getByRole('alert')).not.toContainText(/password given|PasswordException|Something went wrong/i);
  });

  test('a non-image file in the photo picker shows an error, not a crash', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto('#/paper');
    await page.locator('input[type=file][accept="image/*"]').setInputFiles({ name: 'notes.png', mimeType: 'image/png', buffer: Buffer.from('this is not an image') });
    await expect(page.getByRole('alert')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('button', { name: 'Take or choose a photo' })).toBeEnabled();
    expect(errors).toEqual([]);
  });

  test('a photo of text is read on the device and the image never leaves', async ({ page }) => {
    test.slow();
    const w = watch(page);
    const cap = capture(page);
    await page.goto('#/paper');
    await page.locator('input[type=file][accept="image/*"]').setInputFiles(FIX('photo-letter.png'));
    const box = page.getByLabel('Is this what it says?');
    await expect(box).toBeVisible({ timeout: 120_000 });
    await expect(box).toHaveValue(/45[.,]80/);
    await explain(page);
    await expect(page.getByText('Test answer: a document Pocket read in test mode.')).toBeVisible();
    expect(cap.reqs.filter((r) => r.method === 'POST').map((r) => r.url)).toEqual([expect.stringMatching(/\/api\/ai\/explain$/)]);
    expect(Math.max(...cap.reqs.map((r) => r.bytes))).toBeLessThan(2_000);
    w.check();
  });

  test('a scanned PDF with no text layer falls back to OCR on the device', async ({ page }) => {
    test.slow();
    const cap = capture(page);
    await page.goto('#/paper');
    await page.locator('input[type=file][accept="application/pdf,.pdf"]').setInputFiles(FIX('scanned.pdf'));
    const box = page.getByLabel('Is this what it says?');
    await expect(box).toBeVisible({ timeout: 120_000 });
    await expect(box).toHaveValue(/64[.,]20/);
    expect(cap.everything()).not.toContain('%PDF');
  });
});
