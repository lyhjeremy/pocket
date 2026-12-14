// Edge cases for the trip money splitter (specs/trip-split.md). Tests named "BUG:" fail until the bug is fixed.
import { test, expect, type Page, type TestInfo } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { balances } from '../shared/src/index';
import { watch, createTrip, setLang } from './helpers';
import { API, seedRates, apiCreateTrip, apiAdd, apiGet, expenseBody, openTrip, overflowing, FIXED_DATE, type ApiTrip } from './edge-trips-api';

test.beforeAll(() => {
  seedRates();
});

const desktopOnly = (info: TestInfo) => test.skip(info.project.name !== 'chromium-desktop', 'Browser-independent check; runs on one project.');
const auth = (k: string) => ({ authorization: `Bearer ${k}` });

// ---------------------------------------------------------------- API

test.describe('API rules', () => {
  test('view key cannot write anything', async ({ request }, info) => {
    desktopOnly(info);
    const t = await apiCreateTrip(request, 'Read only', ['Amy', 'Ben']);
    const add = await apiAdd(request, t, { payer: t.members[0].id, amount_minor: 1000 });
    expect(add.status()).toBe(201);
    const eid = (await add.json()).id;
    const v = auth(t.view);
    const body = await expenseBody(request, t, { payer: t.members[0].id, amount_minor: 500, version: 1 });
    const calls = [
      request.post(`${API}/api/trips/${t.id}/expenses`, { headers: v, data: body }),
      request.put(`${API}/api/trips/${t.id}/expenses/${eid}`, { headers: v, data: body }),
      request.delete(`${API}/api/trips/${t.id}/expenses/${eid}`, { headers: v }),
      request.post(`${API}/api/trips/${t.id}/expenses/${eid}/restore`, { headers: v }),
      request.patch(`${API}/api/trips/${t.id}`, { headers: v, data: { name: 'Hacked', version: 2 } }),
      request.post(`${API}/api/trips/${t.id}/keys`, { headers: v }),
      request.delete(`${API}/api/trips/${t.id}`, { headers: v, data: { confirm_name: 'Read only' } }),
      request.post(`${API}/api/ai/parse-expense`, { headers: v, data: { trip_id: t.id, sentence: 'I paid 10', me: null, today: FIXED_DATE, lang: 'en' } }),
    ];
    for (const r of await Promise.all(calls)) expect(r.status()).toBe(403);
    const g = await (await apiGet(request, t, t.view)).json();
    expect(g.role).toBe('view');
    expect(g.trip.name).toBe('Read only');
    expect(g.expenses).toHaveLength(1);
    expect(JSON.stringify(g)).not.toContain(t.edit);
  });

  test('rotated keys stop the old links', async ({ request }, info) => {
    desktopOnly(info);
    const t = await apiCreateTrip(request, 'Rotate', ['Amy', 'Ben']);
    const r = await request.post(`${API}/api/trips/${t.id}/keys`, { headers: auth(t.edit) });
    const k = await r.json();
    expect((await apiGet(request, t, t.edit)).status()).toBe(401);
    expect((await apiGet(request, t, t.view)).status()).toBe(401);
    expect((await apiGet(request, t, k.edit_key)).status()).toBe(200);
    expect((await (await apiGet(request, t, k.view_key)).json()).role).toBe('view');
  });

  test('trip and member limits', async ({ request }, info) => {
    desktopOnly(info);
    const post = (data: unknown) => request.post(`${API}/api/trips`, { data });
    const mem = (names: string[]) => names.map((name, i) => ({ id: `p${i}`, name, aliases: [] }));
    const base = { name: 'Limits', settle_currency: 'USD', default_currency: 'USD' };
    const many = Array.from({ length: 21 }, (_, i) => `Person ${i + 1}`);
    expect((await post({ ...base, members: mem(many.slice(0, 20)) })).status()).toBe(201);
    expect((await post({ ...base, members: mem(many) })).status()).toBe(400);
    expect((await post({ ...base, members: mem(['Solo']) })).status()).toBe(400);
    expect((await post({ ...base, members: mem(['Amy', ' amy ']) })).status()).toBe(400);
    expect((await post({ ...base, members: mem(['Amy', '   ']) })).status()).toBe(400);
    expect((await post({ ...base, members: mem(['Amy', 'x'.repeat(25)]) })).status()).toBe(400);
    expect((await post({ ...base, members: mem(['陳大文', '🙂🙂 Bo']) })).status()).toBe(201);
    expect((await post({ ...base, name: 'n'.repeat(41), members: mem(['A', 'B']) })).status()).toBe(400);
    expect((await post({ ...base, name: '   ', members: mem(['A', 'B']) })).status()).toBe(400);
    expect((await post({ ...base, settle_currency: 'XYZ', members: mem(['A', 'B']) })).status()).toBe(400);
  });

  test('expense validation rejects bad money', async ({ request }, info) => {
    desktopOnly(info);
    const t = await apiCreateTrip(request, 'Validation', ['Amy', 'Ben', 'Cy']);
    const [a, b, c] = t.members.map((m) => m.id);
    const st = async (o: Parameters<typeof apiAdd>[2]) => (await apiAdd(request, t, o)).status();
    expect(await st({ payer: a, amount_minor: 0 })).toBe(400);
    expect(await st({ payer: a, amount_minor: -500 })).toBe(400);
    expect(await st({ payer: a, amount_minor: 10.5 })).toBe(400);
    expect(await st({ payer: a, amount_minor: 1e20 })).toBe(400);
    expect(await st({ payer: 'nobody', amount_minor: 100 })).toBe(400);
    expect(await st({ payer: a, amount_minor: 100, split: [] })).toBe(400);
    expect(await st({ payer: a, amount_minor: 100, split_mode: 'shares', split: [{ member_id: a, weight: 0 }, { member_id: b, weight: 1 }] })).toBe(400);
    expect(await st({ payer: a, amount_minor: 100, split_mode: 'exact', split: [{ member_id: a, amount_minor: 60 }, { member_id: b, amount_minor: 30 }] })).toBe(400);
    expect(await st({ payer: a, amount_minor: 100, override: { settle_minor: 99 } })).toBe(400);
    expect(await st({ payer: a, amount_minor: 100, override: { shares_minor: [{ member_id: a, settle_minor: 100 }] } })).toBe(400);
    expect(await st({ payer: a, amount_minor: 100, currency: 'JPY', rate_source: 'manual', rate: '0.01' })).toBe(400); // ECB currency needs the ECB rate
    expect(await st({ payer: a, amount_minor: 100, currency: 'TWD', rate_source: 'manual', rate: '0' })).toBe(400);
    expect(await st({ payer: a, amount_minor: 100, currency: 'TWD', rate_source: 'manual', rate: '-1' })).toBe(400);
    expect(await st({ payer: a, amount_minor: 100, currency: 'TWD', rate_source: 'manual', rate: 'abc' })).toBe(400);
    expect(await st({ payer: a, amount_minor: 100, kind: 'transfer', split_mode: 'exact', split: [{ member_id: a, amount_minor: 100 }] })).toBe(400);
    // Payer outside the split is fine.
    expect(await st({ payer: c, amount_minor: 100, split: [{ member_id: a, weight: 1 }, { member_id: b, weight: 1 }] })).toBe(201);
  });

  test('a typed rate that rounds to zero is refused', async ({ request }, info) => {
    desktopOnly(info);
    const t = await apiCreateTrip(request, 'Tiny rate', ['Amy', 'Ben']);
    const r = await apiAdd(request, t, { payer: t.members[0].id, amount_minor: 90000, currency: 'TWD', rate_source: 'manual', rate: '0.0000000000001' });
    // At HEAD (ef2a134) parseRate rounded 13 decimals to 0 without the "must be positive" check and the Worker saved settle_minor 0.
    expect(r.status(), 'a zero rate must be rejected').toBe(400);
  });

  test('balances sum to zero across currencies, modes and decimals', async ({ request }, info) => {
    desktopOnly(info);
    const t = await apiCreateTrip(request, 'Mixed', ['Amy', 'Ben', 'Cy', 'Di', 'Ed'], 'HKD');
    const ids = t.members.map((m) => m.id);
    const add = async (o: Parameters<typeof apiAdd>[2]) => expect((await apiAdd(request, t, o)).status(), JSON.stringify(o)).toBe(201);
    await add({ payer: ids[0], amount_minor: 3000, currency: 'JPY' });
    await add({ payer: ids[1], amount_minor: 45001, currency: 'KRW', split_mode: 'shares', split: [{ member_id: ids[0], weight: 3 }, { member_id: ids[2], weight: 1 }, { member_id: ids[3], weight: 7 }] });
    await add({ payer: ids[2], amount_minor: 1234, currency: 'KWD', rate_source: 'manual', rate: '25.3333333333' });
    await add({ payer: ids[3], amount_minor: 99999, currency: 'TWD', rate_source: 'manual', rate: '0.243' });
    await add({ payer: ids[4], amount_minor: 1000000000000, currency: 'HKD' }); // 10 billion
    await add({ payer: ids[0], amount_minor: 1001, currency: 'USD', split_mode: 'exact', split: [{ member_id: ids[1], amount_minor: 333 }, { member_id: ids[2], amount_minor: 334 }, { member_id: ids[3], amount_minor: 334 }] });
    await add({ payer: ids[1], amount_minor: 7, currency: 'HKD' });
    const g = await (await apiGet(request, t)).json();
    for (const e of g.expenses) expect(e.shares_minor.reduce((s: number, x: { settle_minor: number }) => s + x.settle_minor, 0)).toBe(e.settle_minor);
    const bal = balances(ids, g.expenses);
    expect([...bal.values()].reduce((a, b) => a + b, 0)).toBe(0);
  });

  test('BUG: exact split can give a member a negative share', async ({ request, page }, info) => {
    desktopOnly(info);
    const names = Array.from({ length: 20 }, (_, i) => `P${i + 1}`);
    const t = await apiCreateTrip(request, 'Exact pennies', names, 'USD');
    // 1 JPY each for 20 people at the ECB rate 0.0064: each share rounds to 1 cent, the total to 13, and the 7-cent gap lands on one person.
    const split = t.members.map((m) => ({ member_id: m.id, amount_minor: 1 }));
    const r = await apiAdd(request, t, { payer: t.members[1].id, amount_minor: 20, currency: 'JPY', split_mode: 'exact', split });
    expect(r.status()).toBe(201);
    const g = await (await apiGet(request, t)).json();
    const shares = g.expenses[0].shares_minor.map((s: { settle_minor: number }) => s.settle_minor);
    await openTrip(page, t, { me: t.members[0].id });
    await page.goto(`#/trips/${t.id}/e/${g.expenses[0].id}`);
    await expect(page.getByRole('heading', { name: 'Test cost' })).toBeVisible();
    expect(Math.min(...shares), `shares ${shares.join(',')}`).toBeGreaterThanOrEqual(0);
  });

  test('1,000 costs per trip, deleted ones included', async ({ request }, info) => {
    desktopOnly(info);
    test.setTimeout(240_000);
    const t = await apiCreateTrip(request, 'Thousand', ['Amy', 'Ben']);
    const body = await expenseBody(request, t, { payer: t.members[0].id, amount_minor: 101 });
    let first = '';
    for (let i = 0; i < 1000; i += 20) {
      const rs = await Promise.all(Array.from({ length: 20 }, () => request.post(`${API}/api/trips/${t.id}/expenses`, { headers: auth(t.edit), data: body })));
      for (const r of rs) expect(r.status()).toBe(201);
      if (!first) first = (await rs[0].json()).id;
    }
    expect((await request.delete(`${API}/api/trips/${t.id}/expenses/${first}`, { headers: auth(t.edit) })).status()).toBe(200);
    const over = await request.post(`${API}/api/trips/${t.id}/expenses`, { headers: auth(t.edit), data: body });
    expect(over.status()).toBe(400);
    expect((await over.json()).error).toBe('too_many_expenses');
    const g = await (await apiGet(request, t)).json();
    expect(g.expenses).toHaveLength(1000);
    const bal = balances(t.members.map((m) => m.id), g.expenses);
    expect(bal.get(t.members[0].id)).toBe(999 * 50); // 101 splits 51/50, so Amy gains 50 per live cost
  });
});

