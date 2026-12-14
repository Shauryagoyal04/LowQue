// Home screen in each phase of the IST day, against the seeded backend.
import { expect, test } from '@playwright/test';
import { expectNoHorizontalOverflow, scenario, setClock, shot, state, tapNumber } from './helpers';

test.describe('pick phase (15:30 IST)', () => {
  test.beforeEach(async ({ request }) => {
    await scenario(request, '2026-12-14T10:00:00Z');
  });

  test('banner, keypad + keyboard entry, lock, reload, no second pick', async ({ page }) => {
    await page.goto('/');
    const latest = await (await page.request.get('/api/results/latest')).json();
    expect(latest.roundId).toBe('2026-12-13');

    // Banner shows the seeded winner and message.
    const banner = page.getByLabel("last night's winner");
    await expect(banner).toContainText(`${latest.winner.displayName} won with ${latest.winner.number}`);
    await expect(banner).toContainText('"first try, no notes"');

    await expect(page.getByText('closes in')).toBeVisible();
    await expect(page.getByText('07:30:0')).toBeVisible(); // 23:00 IST minus 15:30 IST
    await expect(page.getByText('18 playing')).toBeVisible();
    await expect(page.getByRole('button', { name: 'PICK A NUMBER' })).toBeDisabled();
    await expectNoHorizontalOverflow(page);
    await shot(page, '01-pick-empty');

    const display = page.getByLabel(/^(your number|no number yet)/);
    // Leading zero is blocked (keypad and keyboard).
    await tapNumber(page, '0');
    await expect(display).toHaveAttribute('aria-label', 'no number yet');
    await page.keyboard.press('0');
    await expect(display).toHaveAttribute('aria-label', 'no number yet');

    // Physical keyboard: 9-digit cap.
    await page.keyboard.type('1234567890');
    await expect(display).toHaveAttribute('aria-label', 'your number: 123456789');
    await expect(page.getByRole('button', { name: 'LOCK 123456789!' })).toBeEnabled();
    await expectNoHorizontalOverflow(page);
    await shot(page, '02-pick-9-digits');
    await page.keyboard.press('Backspace');
    await expect(display).toHaveAttribute('aria-label', 'your number: 12345678');
    await page.keyboard.press('Escape');
    await expect(display).toHaveAttribute('aria-label', 'no number yet');

    // Keypad: 1, 0, 4 -> 104; backspace twice; then 4 -> 14.
    await tapNumber(page, '104');
    await expect(display).toHaveAttribute('aria-label', 'your number: 104');
    await page.getByRole('button', { name: 'Backspace' }).click();
    await page.getByRole('button', { name: 'Backspace' }).click();
    await tapNumber(page, '4');
    await expect(display).toHaveAttribute('aria-label', 'your number: 14');
    await page.getByRole('button', { name: 'clear' }).click();
    await expect(display).toHaveAttribute('aria-label', 'no number yet');
    await tapNumber(page, '14');
    await shot(page, '03-pick-14');

    // The request body is the string form.
    const [req] = await Promise.all([
      page.waitForRequest((r) => r.url().endsWith('/api/pick') && r.method() === 'POST'),
      page.getByRole('button', { name: 'LOCK 14!' }).click(),
    ]);
    expect(req.postDataJSON()).toEqual({ number: '14' });

    await expect(page.getByText('No take-backs.')).toBeVisible();
    await expect(page.getByLabel('your number: 14, locked')).toBeVisible();
    await expect(page.getByText('reveal in')).toBeVisible();
    await expect(page.getByText('19 playing')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save with Google' })).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await shot(page, '04-picked');

    // Reload keeps the Picked view (server knows myPick).
    await page.reload();
    await expect(page.getByLabel('your number: 14, locked')).toBeVisible();
    await expect(page.getByRole('group', { name: 'number keypad' })).toHaveCount(0);
    expect((await state(page)).myPick).toBe(14);

    // A second pick is impossible: no keypad in the UI and the API refuses.
    const second = await page.request.post('/api/pick', { data: { number: '15' } });
    expect(second.status()).toBe(409);
    expect((await second.json()).error).toBe('already_picked');
  });

  test('how it works sheet', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'How it works' }).click();
    const sheet = page.getByRole('dialog', { name: 'how it works' });
    await expect(sheet).toBeVisible();
    await shot(page, '05-how-it-works');
    // typing digits while the sheet is open does nothing
    await page.keyboard.type('5');
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
    await expect(page.getByLabel('no number yet')).toBeVisible();
  });
});

