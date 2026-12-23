// Sessions (bearer token in localStorage), sign-in merge, logout and display names, through the
// Vite dev proxy.
import { expect, test, type Page } from '@playwright/test';
import { api, guest, pickViaUi, scenario, shot, state, tokenOf, TOKEN_KEY } from './helpers';

async function devSignIn(page: Page, email: string) {
  const form = page.getByRole('form', { name: 'Dev sign in' });
  await form.getByLabel('email').fill(email);
  await form.getByRole('button', { name: 'Dev sign in' }).click();
  await expect(form).toHaveCount(0);
}

test.beforeEach(async ({ request }) => {
  await scenario(request, '2026-12-14T10:00:00Z');
});

test('bearer session token: stored in localStorage, sent on every call, survives reloads', async ({ page, context, browser, baseURL }) => {
  const apiCalls: { url: string; auth: string | undefined }[] = [];
  page.on('request', (r) => {
    if (new URL(r.url()).pathname.startsWith('/api/')) apiCalls.push({ url: r.url(), auth: r.headers()['authorization'] });
  });
  await page.goto('/');
  await expect(page.locator('.me-chip')).toBeVisible();
  const token = await tokenOf(page);
  expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/); // 32 random bytes, base64url
  const me1 = (await state(page)).me;
  // No cookies at all: the session lives only in the token.
  expect(await context.cookies()).toEqual([]);
  expect(await page.evaluate(() => document.cookie)).toBe('');

  // Reload: same token, same player, and every API call now carries it.
  apiCalls.length = 0;
  await page.reload();
  await expect(page.locator('.me-chip')).toContainText(me1.displayName);
  expect(await tokenOf(page)).toBe(token);
  expect(apiCalls.length).toBeGreaterThan(0);
  for (const c of apiCalls) expect(c.auth, c.url).toBe(`Bearer ${token}`);
  expect((await state(page)).me.id).toBe(me1.id);

  // A separate browser context has its own storage: a different guest with a different token.
  const other = await guest(browser, baseURL!);
  await other.page.goto('/');
  await expect(other.page.locator('.me-chip')).toBeVisible();
  const otherToken = await tokenOf(other.page);
  expect(otherToken).toBeTruthy();
  expect(otherToken).not.toBe(token);
  expect((await state(other.page)).me.id).not.toBe(me1.id);
  await other.ctx.close();

  // A bogus token is replaced by a fresh guest session, not an error.
  await page.evaluate((k) => window.localStorage.setItem(k, 'not-a-real-token'), TOKEN_KEY);
  await page.reload();
  await expect(page.locator('.me-chip')).toBeVisible();
  const fresh = await tokenOf(page);
  expect(fresh).not.toBe('not-a-real-token');
  expect(fresh).not.toBe(token);
  expect((await state(page)).me.id).not.toBe(me1.id);
});

test('sign-in keeps the token, logout swaps it for a new guest token', async ({ page }) => {
  await page.goto('/glow-up');
  await expect(page.getByRole('textbox', { name: 'name' })).not.toHaveValue('');
  const guestToken = await tokenOf(page);
  const guestId = (await state(page)).me.id;

  await page.getByRole('button', { name: 'sign in', exact: true }).click();
  const [res] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith('/api/auth/dev')),
    devSignIn(page, 'tok@e2e.test'),
  ]);
  expect(res.request().headers()['authorization']).toBe(`Bearer ${guestToken}`);
  const body = await res.json();
  expect(body.token).toBe(guestToken);
  expect(body.me).toMatchObject({ id: guestId, isGuest: false });
  expect(await tokenOf(page)).toBe(guestToken);
  await page.reload();
  await expect(page.getByRole('button', { name: 'sign out' })).toBeVisible();
  expect((await state(page)).me).toMatchObject({ id: guestId, isGuest: false });

  const [out] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith('/api/auth/logout')),
    page.getByRole('button', { name: 'sign out' }).click(),
  ]);
  const outBody = await out.json();
  expect(outBody.token).toBeTruthy();
  expect(outBody.token).not.toBe(guestToken);
  expect(out.headers()['x-session-token']).toBe(outBody.token);
  await expect(page.getByRole('button', { name: 'sign in', exact: true })).toBeVisible();
  expect(await tokenOf(page)).toBe(outBody.token);
  const after = (await state(page)).me;
  expect(after.isGuest).toBe(true);
  expect(after.id).not.toBe(guestId);
  expect(after.id).toBe(outBody.me.id);
  await page.reload();
  expect((await state(page)).me.id).toBe(after.id);
});

