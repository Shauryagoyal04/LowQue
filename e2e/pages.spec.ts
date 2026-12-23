// Stats, old results, unrevealed rounds, 404.
import { expect, test } from '@playwright/test';
import { api, expectNoHorizontalOverflow, scenario, shot } from './helpers';

test.beforeEach(async ({ request }) => {
  await scenario(request, '2026-12-14T10:00:00Z');
});

test('stats page renders seeded data', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: /Glow up your avatar/ }).waitFor();
  const stats = await (await api(page).get('/api/stats')).json();
  await page.goto('/stats');
  await expect(page.getByRole('heading', { name: 'Nerd stats' })).toBeVisible();
  const records = page.getByRole('region', { name: 'records' });
  await expect(records.locator('.record')).toHaveCount(4);
  await expect(records).toContainText(`${stats.mostCrowded.count} people picked it last round`);
  await expect(records.locator('.record__n').nth(1)).toHaveText(String(stats.recordLow.number));
  await expect(page.getByRole('list', { name: 'all-time picks, 1 to 100' }).getByRole('listitem')).toHaveCount(100);
  const timeline = page.getByRole('region', { name: 'the last two weeks' }).getByRole('listitem');
  await expect(timeline).toHaveCount(14);
  await expect(page.getByRole('region', { name: 'the last two weeks' }).locator('li.is-none')).toHaveCount(
    stats.recentWinners.filter((w: { number: number | null }) => w.number === null).length,
  );
  await expect(page.getByRole('region', { name: 'hall of fame' }).getByRole('listitem')).toHaveCount(stats.hallOfFame.length);
  await expect(page.getByRole('region', { name: 'you' })).toContainText("You haven't played yet. The keypad misses you.");
  await expectNoHorizontalOverflow(page);
  await shot(page, '19-stats');
});

test('old round results via /results/:roundId, and a no-winner round', async ({ page }) => {
  // Anonymous reads before any page load (no token: the backend just makes a throwaway guest).
  const stats = await (await page.request.get('/api/stats')).json();
  const old = await (await page.request.get('/api/results/2026-12-05')).json();
  await page.goto('/results/2026-12-05');
  await expect(page.getByText(`5 Dec · ${old.players} played`)).toBeVisible();
  if (old.winner) await expect(page.locator('.winner__number')).toHaveText(String(old.winner.number));
  await expectNoHorizontalOverflow(page);
  await shot(page, '20-results-old-round');

  const none = stats.recentWinners.find((w: { number: number | null }) => w.number === null);
  expect(none).toBeTruthy();
  await page.goto(`/results/${none.roundId}`);
  await expect(page.getByText('Nobody was lonely that night.')).toBeVisible();
  await shot(page, '21-results-no-winner');

  // "PICK FOR TOMORROW" from a results page goes to the keypad.
  await page.getByRole('button', { name: 'PICK FOR TOMORROW' }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('group', { name: 'number keypad' })).toBeVisible();

  // nerd stats link
  await page.goto('/results/2026-12-05');
  await page.getByRole('link', { name: 'nerd stats' }).click();
  await expect(page.getByRole('heading', { name: 'Nerd stats' })).toBeVisible();
});

test('unrevealed and invalid rounds show a friendly not-revealed state', async ({ page }) => {
  for (const id of ['2026-12-14', '2026-12-25', 'garbage']) {
    await page.goto(`/results/${id}`);
    await expect(page.getByText('Not revealed yet.')).toBeVisible();
    await expect(page.getByText('Reveal is at 11:11 PM. Patience, loner.')).toBeVisible();
  }
  await shot(page, '22-results-not-revealed');
  await page.getByRole('button', { name: 'go pick' }).click();
  await expect(page.getByRole('group', { name: 'number keypad' })).toBeVisible();
});

test('unknown page', async ({ page }) => {
  await page.goto('/definitely/not/here');
  await expect(page.getByText('This page is too lonely. Even for us.')).toBeVisible();
  await shot(page, '23-not-found');
  await page.getByRole('link', { name: 'back to picking' }).click();
  await expect(page.getByRole('group', { name: 'number keypad' })).toBeVisible();
});

test('brag copies share text', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/results/2026-12-13');
  await page.getByRole('button', { name: 'brag' }).click();
  await expect(page.getByText('copied. go flex.')).toBeVisible();
  const text = await page.evaluate(() => navigator.clipboard.readText());
  expect(text).toMatch(/^Lowque 13 Dec: /);
  // The link is the site's own home page (origin + base path), not a hard-coded domain.
  expect(text.endsWith(` ${new URL('/', page.url()).href}`)).toBe(true);
});