test.describe('closed phase', () => {
  test('countdown view with ~6 minutes to go', async ({ page, request }) => {
    await scenario(request, '2026-12-14T10:00:00Z');
    await page.goto('/');
    await tapNumber(page, '21');
    await page.getByRole('button', { name: 'LOCK 21!' }).click();
    await expect(page.getByText('No take-backs.')).toBeVisible();

    await setClock(request, '2026-12-14T17:35:00Z');
    await page.reload();
    const timer = page.getByRole('timer');
    await expect(timer).toBeVisible();
    await expect(page.getByText('picking is closed. reveal in')).toBeVisible();
    const label = (await timer.getAttribute('aria-label'))!;
    const m = /reveal in (\d\d):(\d\d):(\d\d)/.exec(label)!;
    const secs = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
    expect(secs).toBeGreaterThan(5 * 60 + 50);
    expect(secs).toBeLessThanOrEqual(6 * 60);
    await expect(page.getByText('you said 21. fingers crossed.')).toBeVisible();
    await expect(page.getByRole('group', { name: 'number keypad' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /LOCK|PICK A NUMBER/ })).toHaveCount(0);

    const s = await state(page);
    expect(s).toMatchObject({ phase: 'closed', defaultView: 'countdown', myPick: 21, openRound: { id: '2026-12-14' } });
    const pick = await page.request.post('/api/pick', { data: { number: '3' } });
    expect(pick.status()).toBe(409);
    expect((await pick.json()).error).toBe('round_closed');
    await expectNoHorizontalOverflow(page);
    await shot(page, '06-countdown');
  });
});

test.describe('results phase (23:15 IST)', () => {
  test('results by default, dot chart, winner, PICK FOR TOMORROW', async ({ page, request }) => {
    await scenario(request, '2026-12-14T17:45:00Z');
    await page.goto('/');
    const latest = await (await page.request.get('/api/results/latest')).json();
    expect(latest.roundId).toBe('2026-12-14');

    await expect(page.getByText('the loneliest number was')).toBeVisible();
    const winner = page.getByRole('region', { name: 'winner' });
    await expect(winner.locator('.winner__number')).toHaveText(String(latest.winner.number));
    await expect(winner).toContainText(latest.winner.displayName);
    await expect(winner).toContainText('+1,000 coins');

    const chart = page.getByRole('list', { name: 'picks for numbers 1 to 20' });
    await expect(chart.getByRole('listitem')).toHaveCount(20);
    if (latest.winner.number <= 20) {
      await expect(chart.locator(`[data-n="${latest.winner.number}"]`)).toHaveClass(/dots__col--winner/);
    }
    await expect(page.getByText('one dot, one person. a tower means a crowd.')).toBeVisible();
    if (latest.paid.length) {
      await expect(page.getByRole('region', { name: 'also solo, plus 100 each' }).getByRole('listitem')).toHaveCount(latest.paid.length);
    }
    await expect(page.getByText('You sat this one out.')).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await shot(page, '07-results');

    await page.getByRole('button', { name: 'PICK FOR TOMORROW' }).click();
    await expect(page.getByRole('group', { name: 'number keypad' })).toBeVisible();
    // The banner now shows tonight's winner.
    await expect(page.getByLabel("last night's winner")).toContainText(`won with ${latest.winner.number}`);
    await tapNumber(page, '33');
    await page.getByRole('button', { name: 'LOCK 33!' }).click();
    await expect(page.getByLabel('your number: 33, locked')).toBeVisible();
    const s = await state(page);
    expect(s.openRound.id).toBe('2026-12-15');
    expect(s.myPick).toBe(33);
    await shot(page, '08-picked-tomorrow');
  });

  test('after midnight IST: pick view by default', async ({ page, request }) => {
    await scenario(request, '2026-12-14T18:35:00Z'); // 00:05 IST on the 15th
    await page.goto('/');
    await expect(page.getByRole('group', { name: 'number keypad' })).toBeVisible();
    const s = await state(page);
    expect(s).toMatchObject({ defaultView: 'pick', phase: 'open', openRound: { id: '2026-12-15' }, lastRoundId: '2026-12-14' });
    await expect(page.getByText('22:55:0')).toBeVisible(); // closes 23:00 IST
  });
});

