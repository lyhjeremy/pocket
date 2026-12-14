import { expect, type Page, type ConsoleMessage, type Request } from '@playwright/test';

/** Records console errors and every request that leaves for a host other than the app and its Worker. */
export function watch(page: Page) {
  const errors: string[] = [];
  const outside: string[] = [];
  page.on('console', (m: ConsoleMessage) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('request', (r: Request) => {
    const u = new URL(r.url());
    const ok = [`localhost:${process.env.E2E_WEB_PORT || 5174}`, `127.0.0.1:${process.env.E2E_API_PORT || 8788}`].includes(u.host) || u.protocol === 'data:' || u.protocol === 'blob:';
    if (!ok) outside.push(r.url());
  });
  return {
    errors,
    outside,
    check() {
      expect(outside, 'requests to other hosts').toEqual([]);
      expect(errors.filter((e) => !/Download the React DevTools/.test(e)), 'console errors').toEqual([]);
    },
  };
}

export async function setLang(page: Page, lang: 'en' | 'zh-Hant' | 'zh-Hans') {
  await page.addInitScript((l) => localStorage.setItem('pocket.lang', l), lang);
}

export async function createTrip(page: Page, name: string, people: string[], settle = 'USD', place = '') {
  await page.goto('#/trips/new');
  await page.getByLabel('Trip name').fill(name);
  if (place) await page.getByLabel('Where (optional)').fill(place);
  for (let i = 0; i < people.length; i++) {
    if (i >= 2) await page.getByRole('button', { name: 'Add person' }).click();
    await page.getByLabel(`Name ${i + 1}`).fill(people[i]);
  }
  await page.getByLabel('Settle up in').selectOption(settle);
  await page.getByRole('button', { name: 'Create trip' }).click();
  await expect(page.getByRole('heading', { name: `Share ${name}` })).toBeVisible();
  const edit = await page.getByLabel('Edit link').inputValue();
  return { edit, id: /#t=([a-z2-7]{16})\./.exec(edit)![1] };
}