// ---------------------------------------------------------------- Creating trips

test.describe('new trip form', () => {
  test('20 people is the cap, names in any script, blanks ignored, duplicates caught', async ({ page }) => {
    const w = watch(page);
    await page.goto('#/trips/new');
    await page.getByLabel('Trip name').fill('Twenty');
    const names = ['陳大文', '🙂 Bo', 'Ａｍｙ', 'Zoë', 'x'.repeat(24), ...Array.from({ length: 15 }, (_, i) => `Friend ${i + 6}`)];
    for (let i = 0; i < 20; i++) {
      if (i >= 2) await page.getByRole('button', { name: 'Add person' }).click();
      await page.getByLabel(`Name ${i + 1}`).fill(names[i]);
    }
    await expect(page.getByRole('button', { name: 'Add person' })).toHaveCount(0);
    await expect(page.getByLabel('Name 5')).toHaveValue('x'.repeat(24));
    await page.getByLabel('Name 5').fill('y'.repeat(30));
    await expect(page.getByLabel('Name 5')).toHaveValue('y'.repeat(24));
    // A duplicate in another case blocks the form.
    await page.getByLabel('Name 20').fill('  zoë ');
    await expect(page.getByText('Two people have the same name.')).toBeVisible();
    // Whitespace only counts as blank and is left out.
    await page.getByLabel('Name 20').fill('   ');
    await expect(page.getByText('Two people have the same name.')).toHaveCount(0);
    await page.getByRole('button', { name: 'Create trip' }).click();
    await expect(page.getByRole('heading', { name: 'Share Twenty' })).toBeVisible();
    await page.getByRole('link', { name: 'Go to the trip' }).click();
    await expect(page.getByRole('heading', { name: 'Which one are you?' })).toBeVisible();
    await expect(page.locator('.choice')).toHaveCount(19);
    expect(await overflowing(page)).toEqual([]);
    w.check();
  });

  test('one person or a blank trip name is refused', async ({ page }) => {
    await page.goto('#/trips/new');
    await page.getByLabel('Trip name').fill('   ');
    await page.getByLabel('Name 1').fill('Solo');
    await page.getByRole('button', { name: 'Create trip' }).click();
    await expect(page.getByText('Give the trip a name.')).toBeVisible();
    await expect(page.getByText('Add at least two people.')).toBeVisible();
    await expect(page).toHaveURL(/#\/trips\/new$/);
    await page.getByLabel('Trip name').fill('n'.repeat(60));
    await expect(page.getByLabel('Trip name')).toHaveValue('n'.repeat(40));
  });

  test('place guesses the default currency', async ({ page }) => {
    await page.goto('#/trips/new');
    const cases: [string, string][] = [['東京', 'JPY'], ['Hong Kong and Shenzhen', 'HKD'], ['Taipei', 'TWD'], ['首爾', 'KRW'], ['Macau', 'MOP']];
    for (const [place, cur] of cases) {
      await page.getByLabel('Where (optional)').fill(place);
      await expect(page.getByLabel('Most costs are in'), place).toHaveValue(cur);
    }
  });

  test('BUG: place "Fukuoka" guesses British pounds', async ({ page }) => {
    await page.goto('#/trips/new');
    await page.getByLabel('Where (optional)').fill('Fukuoka');
    // /uk/ in the London pattern matches inside "Fukuoka" (and "Milwaukee", "Ukraine").
    await expect(page.getByLabel('Most costs are in')).not.toHaveValue('GBP');
  });
});

// ---------------------------------------------------------------- Expenses through the form

async function formFor(page: Page, t: ApiTrip) {
  await page.goto(`#/trips/${t.id}/add`);
  await page.getByRole('tab', { name: 'Fill in myself' }).click();
  await expect(page.getByRole('heading', { name: 'Check and save' })).toBeVisible();
}

test.describe('expense form', () => {
  test('zero, negative, text and too many decimals cannot be saved', async ({ page, request }) => {
    const t = await apiCreateTrip(request, 'Amounts', ['Amy', 'Ben'], 'USD', 'JPY');
    await openTrip(page, t, { me: t.members[0].id });
    await formFor(page, t);
    await page.getByLabel('What for').fill('Snacks');
    const save = page.getByRole('button', { name: 'Save' });
    for (const v of ['0', '-5', 'abc', '1500.5', '']) {
      await page.getByLabel('Amount').fill(v);
      await expect(save, `JPY amount "${v}"`).toBeDisabled();
    }
    await page.getByLabel('Currency').selectOption('USD');
    await page.getByLabel('Amount').fill('12.345');
    await expect(save).toBeDisabled();
    await page.getByLabel('Currency').selectOption('KWD');
    await page.getByLabel('1 KWD = ? USD').fill('3.25');
    await page.getByLabel('Amount').fill('1.2345');
    await expect(save).toBeDisabled();
    await page.getByLabel('Amount').fill('1.234');
    await expect(page.getByText('In USD: $4.01')).toBeVisible();
    await expect(save).toBeEnabled();
  });

  test('typed rates: zero, negative and text are refused; KRW and KWD decimals', async ({ page, request }) => {
    const w = watch(page);
    const t = await apiCreateTrip(request, 'Rates', ['Amy', 'Ben'], 'USD');
    await openTrip(page, t, { me: t.members[0].id });
    await formFor(page, t);
    await page.getByLabel('What for').fill('Pho');
    await page.getByLabel('Amount').fill('250000');
    await page.getByLabel('Currency').selectOption('VND');
    await expect(page.getByText('The ECB does not publish VND.', { exact: false })).toBeVisible();
    const save = page.getByRole('button', { name: 'Save' });
    for (const r of ['0', '-0.00004', 'abc', '0,00004', '']) {
      await page.getByLabel('1 VND = ? USD').fill(r);
      await expect(save, `rate "${r}"`).toBeDisabled();
    }
    await page.getByLabel('1 VND = ? USD').fill('0.00004');
    await expect(page.getByText('In USD: $10.00')).toBeVisible();
    await save.click();
    await expect(page.getByText('Pho')).toBeVisible();
    // KRW has no decimals and uses the ECB rate.
    await formFor(page, t);
    await page.getByLabel('What for').fill('Bibimbap');
    await page.getByLabel('Currency').selectOption('KRW');
    await page.getByLabel('Amount').fill('14,500');
    await expect(page.getByText(/ECB rate for/)).toBeVisible();
    await expect(page.getByText('In USD: $10.00')).toBeVisible();
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Bibimbap')).toBeVisible();
    const g = await (await apiGet(request, t)).json();
    const bib = g.expenses.find((e: { description: string }) => e.description === 'Bibimbap');
    expect(bib).toMatchObject({ amount_minor: 14500, currency: 'KRW', settle_minor: 1000, rate_source: 'ecb' });
    const pho = g.expenses.find((e: { description: string }) => e.description === 'Pho');
    expect(pho).toMatchObject({ amount_minor: 250000, rate: '0.00004', rate_source: 'manual', rate_entered_by: 'Amy', settle_minor: 1000 });
    w.check();
  });

  test('exact split that does not add up, everyone excluded, payer outside the split', async ({ page, request }) => {
    const t = await apiCreateTrip(request, 'Splits', ['Amy', 'Ben', 'Cy'], 'KWD');
    await openTrip(page, t, { me: t.members[0].id });
    await formFor(page, t);
    await page.getByLabel('What for').fill('Dinner');
    await page.getByLabel('Amount').fill('10.000');
    const save = page.getByRole('button', { name: 'Save' });
    await page.getByRole('radio', { name: 'Exact amounts' }).click();
    await page.getByLabel('Amy KWD').fill('3.333');
    await page.getByLabel('Ben KWD').fill('3.333');
    await page.getByLabel('Cy KWD').fill('3.333');
    await expect(page.getByText(/0\.001.*left to assign/)).toBeVisible();
    await expect(save).toBeDisabled();
    await page.getByLabel('Cy KWD').fill('3.3345');
    await expect(save).toBeDisabled();
    await page.getByLabel('Cy KWD').fill('3.334');
    await expect(save).toBeEnabled();
    // Nobody in the split.
    await page.getByRole('radio', { name: 'Equally' }).click();
    for (const n of ['Amy', 'Ben', 'Cy']) await page.getByRole('checkbox', { name: n }).uncheck();
    await expect(page.getByText('Pick at least one person.')).toBeVisible();
    await expect(save).toBeDisabled();
    // Amy pays for Ben and Cy only.
    await page.getByRole('checkbox', { name: 'Ben' }).check();
    await page.getByRole('checkbox', { name: 'Cy' }).check();
    await save.click();
    await expect(page.getByText('Dinner')).toBeVisible();
    await expect(page.locator('.bal-amt')).toHaveText([/10\.000/, /5\.000/, /5\.000/]);
  });

  test('shares: a weight of 0 is not possible, weights split the cost', async ({ page, request }) => {
    const t = await apiCreateTrip(request, 'Shares', ['Amy', 'Ben', 'Cy'], 'HKD');
    await openTrip(page, t, { me: t.members[0].id });
    await formFor(page, t);
    await page.getByLabel('What for').fill('Hotel');
    await page.getByLabel('Amount').fill('1000');
    await page.getByRole('radio', { name: 'By shares' }).click();
    await page.getByLabel(/^Ben: /).fill('0');
    await expect(page.getByLabel(/^Ben: /)).toHaveValue('1');
    await page.getByLabel(/^Cy: /).fill('2');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Hotel')).toBeVisible();
    const g = await (await apiGet(request, t)).json();
    expect(g.expenses[0].shares_minor.map((s: { settle_minor: number }) => s.settle_minor)).toEqual([25000, 25000, 50000]);
  });

  test('BUG: a shares weight cannot be cleared and retyped', async ({ page, request }) => {
    const t = await apiCreateTrip(request, 'Weights', ['Amy', 'Ben'], 'HKD');
    await openTrip(page, t, { me: t.members[0].id });
    await formFor(page, t);
    await page.getByRole('radio', { name: 'By shares' }).click();
    const ben = page.getByLabel(/^Ben: /);
    // Clearing the field (fill('') works the same on every OS; End does not move the caret on macOS).
    await ben.fill('');
    await ben.pressSequentially('3');
    // The field snaps back to 1 the moment it is empty, so typing 3 gives 13.
    await expect(ben).toHaveValue('3');
  });

  test('10 billion, 0-decimal and 3-decimal currencies display and balance', async ({ page, request }) => {
    const w = watch(page);
    const t = await apiCreateTrip(request, 'Big money', ['Amy', 'Ben', 'Cy'], 'JPY');
    const [a, b, c] = t.members.map((m) => m.id);
    expect((await apiAdd(request, t, { payer: a, amount_minor: 10_000_000_000, description: 'Island' })).status()).toBe(201);
    expect((await apiAdd(request, t, { payer: b, amount_minor: 1_000_000_000_000, currency: 'USD', description: 'Jet' })).status()).toBe(201);
    expect((await apiAdd(request, t, { payer: c, amount_minor: 1001, currency: 'KWD', rate_source: 'manual', rate: '507.1', description: 'Tea' })).status()).toBe(201);
    await openTrip(page, t, { me: a });
    await expect(page.getByText('Jet')).toBeVisible();
    await expect(page.getByText('$10,000,000,000.00')).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0); // no "balances do not add up"
    const g = await (await apiGet(request, t)).json();
    expect([...balances([a, b, c], g.expenses).values()].reduce((x, y) => x + y, 0)).toBe(0);
    const jet = g.expenses.find((e: { description: string }) => e.description === 'Jet');
    await page.goto(`#/trips/${t.id}/e/${jet.id}`);
    await expect(page.getByRole('heading', { name: 'Jet' })).toBeVisible();
    expect(await overflowing(page)).toEqual([]);
    await page.goto(`#/trips/${t.id}/settle`);
    await expect(page.getByText('This is the smallest number of payments that settles everyone.')).toBeVisible();
    expect(await overflowing(page)).toEqual([]);
    w.check();
  });

  test('BUG: a 120-character description without spaces overflows the list', async ({ page, request }) => {
    const t = await apiCreateTrip(request, 'Long text', ['Amy', 'Ben'], 'USD');
    const long = 'https://example.com/receipts/' + 'a'.repeat(91);
    expect((await apiAdd(request, t, { payer: t.members[0].id, amount_minor: 123456789, description: long })).status()).toBe(201);
    await openTrip(page, t, { me: t.members[0].id });
    await expect(page.getByText(long)).toBeVisible();
    expect(await overflowing(page)).toEqual([]);
  });

  test('edit keeps the stored rate, delete and restore', async ({ page, request }) => {
    const t = await apiCreateTrip(request, 'Edits', ['Amy', 'Ben'], 'USD');
    expect((await apiAdd(request, t, { payer: t.members[0].id, amount_minor: 3000, currency: 'JPY', description: 'Ramen' })).status()).toBe(201);
    await openTrip(page, t, { me: t.members[0].id });
    await page.getByText('Ramen').click();
    await page.getByRole('link', { name: 'Edit', exact: true }).click();
    await page.getByLabel('What for').fill('Ramen and gyoza');
    await expect(page.getByText(/ECB rate for/)).toBeVisible();
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Ramen and gyoza')).toBeVisible();
    const e = (await (await apiGet(request, t)).json()).expenses[0];
    expect(e).toMatchObject({ rate: '0.0064', rate_date: FIXED_DATE, settle_minor: 1920, version: 2 });
    await page.getByText('Ramen and gyoza').click();
    await page.getByRole('button', { name: 'Delete' }).click();
    await expect(page.getByText('No costs yet. Add the first one.')).toBeVisible();
    await expect(page.locator('.bal-amt').first()).toHaveText('$0.00');
    await page.goto(`#/trips/${t.id}/deleted`);
    await expect(page.getByText('30 days left')).toBeVisible();
    await page.getByRole('button', { name: 'Restore' }).click();
    await page.goto(`#/trips/${t.id}`);
    await expect(page.getByText('Ramen and gyoza')).toBeVisible();
  });
});

