// The screen list for edge-a11y.spec.ts: each entry opens one screen and waits until it has settled.
import { expect, type Page, type APIRequestContext } from '@playwright/test';
import { seedTrip, remember, type Seeded, type Lang } from './edge-a11y-helpers';

export interface Ctx {
  trip: Seeded;
}

/** standard: three people; long: 20 people, long names with spaces and a 1,234,567,890.12 cost; unbroken: the same with names that have no spaces. */
export async function seedStandard(request: APIRequestContext, variant: 'standard' | 'long' | 'unbroken' = 'standard'): Promise<Seeded> {
  if (variant === 'standard') {
    return seedTrip(request, {
      name: 'Hong Kong weekend',
      names: ['Amy', 'Ben', 'Jamie'],
      expenses: [
        { description: 'Dim sum', amount_minor: 4500, payer: 0 },
        { description: 'Night market snacks', amount_minor: 90000, currency: 'TWD', rate: '0.031', payer: 1 },
        { description: 'Ferry', amount_minor: 1200, payer: 2, only: [0, 2] },
        { description: 'Cancelled tour', amount_minor: 5000, deleted: true },
      ],
    });
  }
  const unbroken = variant === 'unbroken';
  return seedTrip(request, {
    name: unbroken ? 'ReunionTripToHokkaidoSapporoOtaruNiseko' : 'Our long reunion trip to Hokkaido 2026',
    names: Array.from({ length: 20 }, (_, i) => (i === 0 ? (unbroken ? 'BartholomewAlexanderXYZW' : 'Bartholomew Alexander') : `Person number ${i + 1}`)),
    expenses: [
      { description: 'Private jet charter and the very long lunch afterwards at the harbour restaurant by the pier', amount_minor: 123456789012, payer: 0 },
      { description: 'Night market snacks', amount_minor: 90000, currency: 'TWD', rate: '0.031', payer: 1 },
      { description: 'Cancelled tour', amount_minor: 5000, deleted: true },
    ],
  });
}

export type Screen = { name: string; open: (page: Page, c: Ctx) => Promise<void> };

/** Hash navigation that always remounts the screen (page.goto to the same hash would wait forever). */
export async function nav(page: Page, hash: string) {
  await page.evaluate(() => { if (location.hash !== '#/__') location.hash = '#/__'; }).catch(() => {});
  await page.goto(hash);
}

const h1 = (page: Page) => expect(page.locator('main h1')).toBeVisible();

export const SCREENS: Screen[] = [
  { name: 'home', open: async (p) => { await nav(p, '#/'); await h1(p); } },
  { name: 'trips', open: async (p) => { await nav(p, '#/trips'); await expect(p.locator('main .list a, main .sheet p').first()).toBeVisible(); } },
  { name: 'new-trip', open: async (p) => { await nav(p, '#/trips/new'); await h1(p); } },
  { name: 'who', open: async (p, c) => { await nav(p, `#/trips/${c.trip.id}/who`); await expect(p.locator('.choice').first()).toBeVisible(); } },
  { name: 'ledger', open: async (p, c) => { await nav(p, `#/trips/${c.trip.id}`); await expect(p.locator('.bal').first()).toBeVisible(); } },
  { name: 'add-sentence', open: async (p, c) => { await nav(p, `#/trips/${c.trip.id}/add`); await expect(p.locator('#sent')).toBeVisible(); } },
  { name: 'add-photo', open: async (p, c) => { await nav(p, `#/trips/${c.trip.id}/add`); await p.locator('[role=tab]').nth(1).click(); await expect(p.locator('.sheet .btn--primary')).toBeVisible(); } },
  { name: 'add-form', open: async (p, c) => { await nav(p, `#/trips/${c.trip.id}/add`); await p.locator('[role=tab]').nth(2).click(); await expect(p.locator('#xd')).toBeVisible(); } },
  {
    name: 'add-review-sentence',
    open: async (p, c) => {
      await nav(p, `#/trips/${c.trip.id}/add`);
      await p.locator('#sent').fill('I paid 45 for dinner for all of us');
      await p.locator('form button[type=submit]').click();
      await expect(p.locator('#xd')).toBeVisible();
    },
  },
  { name: 'detail', open: async (p, c) => { await nav(p, `#/trips/${c.trip.id}/e/${c.trip.expenseIds[1]}`); await expect(p.locator('.figure-big')).toBeVisible(); } },
  { name: 'detail-deleted', open: async (p, c) => { await nav(p, `#/trips/${c.trip.id}/e/${c.trip.expenseIds[c.trip.expenseIds.length - 1]}`); await expect(p.locator('.notice--warn')).toBeVisible(); } },
  { name: 'settle', open: async (p, c) => { await nav(p, `#/trips/${c.trip.id}/settle`); await expect(p.locator('.ledger .item, .sheet--pear').first()).toBeVisible(); } },
  { name: 'share', open: async (p, c) => { await nav(p, `#/trips/${c.trip.id}/share`); await expect(p.locator('#edit-link')).toBeVisible(); } },
  { name: 'menu', open: async (p, c) => { await nav(p, `#/trips/${c.trip.id}/menu`); await expect(p.locator('#mn')).toBeVisible(); } },
  { name: 'deleted', open: async (p, c) => { await nav(p, `#/trips/${c.trip.id}/deleted`); await expect(p.locator('main .item').first()).toBeVisible(); } },
  {
    name: 'subs',
    open: async (p) => {
      await nav(p, '#/subs');
      await p.locator('.drop .linkbtn').click();
      await expect(p.locator('details.sub').first()).toBeVisible();
      await expect(p.locator('main [aria-live]')).toHaveCount(0); // naming finished
      await p.locator('details.sub summary').first().click();
    },
  },
  { name: 'paper', open: async (p) => { await nav(p, '#/paper'); await expect(p.locator('#pp')).toBeVisible(); } },
  { name: 'paper-check', open: async (p) => { await nav(p, '#/paper'); await p.locator('main .row .linkbtn').first().click(); await expect(p.locator('#pt')).toBeVisible(); } },
  {
    name: 'paper-answer-bill',
    open: async (p) => {
      await nav(p, '#/paper');
      await p.locator('main .row .linkbtn').first().click();
      await p.locator('main .btn--primary').click();
      await expect(p.locator('.facts')).toBeVisible();
    },
  },
  {
    name: 'paper-answer-scam',
    open: async (p) => {
      await nav(p, '#/paper');
      await p.locator('main .row .linkbtn').nth(1).click();
      await p.locator('main .btn--primary').click();
      await expect(p.locator('.verdict')).toBeVisible();
    },
  },
  { name: 'privacy', open: async (p) => { await nav(p, '#/privacy'); await expect(p.locator('article h2').first()).toBeVisible(); } },
  { name: 'terms', open: async (p) => { await nav(p, '#/terms'); await expect(p.locator('article p').first()).toBeVisible(); } },
  { name: 'about', open: async (p) => { await nav(p, '#/about'); await expect(p.locator('article h2').first()).toBeVisible(); } },
  { name: 'unknown-route', open: async (p) => { await nav(p, '#/no-such-page'); await h1(p); } },
  { name: 'trip-not-found', open: async (p) => { await nav(p, '#/trips/aaaaaaaaaaaaaaaa'); await expect(p.locator('main .notice')).toBeVisible(); } },
];

export async function prepare(page: Page, trip: Seeded, lang: Lang) {
  await remember(page, trip, { lang, name: '' });
}
