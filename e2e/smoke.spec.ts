import { test, expect } from '@playwright/test';
import { watch } from './helpers';

test('home loads with three tools and no outside requests', async ({ page }) => {
  const w = watch(page);
  await page.goto('');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Small money jobs, done together.');
  await expect(page.getByRole('link', { name: /Trips/ }).first()).toBeVisible();
  await page.waitForLoadState('networkidle');
  w.check();
});