// ---------------------------------------------------------------- Adding by sentence (mock AI)

async function readSentence(page: Page, t: ApiTrip, sentence: string) {
  await page.goto(`#/trips/${t.id}/add`);
  await page.getByLabel('Say what happened').fill(sentence);
  await page.getByRole('button', { name: 'Read it' }).click();
}

test.describe('sentence entry', () => {
  test('a "$" in a yen trip and a missing amount are highlighted', async ({ page, request }) => {
    const w = watch(page);
    const t = await apiCreateTrip(request, 'Osaka', ['Amy', 'Ben'], 'USD', 'JPY', 'Osaka');
    await openTrip(page, t, { me: t.members[1].id });
    await readSentence(page, t, 'I paid $640 for the taxi');
    await expect(page.getByRole('heading', { name: 'Check and save' })).toBeVisible();
    await expect(page.getByText('Pocket was not sure about the highlighted fields.')).toBeVisible();
    await expect(page.getByLabel('Currency')).toHaveClass(/unsure/);
    await expect(page.getByLabel('Amount')).not.toHaveClass(/unsure/);
    await expect(page.getByLabel('Paid by')).toHaveValue(t.members[1].id);
    await page.getByRole('button', { name: 'Back' }).click();
    await page.getByLabel('Say what happened').fill('Ben paid for everyone');
    await page.getByRole('button', { name: 'Read it' }).click();
    await expect(page.getByLabel('Amount')).toHaveClass(/unsure/);
    await expect(page.getByLabel('Amount')).toHaveValue('');
    await expect(page.getByRole('button', { name: 'Save' })).toBeDisabled();
    w.check();
  });

  test('BUG: an amount with more decimals than the currency is rounded without a highlight', async ({ page, request }) => {
    const t = await apiCreateTrip(request, 'Decimals', ['Amy', 'Ben'], 'USD');
    await openTrip(page, t, { me: t.members[0].id });
    await readSentence(page, t, 'I paid 12.345 for lunch');
    await expect(page.getByRole('heading', { name: 'Check and save' })).toBeVisible();
    // The AI said 12.345 USD; draftFromT1 rounds it to a whole cent and does not mark it unsure.
    await expect(page.getByLabel('Amount')).toHaveClass(/unsure/);
  });

  test('AI out of budget or down: the message shows and the form still works', async ({ page, request }) => {
    const t = await apiCreateTrip(request, 'No AI', ['Amy', 'Ben'], 'USD');
    await openTrip(page, t, { me: t.members[0].id });
    let mode = 'budget_used';
    await page.route('**/api/ai/parse-expense', (r) => r.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: mode }) }));
    await readSentence(page, t, 'I paid 20 for coffee');
    await expect(page.getByText("Pocket's free AI allowance for today is used up.", { exact: false })).toBeVisible();
    mode = 'ai_unavailable';
    await page.getByRole('button', { name: 'Read it' }).click();
    await expect(page.getByText("Pocket's AI can't answer right now.", { exact: false })).toBeVisible();
    await page.getByRole('button', { name: 'Fill in myself' }).last().click();
    await expect(page.getByRole('heading', { name: 'Check and save' })).toBeVisible();
    await page.getByLabel('What for').fill('Coffee');
    await page.getByLabel('Amount').fill('20');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Coffee')).toBeVisible();
  });

  test('BUG: a draft with a currency Pocket does not know crashes the review screen', async ({ page, request }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    const t = await apiCreateTrip(request, 'Odd draft', ['Amy', 'Ben'], 'USD');
    await openTrip(page, t, { me: t.members[0].id });
    // The spec has the app validate the AI result itself; a bad field should be left empty with a note.
    await page.route('**/api/ai/parse-expense', (r) =>
      r.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ draft: { payer_id: 'ghost', amount_minor: -5, currency: 'XYZ', date: '2026-02-30', description: 'Odd', split_mode: 'equal', split: [{ member_id: 'ghost', weight: 1 }], unsure: [], notes: [] }, provider: 'mock', model: 'mock' }),
      }),
    );
    await readSentence(page, t, 'I paid 20 for something odd');
    await page.waitForTimeout(1500);
    expect(errors).toEqual([]);
    await expect(page.getByRole('heading', { name: 'Check and save' })).toBeVisible();
  });

  test('BUG: a parse that never answers leaves the screen on "Reading" with no way out', async ({ page, request }, info) => {
    desktopOnly(info);
    test.setTimeout(90_000);
    const t = await apiCreateTrip(request, 'Slow AI', ['Amy', 'Ben'], 'USD');
    await openTrip(page, t, { me: t.members[0].id });
    await page.route('**/api/ai/parse-expense', () => {
      /* never answer */
    });
    await readSentence(page, t, 'I paid 20 for coffee');
    await expect(page.getByRole('button', { name: 'Reading' })).toBeDisabled();
    // No timeout or cancel exists in AddCost.readSentence or the Worker's runTask; after 45 seconds it is still spinning.
    await expect(page.getByRole('button', { name: 'Read it' })).toBeEnabled({ timeout: 45_000 });
  });

  test('a 300-character Chinese sentence is accepted; 301 is cut by the box', async ({ page, request }) => {
    const t = await apiCreateTrip(request, '長句', ['阿美', '阿明'], 'HKD');
    await openTrip(page, t, { me: t.members[0].id });
    const s = '我付咗' + '一'.repeat(290) + '1234港幣';
    await page.goto(`#/trips/${t.id}/add`);
    await page.getByLabel('Say what happened').fill(s + '多');
    await expect(page.getByLabel('Say what happened')).toHaveValue((s + '多').slice(0, 300));
    await page.getByRole('button', { name: 'Read it' }).click();
    await expect(page.getByRole('heading', { name: 'Check and save' })).toBeVisible();
  });
});

