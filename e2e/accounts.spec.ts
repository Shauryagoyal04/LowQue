// Sessions, sign-in merge, logout and display names through the Vite proxy (same origin cookie).
import { expect, test, type Page } from '@playwright/test';
import { guest, pickViaUi, scenario, shot, state } from './helpers';

async function devSignIn(page: Page, email: string) {
  const form = page.getByRole('form', { name: 'Dev sign in' });
  await form.getByLabel('email').fill(email);
  await form.getByRole('button', { name: 'Dev sign in' }).click();
  await expect(form).toHaveCount(0);
}

test.beforeEach(async ({ request }) => {
  await scenario(request, '2026-12-14T10:00:00Z');
});

test('session cookie is httpOnly, SameSite=Lax and survives reloads', async ({ page, context }) => {
  await page.goto('/');
  const name1 = (await state(page)).me.displayName;
  const cookies = await context.cookies();
  const sid = cookies.find((c) => c.name === 'lq_sid')!;
  expect(sid).toBeTruthy();
  expect(sid.httpOnly).toBe(true);
  expect(sid.sameSite).toBe('Lax');
  expect(sid.domain).toBe('localhost'); // set through the proxy on the frontend origin
  expect(sid.expires - Date.now() / 1000).toBeGreaterThan(399 * 24 * 3600);
  expect(await page.evaluate(() => document.cookie)).not.toContain('lq_sid');
  await page.reload();
  await expect(page.locator('.me-chip')).toContainText(name1);
});

test('guest picks, then signs in to an existing account that picked the same round: account pick kept', async ({ browser, baseURL }) => {
  // Existing account "alice" picked 7 today (in another browser).
  const a = await guest(browser, baseURL!);
  await a.page.goto('/');
  await expect(a.page.locator('.me-chip')).toBeVisible(); // guest session cookie exists
  const login = await a.page.request.post('/api/auth/dev', { data: { email: 'alice@e2e.test', name: 'alice' } });
  expect(login.status()).toBe(200);
  const alice = (await login.json()).me;
  expect(alice.isGuest).toBe(false);
  const ap = await a.page.request.post('/api/pick', { data: { number: '7' } });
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
    const r = await page.request.patch('/api/me', { data: { displayName: name } });
    expect(r.status(), name).toBe(400);
    expect((await r.json()).error).toBe(code);
  }
  const ok = await page.request.patch('/api/me', { data: { displayName: 'DROP_TABLE_players' } });
  expect(ok.status()).toBe(200);
  expect((await (await page.request.get('/api/stats')).json()).heatmap).toHaveLength(100); // DB fine
});