test.describe('live transitions (countdowns hit zero and the page refetches)', () => {
  test('pick -> closed at 23:00 IST, closed -> results at 23:11 IST', async ({ page, request }) => {
    await scenario(request, '2026-12-14T17:29:57Z'); // 22:59:57 IST
    await page.goto('/');
    await expect(page.getByRole('group', { name: 'number keypad' })).toBeVisible();
    await setClock(request, '2026-12-14T17:30:01Z'); // the server moves on while the page counts down
    await expect(page.getByRole('timer')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole('group', { name: 'number keypad' })).toHaveCount(0);

    await setClock(request, '2026-12-14T17:40:57Z'); // 23:10:57 IST
    await page.reload();
    await expect(page.getByRole('timer')).toHaveAttribute('aria-label', /reveal in 00:00:0[0-3]/);
    await setClock(request, '2026-12-14T17:41:02Z');
    await expect(page.getByText('the loneliest number was')).toBeVisible({ timeout: 10_000 });
  });

  test('a pick that races the close is refused and lands on the countdown', async ({ page, request }) => {
    await scenario(request, '2026-12-14T17:29:00Z');
    await page.goto('/');
    await tapNumber(page, '6');
    await setClock(request, '2026-12-14T17:30:00Z'); // exactly 23:00:00.000 IST is closed
    await page.getByRole('button', { name: 'LOCK 6!' }).click();
    // 409 round_closed -> the page refetches state and lands on the closed-phase countdown
    await expect(page.getByRole('timer')).toBeVisible();
    await expect(page.getByText('you sat this one out.')).toBeVisible();
    expect((await state(page)).myPick).toBeNull();
  });
});

test('streak: three days in a row shows the +3 bonus and the 3d chip', async ({ page, request }) => {
  await scenario(request, '2026-12-12T06:00:00Z', false);
  await page.goto('/');
  await expect(page.locator('.me-chip')).toBeVisible();
  expect((await page.request.post('/api/pick', { data: { number: '11' } })).status()).toBe(201);
  await setClock(request, '2026-12-13T06:00:00Z');
  expect((await page.request.post('/api/pick', { data: { number: '12' } })).status()).toBe(201);
  await setClock(request, '2026-12-14T06:00:00Z');
  await page.reload();
  await expect(page.locator('.me-chip')).toContainText('2d');
  await tapNumber(page, '13');
  await page.getByRole('button', { name: 'LOCK 13!' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'streak bonus' })).toContainText('+3');
  await expect(page.locator('.me-chip')).toContainText('3d');
  // sole picker on the 12th and 13th, so two wins (2 x 1000) plus the +3 streak bonus
  expect((await state(page)).me).toMatchObject({ streak: 3, coins: 2003 });
  // missing a day resets the displayed streak
  await setClock(request, '2026-12-16T06:00:00Z');
  await page.reload();
  expect((await state(page)).me.streak).toBe(0);
  await expect(page.locator('.me-chip__streak')).toHaveCount(0);
});