// ---------------------------------------------------------------- Settle up

test.describe('settle up', () => {
  test('fewest payments, mark paid, all settled, balances back to zero', async ({ page, request }) => {
    const w = watch(page);
    const t = await apiCreateTrip(request, 'Settle', ['Amy', 'Ben', 'Cy', 'Di', 'Ed'], 'USD');
    const [a, b, c, d, e] = t.members.map((m) => m.id);
    // Balances: Amy +50, Ben +30, Cy -50, Di -20, Ed -10. Fewest payments: 3 (Cy pays Amy; Di and Ed pay Ben).
    await apiAdd(request, t, { payer: a, amount_minor: 5000, split_mode: 'exact', split: [{ member_id: c, amount_minor: 5000 }] });
    await apiAdd(request, t, { payer: b, amount_minor: 3000, split_mode: 'exact', split: [{ member_id: d, amount_minor: 2000 }, { member_id: e, amount_minor: 1000 }] });
    await openTrip(page, t, { me: a });
    await page.getByRole('link', { name: 'Settle up' }).click();
    await expect(page.getByText('This is the smallest number of payments that settles everyone.')).toBeVisible();
    await expect(page.locator('main .pay-text .item-title')).toHaveText(['Cy pays Amy', 'Di pays Ben', 'Ed pays Ben']);
    await expect(page.locator('main .pay-text b')).toHaveText(['$50.00', '$20.00', '$10.00']);
    const pays = page.getByRole('button', { name: 'Mark paid' });
    while ((await pays.count()) > 0) {
      const before = await pays.count();
      await pays.first().click();
      await expect(pays).toHaveCount(before - 1);
    }
    await expect(page.getByRole('heading', { name: 'All settled.' })).toBeVisible();
    const g = await (await apiGet(request, t)).json();
    expect(g.expenses.filter((x: { kind: string }) => x.kind === 'transfer')).toHaveLength(3);
    expect([...balances(t.members.map((m) => m.id), g.expenses).values()]).toEqual([0, 0, 0, 0, 0]);
    // Deleting a transfer brings the debt back.
    const tr = g.expenses.find((x: { kind: string; payer_id: string }) => x.kind === 'transfer' && x.payer_id === c);
    await page.goto(`#/trips/${t.id}/e/${tr.id}`);
    await expect(page.getByRole('link', { name: 'Edit', exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Delete' }).click();
    await expect(page).toHaveURL(new RegExp(`#/trips/${t.id}$`));
    await page.goto(`#/trips/${t.id}/settle`);
    await expect(page.locator('main .pay-text .item-title')).toHaveText(['Cy pays Amy']);
    w.check();
  });

  test('rounding: 100.00 among 3, and 20 people with all balances non-zero', async ({ page, request }) => {
    const names = Array.from({ length: 20 }, (_, i) => `Pal ${i + 1}`);
    const t = await apiCreateTrip(request, 'Twenty settle', names, 'JPY');
    const ids = t.members.map((m) => m.id);
    for (let i = 0; i < 20; i++) {
      const split = ids.filter((_, j) => j !== i && (j + i) % 3 !== 0).map((id, k) => ({ member_id: id, weight: 1 + ((k + i) % 4) }));
      expect((await apiAdd(request, t, { payer: ids[i], amount_minor: 1003 * (i + 7), split_mode: 'shares', split })).status()).toBe(201);
    }
    await openTrip(page, t, { me: ids[0] });
    const g = await (await apiGet(request, t)).json();
    const bal = balances(ids, g.expenses);
    expect([...bal.values()].reduce((x, y) => x + y, 0)).toBe(0);
    const t0 = Date.now();
    await page.goto(`#/trips/${t.id}/settle`);
    await expect(page.getByText('This is the smallest number of payments that settles everyone.')).toBeVisible();
    expect(Date.now() - t0).toBeLessThan(5000);
    const n = await page.getByRole('button', { name: 'Mark paid' }).count();
    expect(n).toBeLessThanOrEqual(19);
    expect(n).toBeGreaterThan(0);
  });

  test.describe('in Hong Kong after midnight', () => {
    test.use({ timezoneId: 'Asia/Hong_Kong' });
    test('BUG: "Mark paid" dates the payment in UTC, not the device day', async ({ page, request }, info) => {
      desktopOnly(info);
      const t = await apiCreateTrip(request, 'Late night', ['Amy', 'Ben'], 'HKD');
      await apiAdd(request, t, { payer: t.members[0].id, amount_minor: 10000 });
      // 01:30 on 14 Dec in Hong Kong is still 13 Dec in UTC.
      await page.clock.setFixedTime(new Date('2026-12-13T17:30:00Z'));
      await openTrip(page, t, { me: t.members[0].id });
      expect(await page.evaluate(() => new Date().getDate())).toBe(14);
      await page.goto(`#/trips/${t.id}/settle`);
      await page.getByRole('button', { name: 'Mark paid' }).click();
      await expect(page.getByRole('heading', { name: 'All settled.' })).toBeVisible();
      const g = await (await apiGet(request, t)).json();
      const tr = g.expenses.find((x: { kind: string }) => x.kind === 'transfer');
      // TripRoutes.tsx markPaid uses new Date().toISOString().slice(0, 10) instead of todayLocal().
      expect(tr.date).toBe('2026-12-14');
    });
  });

  test('BUG: the settle-up screen has no ECB rate line', async ({ page, request }) => {
    const t = await apiCreateTrip(request, 'ECB line', ['Amy', 'Ben'], 'USD');
    await apiAdd(request, t, { payer: t.members[0].id, amount_minor: 3000, currency: 'JPY' });
    await openTrip(page, t, { me: t.members[0].id });
    await expect(page.getByText('Converted at European Central Bank reference rates.', { exact: false })).toBeVisible();
    await page.goto(`#/trips/${t.id}/settle`);
    await expect(page.getByText('This is the smallest number of payments that settles everyone.')).toBeVisible();
    await expect(page.getByText('Converted at European Central Bank reference rates.', { exact: false })).toBeVisible();
  });
});

// ---------------------------------------------------------------- Links, identity and concurrency

test.describe('links', () => {
  test('view link: no edit controls anywhere, not asked who they are', async ({ page, request }) => {
    const w = watch(page);
    const t = await apiCreateTrip(request, 'Viewing', ['Amy', 'Ben'], 'USD');
    await apiAdd(request, t, { payer: t.members[0].id, amount_minor: 4200, description: 'Museum' });
    await openTrip(page, t, { kind: 'view' });
    await expect(page.getByText('You are viewing this trip.', { exact: false })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Which one are you?' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Add a cost' })).toHaveCount(0);
    await page.goto(`#/trips/${t.id}/add`);
    await expect(page.getByLabel('Say what happened')).toHaveCount(0);
    await page.goto(`#/trips/${t.id}`);
    await page.getByText('Museum').click();
    await expect(page.getByRole('heading', { name: 'Museum' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Delete' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Edit', exact: true })).toHaveCount(0);
    const eid = page.url().split('/e/')[1];
    await page.goto(`#/trips/${t.id}/e/${eid}/edit`);
    await expect(page.getByLabel('What for')).toHaveCount(0);
    await page.goto(`#/trips/${t.id}/settle`);
    await expect(page.getByText('Ben pays Amy')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Mark paid' })).toHaveCount(0);
    await page.goto(`#/trips/${t.id}/menu`);
    await expect(page.getByRole('button', { name: 'Export CSV' })).toBeVisible();
    for (const b of ['Make new links', 'Delete trip', 'Save']) await expect(page.getByRole('button', { name: b })).toHaveCount(0);
    await expect(page.getByLabel('Trip name')).toHaveCount(0);
    await page.goto('#/trips');
    await expect(page.getByText('View only')).toBeVisible();
    w.check();
  });

  test('BUG: opening the view link on a device that has the edit link takes away editing', async ({ page, request }) => {
    const t = await apiCreateTrip(request, 'Downgrade', ['Amy', 'Ben'], 'USD');
    await openTrip(page, t, { me: t.members[0].id });
    await expect(page.getByRole('link', { name: 'Add a cost' })).toBeVisible();
    // Someone posts the view link in the group chat and Amy taps it. App.tsx rememberTrip() overwrites the saved edit key.
    await page.goto('about:blank');
    await page.goto(`#v=${t.id}.${t.view}`);
    await expect(page).toHaveURL(new RegExp(`#/trips/${t.id}$`));
    await expect(page.getByRole('heading', { name: 'Downgrade' })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Downgrade' })).toBeVisible();
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('pocket.trips') ?? '[]')[0]?.kind);
    expect(saved, 'kind of the key this device keeps').toBe('edit');
    await expect(page.getByRole('link', { name: 'Add a cost' })).toBeVisible();
  });

  test('BUG: an old link after "Make new links" shows a raw error code instead of a plain message', async ({ page, browser, request }) => {
    const t = await apiCreateTrip(request, 'Rotated', ['Amy', 'Ben'], 'USD');
    const other = await browser.newContext();
    const p2 = await other.newPage();
    await openTrip(p2, t, { me: t.members[1].id });
    await expect(p2.getByRole('heading', { name: 'Rotated' })).toBeVisible();
    await openTrip(page, t, { me: t.members[0].id });
    await page.goto(`#/trips/${t.id}/menu`);
    await page.getByRole('button', { name: 'Make new links' }).click();
    await expect(page.getByLabel('Edit link')).toHaveValue(/#t=/);
    const fresh = await page.getByLabel('Edit link').inputValue();
    expect(fresh).not.toContain(t.edit);
    // The editor's own device keeps working with the new key.
    await page.goto(`#/trips/${t.id}`);
    await expect(page.getByRole('link', { name: 'Add a cost' })).toBeVisible();
    // Ben's device still has the old key.
    await p2.reload();
    await expect(p2.getByRole('alert')).toBeVisible();
    await expect(p2.getByRole('alert')).not.toContainText('bad_key');
    await expect(p2.getByRole('alert')).toHaveText('This trip no longer exists, or the link has changed.');
    await other.close();
  });

  test('malformed #t= and #v= hashes do not crash or save anything', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    const bad = ['#t=', '#t=abc', '#t=aaaaaaaaaaaaaaaa', '#t=AAAAAAAAAAAAAAAA.' + 'k'.repeat(43), '#t=aaaaaaaaaaaaaaaa.' + 'k'.repeat(42), '#v=aaaaaaaaaaaaaaaa.' + 'k'.repeat(44), '#t=aaaaaaaaaaaaaaaa.' + 'k'.repeat(42) + '%', '#/trips/aaaaaaaaaaaaaaaa'];
    for (const h of bad) {
      await page.goto(h);
      await expect(page.locator('main')).toBeVisible();
    }
    await expect(page.getByText('This trip no longer exists, or the link has changed.')).toBeVisible();
    await page.goto('#/trips');
    await expect(page.getByText('No trips on this device yet.')).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('who-are-you: asked once, changeable from the menu', async ({ page, request }) => {
    const t = await apiCreateTrip(request, 'Who', ['Amy', 'Ben', 'Cy'], 'USD');
    await openTrip(page, t);
    await expect(page.getByRole('heading', { name: 'Which one are you?' })).toBeVisible();
    await page.getByRole('button', { name: 'Cy' }).click();
    await expect(page.getByRole('heading', { name: 'Who' })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Who' })).toBeVisible();
    await page.goto(`#/trips/${t.id}/menu`);
    await expect(page.getByRole('heading', { name: 'I am Cy' })).toBeVisible();
    await page.getByRole('link', { name: 'Change who I am' }).click();
    await page.getByRole('button', { name: 'Ben' }).click();
    await page.goto(`#/trips/${t.id}/add`);
    await page.getByRole('tab', { name: 'Fill in myself' }).click();
    await expect(page.getByLabel('Paid by')).toHaveValue(t.members[1].id);
  });

  test('another device sees a new cost after the 30-second poll', async ({ page, browser, request }) => {
    const t = await apiCreateTrip(request, 'Poll', ['Amy', 'Ben'], 'USD');
    await page.clock.install();
    await openTrip(page, t, { me: t.members[0].id });
    await expect(page.getByText('No costs yet. Add the first one.')).toBeVisible();
    const other = await browser.newContext();
    const p2 = await other.newPage();
    await openTrip(p2, t, { me: t.members[1].id });
    await p2.getByRole('link', { name: 'Add a cost' }).click();
    await p2.getByRole('tab', { name: 'Fill in myself' }).click();
    await p2.getByLabel('What for').fill('Ferry');
    await p2.getByLabel('Amount').fill('18');
    await p2.getByRole('button', { name: 'Save' }).click();
    await expect(p2.getByText('Ferry')).toBeVisible();
    await page.clock.runFor(31_000);
    await expect(page.getByText('Ferry')).toBeVisible();
    await expect(page.getByText('Someone else made a change. Showing the latest.')).toBeVisible();
    await other.close();
  });

  test('editing the same cost on two devices: the second save gets the conflict and keeps its form', async ({ page, browser, request }) => {
    const t = await apiCreateTrip(request, 'Conflict', ['Amy', 'Ben'], 'USD');
    const r = await apiAdd(request, t, { payer: t.members[0].id, amount_minor: 5000, description: 'Boat' });
    const eid = (await r.json()).id;
    await openTrip(page, t, { me: t.members[0].id });
    await page.goto(`#/trips/${t.id}/e/${eid}/edit`);
    await page.getByLabel('What for').fill('Boat trip, Amy');
    const other = await browser.newContext();
    const p2 = await other.newPage();
    await openTrip(p2, t, { me: t.members[1].id });
    await p2.goto(`#/trips/${t.id}/e/${eid}/edit`);
    await p2.getByLabel('Amount').fill('60');
    await p2.getByRole('button', { name: 'Save' }).click();
    await expect(p2).toHaveURL(new RegExp(`#/trips/${t.id}$`));
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Someone else changed this.', { exact: false })).toBeVisible();
    await expect(page.getByLabel('What for')).toHaveValue('Boat trip, Amy');
    await other.close();
  });

  test('BUG: after the page refreshes in the background, a stale edit form silently overwrites the other change', async ({ page, browser, request }) => {
    const t = await apiCreateTrip(request, 'Overwrite', ['Amy', 'Ben'], 'USD');
    const r = await apiAdd(request, t, { payer: t.members[0].id, amount_minor: 5000, description: 'Boat' });
    const eid = (await r.json()).id;
    await openTrip(page, t, { me: t.members[0].id });
    await page.goto(`#/trips/${t.id}/e/${eid}/edit`);
    await page.getByLabel('What for').fill('Boat trip, Amy');
    // Ben changes the amount to 60 on his phone.
    const other = await browser.newContext();
    const p2 = await other.newPage();
    await openTrip(p2, t, { me: t.members[1].id });
    await p2.goto(`#/trips/${t.id}/e/${eid}/edit`);
    await p2.getByLabel('Amount').fill('60');
    await p2.getByRole('button', { name: 'Save' }).click();
    await expect(p2).toHaveURL(new RegExp(`#/trips/${t.id}$`));
    await other.close();
    // Amy switches apps and back: useTrip reloads on visibilitychange, and ExpenseForm reads existing.version from the fresh data.
    const reloaded = page.waitForResponse((res) => res.url().endsWith(`/api/trips/${t.id}`) && res.request().method() === 'GET');
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await reloaded;
    await page.getByRole('button', { name: 'Save' }).click();
    await page.waitForTimeout(1000);
    const e = (await (await apiGet(request, t)).json()).expenses[0];
    // Ben's 60.00 must not be silently replaced by Amy's stale 50.00.
    expect(e.amount_minor, 'Amy overwrote Ben without a conflict message').toBe(6000);
  });

  test('deleting a trip needs its name, and other devices then see it is gone', async ({ page, browser, request }) => {
    const t = await apiCreateTrip(request, 'Gone soon', ['Amy', 'Ben'], 'USD');
    await apiAdd(request, t, { payer: t.members[0].id, amount_minor: 100 });
    await openTrip(page, t, { me: t.members[0].id });
    await page.goto(`#/trips/${t.id}/menu`);
    const del = page.getByRole('button', { name: 'Delete trip' });
    await expect(del).toBeDisabled();
    await page.locator('#mdc').fill('gone soon');
    await expect(del).toBeDisabled();
    await page.locator('#mdc').fill(' Gone soon ');
    await del.click();
    await expect(page).toHaveURL(/#\/trips$/);
    await expect(page.getByText('No trips on this device yet.')).toBeVisible();
    expect((await apiGet(request, t)).status()).toBe(404);
    const other = await browser.newContext();
    const p2 = await other.newPage();
    await p2.goto(`#t=${t.id}.${t.edit}`);
    await expect(p2.getByText('This trip no longer exists, or the link has changed.')).toBeVisible();
    await other.close();
  });

  test('forget on this device removes the trip and "who I am" only', async ({ page, request }) => {
    const t = await apiCreateTrip(request, 'Forget me', ['Amy', 'Ben'], 'USD');
    await openTrip(page, t, { me: t.members[0].id });
    await page.goto(`#/trips/${t.id}/menu`);
    await page.getByRole('button', { name: 'Forget on this device' }).click();
    await expect(page).toHaveURL(/#\/trips$/);
    await expect(page.getByText('Forget me')).toHaveCount(0);
    expect(await page.evaluate((id) => [localStorage.getItem('pocket.trips'), localStorage.getItem(`pocket.me.${id}`)], t.id)).toEqual(['[]', null]);
    expect((await apiGet(request, t)).status()).toBe(200);
  });
});

// ---------------------------------------------------------------- CSV export and trip menu

async function downloadCsv(page: Page, t: ApiTrip): Promise<string> {
  await page.goto(`#/trips/${t.id}/menu`);
  const dl = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export CSV' }).click();
  const d = await dl;
  return readFileSync((await d.path())!, 'utf8');
}

test.describe('CSV and menu', () => {
  test('CSV has a byte-order mark, Chinese names and the right amounts', async ({ page, request }, info) => {
    test.skip(info.project.name === 'webkit-390', 'WebKit on a phone profile does not hand downloads to Playwright the same way.');
    const t = await apiCreateTrip(request, '台北之旅', ['陳大文', '李小明'], 'USD');
    await apiAdd(request, t, { payer: t.members[0].id, amount_minor: 3000, currency: 'JPY', description: '拉麵, "大碗"' });
    await openTrip(page, t, { me: t.members[0].id });
    const csv = await downloadCsv(page, t);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv).toContain('陳大文');
    expect(csv).toContain('"拉麵, ""大碗"""');
    expect(csv).toContain('3000,JPY,0.0064');
    expect(csv).toContain('19.20,USD,9.60,9.60');
  });

  test('BUG: CSV columns do not match the spec (no kind, rate_source or settle_currency)', async ({ page, request }, info) => {
    test.skip(info.project.name === 'webkit-390', 'Downloads checked on Chromium.');
    const t = await apiCreateTrip(request, 'Columns', ['Amy', 'Ben'], 'USD');
    await apiAdd(request, t, { payer: t.members[0].id, amount_minor: 1000 });
    await apiAdd(request, t, { payer: t.members[1].id, amount_minor: 500, kind: 'transfer', split_mode: 'exact', split: [{ member_id: t.members[0].id, amount_minor: 500 }], description: 'Ben pays Amy' });
    await openTrip(page, t, { me: t.members[0].id });
    const header = (await downloadCsv(page, t)).replace(/^﻿/, '').split('\r\n')[0];
    expect(header.split(',').slice(0, 11)).toEqual(['date', 'kind', 'description', 'payer', 'amount', 'currency', 'rate', 'rate_date', 'rate_source', 'settle_amount', 'settle_currency']);
  });

  test('BUG: CSV export lets names and descriptions run as spreadsheet formulas', async ({ page, request }, info) => {
    test.skip(info.project.name === 'webkit-390', 'Downloads checked on Chromium.');
    const t = await apiCreateTrip(request, 'Formulas', ['=HYPERLINK("x")', '+Ben', '-Cy', '@Di'], 'USD');
    const ids = t.members.map((m) => m.id);
    await apiAdd(request, t, { payer: ids[0], amount_minor: 1000, description: '=1+2' });
    await apiAdd(request, t, { payer: ids[1], amount_minor: 1000, description: '+SUM(1,2)' });
    await apiAdd(request, t, { payer: ids[2], amount_minor: 1000, description: '-2+3' });
    await apiAdd(request, t, { payer: ids[3], amount_minor: 1000, description: '@SUM(1)' });
    await openTrip(page, t, { me: ids[0] });
    const csv = (await downloadCsv(page, t)).replace(/^﻿/, '');
    // Any cell that starts with = + - @ (after an optional quote) is run by Excel and Sheets.
    const cells = csv.split('\r\n').slice(1).flatMap((line) => line.match(/("([^"]|"")*"|[^,]*)/g) ?? []).filter(Boolean);
    const risky = cells.filter((c) => /^"?[=+\-@]/.test(c) && !/^-?\d+(\.\d+)?$/.test(c));
    expect(risky).toEqual([]);
  });

  test('BUG: saving the trip name fails if anyone added a cost since the menu opened', async ({ page, request }) => {
    const t = await apiCreateTrip(request, 'Rename me', ['Amy', 'Ben'], 'USD');
    await openTrip(page, t, { me: t.members[0].id });
    await page.goto(`#/trips/${t.id}/menu`);
    await page.locator('#mn').fill('Renamed');
    // Ben adds a coffee on his phone. Adding a cost bumps trips.version, which PATCH /api/trips/:id requires to match.
    await apiAdd(request, t, { payer: t.members[1].id, amount_minor: 450 });
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText('Saved')).toBeVisible();
    expect((await (await apiGet(request, t)).json()).trip.name).toBe('Renamed');
  });

  test('BUG: the trip menu has no way to rename, add or remove people', async ({ page, request }) => {
    const t = await apiCreateTrip(request, 'People', ['Amy', 'Ben'], 'USD');
    await openTrip(page, t, { me: t.members[0].id });
    await page.goto(`#/trips/${t.id}/menu`);
    await expect(page.getByRole('heading', { name: 'Trip menu' })).toBeVisible();
    // Spec: "Trip menu: Rename, edit members". Only aliases can be changed today.
    const values = await page.locator('main input:not([readonly])').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value));
    expect(values, 'an editable field holding the name "Amy"').toContain('Amy');
  });

  test('aliases are saved and sent along', async ({ page, request }) => {
    const t = await apiCreateTrip(request, 'Aliases', ['Amy', 'Ben'], 'USD');
    await openTrip(page, t, { me: t.members[0].id });
    await page.goto(`#/trips/${t.id}/menu`);
    await page.locator(`#al-${t.members[0].id}`).fill('Mum，媽咪、 Ah Amy , ,');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText('Saved')).toBeVisible();
    const g = await (await apiGet(request, t)).json();
    expect(g.members[0].aliases).toEqual(['Mum', '媽咪', 'Ah Amy']);
  });
});

// ---------------------------------------------------------------- Chinese interface on every trip screen

/** English words of 4+ letters left in <main>, apart from names, codes and brand words that stay in English. */
async function englishLeft(page: Page): Promise<string[]> {
  const text = await page.locator('main').innerText();
  const allowed = new Set(['Pocket', 'ECB', 'CSV', 'Bearer']);
  return [...new Set((text.match(/[A-Za-z][A-Za-z']{3,}/g) ?? []).filter((w) => !allowed.has(w)))];
}

for (const lang of ['zh-Hant', 'zh-Hans'] as const) {
  test(`every trip screen is translated and fits in ${lang}`, async ({ page, request }) => {
    const w = watch(page);
    await setLang(page, lang);
    const t = await apiCreateTrip(request, '台北之旅', ['陳大文', '李小明', '黃美玲'], 'USD', 'TWD', '台北');
    const [a, b, c] = t.members.map((m) => m.id);
    await apiAdd(request, t, { payer: a, amount_minor: 90000, currency: 'TWD', rate_source: 'manual', rate: '0.031', description: '夜市' });
    await apiAdd(request, t, { payer: b, amount_minor: 3000, currency: 'JPY', description: '拉麵' });
    const del = await apiAdd(request, t, { payer: c, amount_minor: 1500, description: '計程車' });
    await request.delete(`${API}/api/trips/${t.id}/expenses/${(await del.json()).id}`, { headers: auth(t.edit) });
    const g = await (await apiGet(request, t)).json();
    const night = g.expenses.find((e: { description: string }) => e.description === '夜市');
    await openTrip(page, t);
    const screens: [string, () => Promise<void>][] = [
      ['who', async () => {}],
      ['trip', async () => { await page.locator('.choice').first().click(); }],
      ['add sentence', async () => { await page.goto(`#/trips/${t.id}/add`); }],
      ['add photo', async () => { await page.getByRole('tab').nth(1).click(); }],
      ['review', async () => { await page.getByRole('tab').nth(2).click(); await page.locator('#xa').fill('100'); await page.locator('#xc').selectOption('VND'); await page.getByRole('radio').nth(2).click(); }],
      ['detail', async () => { await page.goto(`#/trips/${t.id}/e/${night.id}`); }],
      ['edit', async () => { await page.goto(`#/trips/${t.id}/e/${night.id}/edit`); }],
      ['settle', async () => { await page.goto(`#/trips/${t.id}/settle`); await page.locator('main .pay').first().waitFor(); }],
      ['menu', async () => { await page.goto(`#/trips/${t.id}/menu`); }],
      ['deleted', async () => { await page.goto(`#/trips/${t.id}/deleted`); }],
      ['share', async () => { await page.goto(`#/trips/${t.id}/share`); }],
      ['trips home', async () => { await page.goto('#/trips'); }],
      ['new trip', async () => { await page.goto('#/trips/new'); await page.getByRole('button').last().click(); }],
    ];
    const problems: string[] = [];
    for (const [name, go] of screens) {
      await go();
      await page.waitForTimeout(300);
      const eng = await englishLeft(page);
      if (eng.length) problems.push(`${name}: English ${eng.join(' ')}`);
      const over = await overflowing(page);
      if (over.length) problems.push(`${name}: overflow ${over.join(' | ')}`);
    }
    expect(problems).toEqual([]);
    w.check();
  });
}

test('BUG: Worker error text reaches the Chinese interface in English', async ({ page, request }) => {
  await setLang(page, 'zh-Hant');
  const t = await apiCreateTrip(request, '改名', ['阿美', '阿明'], 'USD');
  await openTrip(page, t, { me: t.members[0].id });
  await page.goto(`#/trips/${t.id}/menu`);
  await page.locator('#mn').fill('改咗名');
  // Another device renames the trip, a real clash with this form.
  const g = await (await apiGet(request, t)).json();
  await request.patch(`${API}/api/trips/${t.id}`, { headers: auth(t.edit), data: { name: '另一個名', version: g.trip.version } });
  await page.locator('section[aria-labelledby="m-details"] button.btn--primary').click();
  const alert = page.getByRole('alert');
  await expect(alert).toBeVisible();
  // errorText() appends the Worker's English message ("Someone else changed this trip.") to the translated prefix.
  expect(await alert.innerText()).not.toMatch(/[A-Za-z]{4,}/);
});

// ---------------------------------------------------------------- Smaller gaps against the spec

test.describe('spec gaps', () => {
  test('settle currency is fixed once a cost exists, even a deleted one', async ({ request }, info) => {
    desktopOnly(info);
    const t = await apiCreateTrip(request, 'Fixed', ['Amy', 'Ben'], 'USD');
    let g = await (await apiGet(request, t)).json();
    const p1 = await request.patch(`${API}/api/trips/${t.id}`, { headers: auth(t.edit), data: { settle_currency: 'HKD', version: g.trip.version } });
    expect(p1.status()).toBe(200);
    t.settle = 'HKD';
    const r = await apiAdd(request, t, { payer: t.members[0].id, amount_minor: 100 });
    await request.delete(`${API}/api/trips/${t.id}/expenses/${(await r.json()).id}`, { headers: auth(t.edit) });
    g = await (await apiGet(request, t)).json();
    const p2 = await request.patch(`${API}/api/trips/${t.id}`, { headers: auth(t.edit), data: { settle_currency: 'USD', version: g.trip.version } });
    expect(p2.status()).toBe(400);
  });

  test('a double tap on "Mark paid" records one payment', async ({ page, request }) => {
    const t = await apiCreateTrip(request, 'Double tap', ['Amy', 'Ben'], 'USD');
    await apiAdd(request, t, { payer: t.members[0].id, amount_minor: 10000 });
    await openTrip(page, t, { me: t.members[0].id });
    await page.goto(`#/trips/${t.id}/settle`);
    await page.getByRole('button', { name: 'Mark paid' }).dblclick();
    await expect(page.getByRole('heading', { name: 'All settled.' })).toBeVisible();
    await page.waitForTimeout(500);
    const g = await (await apiGet(request, t)).json();
    expect(g.expenses.filter((e: { kind: string }) => e.kind === 'transfer')).toHaveLength(1);
  });

  test('BUG: a second editor cannot get the view link without breaking everyone\'s edit link', async ({ page, request }) => {
    const t = await apiCreateTrip(request, 'Second editor', ['Amy', 'Ben'], 'USD');
    // Ben opened the edit link Amy sent. The view key lives only in Amy's sessionStorage.
    await openTrip(page, t, { me: t.members[1].id });
    await page.goto(`#/trips/${t.id}/share`);
    await expect(page.getByLabel('Edit link')).toBeVisible();
    await expect(page.getByLabel('View link')).toBeVisible();
  });

  test('BUG: the trip does not reload when the window regains focus', async ({ page, request }) => {
    const t = await apiCreateTrip(request, 'Focus', ['Amy', 'Ben'], 'USD');
    await openTrip(page, t, { me: t.members[0].id });
    await expect(page.getByText('No costs yet. Add the first one.')).toBeVisible();
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(1000);
    await apiAdd(request, t, { payer: t.members[1].id, amount_minor: 900, description: 'Gelato' });
    // Spec: reload "on open, on focus, and every 30 seconds". useTrip listens to visibilitychange only, which a desktop window switch does not fire.
    await page.evaluate(() => window.dispatchEvent(new FocusEvent('focus')));
    await expect(page.getByText('Gelato')).toBeVisible({ timeout: 3000 });
  });

  test('BUG: the cost list is not grouped by date', async ({ page, request }) => {
    const t = await apiCreateTrip(request, 'Dates', ['Amy', 'Ben'], 'USD');
    await apiAdd(request, t, { payer: t.members[0].id, amount_minor: 100, description: 'Bus', date: '2026-11-02' });
    await apiAdd(request, t, { payer: t.members[0].id, amount_minor: 100, description: 'Tram', date: FIXED_DATE });
    await apiAdd(request, t, { payer: t.members[1].id, amount_minor: 100, description: 'Metro', date: FIXED_DATE });
    await openTrip(page, t, { me: t.members[0].id });
    await expect(page.getByText('Metro')).toBeVisible();
    // Spec: "expense list newest first, grouped by date". Each row repeats "Nov 3, X paid" and there is no date heading.
    await expect(page.locator('main').getByText('Nov 3', { exact: true })).toHaveCount(1);
    await expect(page.locator('main').getByText('Nov 2', { exact: true })).toHaveCount(1);
  });
});