test('guest picks, then signs in to an existing account that picked the same round: account pick kept', async ({ browser, baseURL }) => {
  // Existing account "alice" picked 7 today (in another browser).
  const a = await guest(browser, baseURL!);
  await a.page.goto('/');
  await expect(a.page.locator('.me-chip')).toBeVisible(); // guest session token stored
  const login = await api(a.page).post('/api/auth/dev', { data: { email: 'alice@e2e.test', name: 'alice' } });
  expect(login.status()).toBe(200);
  const alice = (await login.json()).me;
  expect(alice.isGuest).toBe(false);
  const ap = await api(a.page).post('/api/pick', { data: { number: '7' } });
  expect(ap.status()).toBe(201);
  expect((await state(a.page)).me.id).toBe(alice.id);

  // A guest on another device picks 8, then saves with Google as alice.
  const g = await guest(browser, baseURL!);
  await pickViaUi(g.page, '8');
  const guestName = (await state(g.page)).me.displayName;
  expect((await state(g.page)).openRound.players).toBe(20);
  await g.page.getByRole('button', { name: 'Save with Google' }).click();
  await expect(g.page.getByRole('dialog', { name: 'save your streak' })).toBeVisible();
  await shot(g.page, '17-save-with-google-sheet');
  await devSignIn(g.page, 'alice@e2e.test');

  await expect(g.page.getByLabel('your number: 7, locked')).toBeVisible();
  await expect(g.page.getByRole('button', { name: 'Save with Google' })).toHaveCount(0);
  await expect(g.page.locator('.me-chip')).toContainText(alice.displayName);
  const s = await state(g.page);
  expect(s.me).toMatchObject({ id: alice.id, isGuest: false, coinsPending: false });
  expect(s.myPick).toBe(7);
  expect(s.openRound.players).toBe(19); // the guest's duplicate pick was dropped
  expect(guestName).not.toBe(alice.displayName);

  // Logout gives a fresh guest; signing in again returns to alice.
  await g.page.goto('/glow-up');
  await g.page.getByRole('button', { name: 'sign out' }).click();
  await expect(g.page.getByText('Coins are pending.')).toBeVisible();
  const after = await state(g.page);
  expect(after.me.isGuest).toBe(true);
  expect(after.me.id).not.toBe(alice.id);
  expect(after.myPick).toBeNull();
  await g.page.getByRole('button', { name: 'sign in', exact: true }).click();
  await devSignIn(g.page, 'alice@e2e.test');
  expect((await state(g.page)).me.id).toBe(alice.id);
  await g.page.goto('/');
  await expect(g.page.getByLabel('your number: 7, locked')).toBeVisible();

  await a.ctx.close();
  await g.ctx.close();
});

test('guest with no account yet: sign-in keeps the pick and the name', async ({ page }) => {
  await pickViaUi(page, '42');
  const before = (await state(page)).me;
  await page.getByRole('button', { name: 'Save with Google' }).click();
  await devSignIn(page, 'newbie@e2e.test');
  await expect(page.getByLabel('your number: 42, locked')).toBeVisible();
  const after = (await state(page)).me;
  expect(after).toMatchObject({ id: before.id, displayName: before.displayName, isGuest: false, coinsPending: false });
});

test('first visit straight to a page with parallel API calls creates exactly one guest', async ({ page }) => {
  const ids = new Set<string>();
  page.on('response', async (r) => {
    if (r.url().endsWith('/api/me')) ids.add((await r.json()).id);
  });
  await page.goto('/glow-up');
  const input = page.getByRole('textbox', { name: 'name' });
  await expect(input).not.toHaveValue('');
  const shown = await input.inputValue();
  // The name on screen belongs to the session's player.
  expect((await state(page)).me.displayName).toBe(shown);
  await page.goto('/stats');
  await expect(page.locator('.you-card__name')).toHaveText(shown);
  expect(ids.size).toBe(1);
});

test('display name: invalid, blocked, taken, success', async ({ page }) => {
  await page.goto('/');
  const banner = await state(page);
  const takenName = banner.banner.player.displayName as string; // a seeded player's name

  await page.goto('/glow-up');
  const input = page.getByRole('textbox', { name: 'name' });
  const save = page.getByRole('button', { name: 'save' });
  const msg = page.locator('#name-msg');

  for (const bad of ['ab', 'bad name', 'Zoë_star', "x' OR '1'='1"]) {
    await input.fill(bad);
    await save.click();
    await expect(msg).toHaveText('3 to 20 letters, digits or underscores. No spaces.');
  }
  // too long: the field stops at 20 characters
  await input.fill('a'.repeat(30));
  await expect(input).toHaveValue('a'.repeat(20));

  await input.fill('shithead_99');
  await save.click();
  await expect(msg).toHaveText("Let's keep it friendly. Try another.");

  await input.fill(takenName.toLowerCase());
  await save.click();
  await expect(msg).toHaveText('Someone got there first. Try another.');
  await shot(page, '18-name-taken');

  await input.fill('Lonely_Tester');
  await save.click();
  await expect(msg).toHaveText('saved. fresh.');
  expect((await state(page)).me.displayName).toBe('Lonely_Tester');
  await page.goto('/');
  await expect(page.locator('.me-chip')).toContainText('Lonely_Tester');

  // Server-side checks for inputs the UI can't send.
  for (const [name, code] of [
    ['x'.repeat(5000), 'invalid_name'],
    ['<script>alert(1)</script>', 'invalid_name'],
    ["Robert'); DROP TABLE players;--", 'invalid_name'],
    ['ज़ोया', 'invalid_name'],
  ] as const) {
    const r = await api(page).patch('/api/me', { data: { displayName: name } });
    expect(r.status(), name).toBe(400);
    expect((await r.json()).error).toBe(code);
  }
  const ok = await api(page).patch('/api/me', { data: { displayName: 'DROP_TABLE_players' } });
  expect(ok.status()).toBe(200);
  expect((await (await api(page).get('/api/stats')).json()).heatmap).toHaveLength(100); // DB fine
});
