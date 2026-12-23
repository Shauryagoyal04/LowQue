import { expect, type APIRequestContext, type APIResponse, type Browser, type BrowserContext, type Page } from '@playwright/test';
import path from 'node:path';

export const ADMIN_TOKEN = 'e2e-admin-token';
export const SHOTS = path.join(__dirname, 'screenshots');
/** localStorage key the frontend keeps its bearer session token under. */
export const TOKEN_KEY = 'lowque.token';

/** The page's current session token (null before the first API response). */
export async function tokenOf(page: Page): Promise<string | null> {
  return page.evaluate((k) => window.localStorage.getItem(k), TOKEN_KEY);
}

/**
 * API calls made as the page's player: sends the page's bearer token (like the app does) and
 * stores any X-Session-Token the backend hands back, so the page and the test stay one player.
 * A bare page.request would carry no token and the backend would make a brand-new guest.
 */
export function api(page: Page) {
  const call = async (method: 'GET' | 'POST' | 'PATCH' | 'PUT', url: string, data?: unknown): Promise<APIResponse> => {
    // Right after page.goto the app's first API call may still be in flight: wait for its token.
    await page.waitForFunction((k) => !!window.localStorage.getItem(k), TOKEN_KEY, { timeout: 10_000 });
    const token = await tokenOf(page);
    const r = await page.request.fetch(url, { method, data, headers: { authorization: `Bearer ${token}` } });
    const next = r.headers()['x-session-token'];
    if (next && next !== token) await page.evaluate(([k, v]) => window.localStorage.setItem(k, v), [TOKEN_KEY, next]);
    return r;
  };
  return {
    get: (url: string) => call('GET', url),
    post: (url: string, opts: { data?: unknown } = {}) => call('POST', url, opts.data),
    patch: (url: string, opts: { data?: unknown } = {}) => call('PATCH', url, opts.data),
  };
}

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

/** A fresh guest in its own browser context (own localStorage, so its own session token). */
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
  const r = await api(page).get('/api/state');
  return r.json();
}

/** Assert no horizontal overflow on the current page. */
export async function expectNoHorizontalOverflow(page: Page) {
  const { sw, cw } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
  expect(sw, 'page scrolls horizontally').toBeLessThanOrEqual(cw);
}
