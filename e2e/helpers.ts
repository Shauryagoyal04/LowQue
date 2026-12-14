import { expect, type APIRequestContext, type Browser, type BrowserContext, type Page } from '@playwright/test';
import path from 'node:path';

export const ADMIN_TOKEN = 'e2e-admin-token';
export const SHOTS = path.join(__dirname, 'screenshots');

/** Freeze the backend clock (test-only endpoint). */
export async function setClock(request: APIRequestContext, iso: string | null) {
  const r = await request.post('/api/test/clock', { data: { now: iso } });
  expect(r.status(), await r.text()).toBe(200);
}

/** Wipe the DB, optionally reseeding ~14 revealed rounds at the current backend time. */
export async function resetDb(request: APIRequestContext, seed: boolean) {
  const r = await request.post('/api/test/reset', { data: { seed } });
  expect(r.status(), await r.text()).toBe(200);
  return r.json();
}

/** Set the clock, then reset (seeded data is generated relative to the clock). */
export async function scenario(request: APIRequestContext, iso: string, seed = true) {
  await setClock(request, iso);
  return resetDb(request, seed);
}

export async function shot(page: Page, name: string) {
  await page.waitForTimeout(150); // let fonts/animations settle
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true });
}

/** A fresh guest in its own browser context (own cookie jar). */
export async function guest(browser: Browser, baseURL: string): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  return { ctx, page };
}

/** Type a number on the on-screen keypad. */
export async function tapNumber(page: Page, n: string) {
  const pad = page.getByRole('group', { name: 'number keypad' });
  for (const d of n) await pad.getByRole('button', { name: d, exact: true }).click();
}

export async function pickViaUi(page: Page, n: string) {
  await page.goto('/');
  await tapNumber(page, n);
  await page.getByRole('button', { name: `LOCK ${n}!` }).click();
  await expect(page.getByText('No take-backs.')).toBeVisible();
}

export async function state(page: Page) {
  const r = await page.request.get('/api/state');
  return r.json();
}

/** Assert no horizontal overflow on the current page. */
export async function expectNoHorizontalOverflow(page: Page) {
  const { sw, cw } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
  expect(sw, 'page scrolls horizontally').toBeLessThanOrEqual(cw);
}
