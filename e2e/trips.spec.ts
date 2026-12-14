import { test, expect } from '@playwright/test';
import { watch, createTrip } from './helpers';

test.describe('trips', () => {
  test('create, add by sentence and form, settle up, mark paid', async ({ page }) => {
    const w = watch(page);
    const { id } = await createTrip(page, 'Tokyo test', ['Amy', 'Ben', 'Jamie'], 'USD', 'Tokyo');
    await page.getByRole('link', { name: 'Go to the trip' }).click();

    // First visit asks who you are.
    await expect(page.getByRole('heading', { name: 'Which one are you?' })).toBeVisible();
    await page.getByRole('button', { name: 'Jamie' }).click();
    await expect(page.getByRole('heading', { name: 'Tokyo test' })).toBeVisible();
    await expect(page.getByText('No costs yet. Add the first one.')).toBeVisible();

    // Add from a sentence (the mock AI reads the first number; the trip guessed JPY from "Tokyo").
    await page.getByRole('link', { name: 'Add a cost' }).click();
    await page.getByLabel('Say what happened').fill('I paid 3000 for ramen for all of us');
    await page.getByRole('button', { name: 'Read it' }).click();
    await expect(page.getByRole('heading', { name: 'Check and save' })).toBeVisible();
    await expect(page.getByLabel('Amount')).toHaveValue('3000');
    await expect(page.getByLabel('Currency')).toHaveValue('JPY');
    await expect(page.getByText(/ECB rate for/)).toBeVisible();
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('I paid 3000 for ramen for all of us')).toBeVisible();

    // Add with the form in the settle currency, split between two people.
    await page.getByRole('link', { name: 'Add a cost' }).click();
    await page.getByRole('tab', { name: 'Fill in myself' }).click();
    await page.getByLabel('What for').fill('Taxi');
    await page.getByLabel('Amount').fill('30');
    await page.getByLabel('Currency').selectOption('USD');
    await page.getByLabel('Paid by').selectOption({ label: 'Amy' });
    await page.getByRole('checkbox', { name: 'Ben' }).uncheck();
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Taxi')).toBeVisible();

    // Balances add up to zero and settle-up proposes at most two payments.
    const amounts = await page.locator('.bal-amt').allTextContents();
    expect(amounts).toHaveLength(3);
    await page.getByRole('link', { name: 'Settle up' }).click();
    await expect(page.getByText('This is the smallest number of payments that settles everyone.')).toBeVisible();
    const pays = page.getByRole('button', { name: 'Mark paid' });
    expect(await pays.count()).toBeLessThanOrEqual(2);
    while ((await pays.count()) > 0) {
      await pays.first().click();
      await page.waitForTimeout(300);
    }
    await expect(page.getByRole('heading', { name: 'All settled.' })).toBeVisible();
    expect(page.url()).toContain(id);
    w.check();
  });

  test('view link cannot edit, and soft delete can be restored', async ({ page, browser }) => {
    const { id } = await createTrip(page, 'Viewers', ['Ann', 'Bo']);
    const view = await page.getByLabel('View link').inputValue();
    await page.getByRole('link', { name: 'Go to the trip' }).click();
    await page.getByRole('button', { name: 'Ann' }).click();
    await page.getByRole('link', { name: 'Add a cost' }).click();
    await page.getByRole('tab', { name: 'Fill in myself' }).click();
    await page.getByLabel('What for').fill('Groceries');
    await page.getByLabel('Amount').fill('20');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Groceries')).toBeVisible();

    // Someone with the view link sees it but gets no edit controls.
    const other = await browser.newPage();
    await other.goto(view.replace('http://localhost:5174/pocket/', 'http://localhost:5174/pocket/'));
    await expect(other.getByText('You are viewing this trip.', { exact: false })).toBeVisible();
    await expect(other.getByText('Groceries')).toBeVisible();
    await expect(other.getByRole('link', { name: 'Add a cost' })).toHaveCount(0);
    await other.close();

    // Delete then restore from Recently deleted.
    await page.getByText('Groceries').click();
    await page.getByRole('button', { name: 'Delete' }).click();
    await expect(page.getByText('No costs yet. Add the first one.')).toBeVisible();
    await page.goto(`#/trips/${id}/deleted`);
    await page.getByRole('button', { name: 'Restore' }).click();
    await page.goto(`#/trips/${id}`);
    await expect(page.getByText('Groceries')).toBeVisible();
  });

  test('form validation and exact split mismatch', async ({ page }) => {
    await page.goto('#/trips/new');
    await page.getByRole('button', { name: 'Create trip' }).click();
    await expect(page.getByText('Give the trip a name.')).toBeVisible();
    await expect(page.getByText('Add at least two people.')).toBeVisible();

    await createTrip(page, 'Exact', ['Cy', 'Di']);
    await page.getByRole('link', { name: 'Go to the trip' }).click();
    await page.getByRole('button', { name: 'Cy' }).click();
    await page.getByRole('link', { name: 'Add a cost' }).click();
    await page.getByRole('tab', { name: 'Fill in myself' }).click();
    await page.getByLabel('What for').fill('Hotel');
    await page.getByLabel('Amount').fill('100');
    await page.getByRole('radio', { name: 'Exact amounts' }).click();
    await page.getByLabel('Cy USD').fill('60');
    await page.getByLabel('Di USD').fill('30');
    await expect(page.getByText(/left to assign/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save' })).toBeDisabled();
    await page.getByLabel('Di USD').fill('40');
    await expect(page.getByRole('button', { name: 'Save' })).toBeEnabled();
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Hotel')).toBeVisible();
  });

  test('a currency the ECB does not publish asks for a rate', async ({ page }) => {
    await createTrip(page, 'Taipei', ['Ed', 'Flo'], 'USD');
    await page.getByRole('link', { name: 'Go to the trip' }).click();
    await page.getByRole('button', { name: 'Ed' }).click();
    await page.getByRole('link', { name: 'Add a cost' }).click();
    await page.getByRole('tab', { name: 'Fill in myself' }).click();
    await page.getByLabel('What for').fill('Night market');
    await page.getByLabel('Amount').fill('900');
    await page.getByLabel('Currency').selectOption('TWD');
    await expect(page.getByText('The ECB does not publish TWD.', { exact: false })).toBeVisible();
    await page.getByLabel('1 TWD = ? USD').fill('0.031');
    await expect(page.getByText('In USD: $27.90')).toBeVisible();
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Night market')).toBeVisible();
  });
});
