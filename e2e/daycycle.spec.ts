// A whole day with several real guests: pick, close, reveal, rewards, the glow-up shop,
// the winner's banner message and moderation.
import { expect, test, type Page } from '@playwright/test';
import { ADMIN_TOKEN, expectNoHorizontalOverflow, guest, pickViaUi, scenario, setClock, shot, state } from './helpers';

test.describe.configure({ mode: 'serial' });

async function devSignIn(page: Page, email: string) {
  const form = page.getByRole('form', { name: 'Dev sign in' });
  await form.getByLabel('email').fill(email);
  await form.getByRole('button', { name: 'Dev sign in' }).click();
  await expect(form).toHaveCount(0);
}

test('full day cycle: six guests, reveal, tiers, coins, shop, banner', async ({ browser, request, baseURL }) => {
  test.setTimeout(120_000);
  // Empty DB, 10:00 IST on 20 Dec.
  await scenario(request, '2026-12-20T04:30:00Z', false);

  const names = ['A', 'B', 'C', 'D', 'E', 'F'] as const;
  const picks: Record<(typeof names)[number], string> = { A: '5', B: '5', C: '5', D: '9', E: '12', F: '4' };
  const p: Record<string, Page> = {};
  for (const n of names) {
    const g = await guest(browser, baseURL!);
    p[n] = g.page;
    await pickViaUi(g.page, picks[n]);
  }
  // F tries to pick again (twice-attempt): refused, original pick stays.
  const again = await p.F.request.post('/api/pick', { data: { number: '4' } });
  expect(again.status()).toBe(409);
  expect((await again.json()).error).toBe('already_picked');
  expect((await state(p.F)).openRound.players).toBe(6);

  // No banner yet (no revealed rounds).
  await p.A.reload();
  await expect(p.A.getByText('no winner yet. could be you.')).toBeVisible();

  // 23:05 IST: closed. Everyone sees the countdown with their pick.
  await setClock(request, '2026-12-20T17:35:00Z');
  await p.D.reload();
  await expect(p.D.getByRole('timer')).toBeVisible();
  await expect(p.D.getByText('you said 9. fingers crossed.')).toBeVisible();

  // 23:15 IST: revealed. 4 is the lowest unique number -> F wins; 9 and 12 are tier 2.
  await setClock(request, '2026-12-20T17:45:00Z');
  const lines: Record<string, string> = {
    A: 'You said 5. So did two others.',
    B: 'You said 5. So did two others.',
    C: 'You said 5. So did two others.',
    D: 'Solo! +100',
    E: 'Solo! +100',
    F: 'You won!',
  };
  const coins: Record<string, number> = { A: 0, B: 0, C: 0, D: 100, E: 100, F: 1000 };
  for (const n of names) {
    await p[n].reload();
    await expect(p[n].locator('.winner__number')).toHaveText('4');
    await expect(p[n].getByRole('region', { name: 'your result' })).toContainText(lines[n]);
    const s = await state(p[n]);
    expect(s.me.coins, n).toBe(coins[n]);
    expect(s.me.coinsPending, n).toBe(true);
    expect(s.defaultView).toBe('results');
    expect(s.lastRoundId).toBe('2026-12-20');
  }
  const chips = p.A.getByRole('region', { name: 'also solo, plus 100 each' }).getByRole('listitem');
  await expect(chips).toHaveCount(2);
  await expect(chips.nth(0)).toContainText('9');
  await expect(chips.nth(1)).toContainText('12');
  const chart = p.A.getByRole('list', { name: 'picks for numbers 1 to 20' });
  await expect(chart.locator('[data-n="5"]')).toHaveAttribute('data-dots', '3');
  await expect(chart.locator('[data-n="5"]')).toHaveClass(/dots__col--mine/);
  await expect(chart.locator('[data-n="4"]')).toHaveClass(/dots__col--winner/);
  await expect(chart.locator('[data-n="9"]')).toHaveClass(/dots__col--unique/);
  const res = await (await p.A.request.get('/api/results/latest')).json();
  expect(res).toMatchObject({ roundId: '2026-12-20', players: 6, uniqueCount: 3, winner: { number: 4 } });
  await shot(p.F, '09-results-you-won');
  await shot(p.A, '10-results-crowded');

  // ---- D: guest coins are pending; sign in; buy the cap; crown is too expensive ----
  const d = p.D;
  await d.goto('/glow-up');
  await expect(d.getByText('Coins are pending. Sign in with Google to spend them.')).toBeVisible();
  await expect(d.getByLabel('100 coins, pending')).toBeVisible();
  await d.getByRole('tab', { name: 'Hat' }).click();
  await d.getByRole('button', { name: 'cap, 50 coins' }).click();
  await expect(d.getByRole('status').filter({ hasText: 'Sign in with Google to spend coins.' })).toBeVisible();
  await expectNoHorizontalOverflow(d);
  await shot(d, '11-glowup-guest');

  await d.getByRole('button', { name: 'sign in', exact: true }).click();
  await expect(d.getByRole('dialog', { name: 'sign in to spend' })).toBeVisible();
  await shot(d, '12-signin-sheet');
  await devSignIn(d, 'dee@e2e.test');
  await expect(d.getByText('Coins are pending.')).toHaveCount(0);
  await expect(d.getByLabel('100 coins', { exact: true })).toBeVisible();
  expect((await state(d)).me).toMatchObject({ isGuest: false, coinsPending: false, coins: 100 });

  await d.getByRole('tab', { name: 'Hat' }).click();
  await d.getByRole('button', { name: 'cap, 50 coins' }).click();
  const confirm = d.getByRole('dialog', { name: 'Buy for 50?' });
  await expect(confirm).toBeVisible();
  await confirm.getByRole('button', { name: 'yes, buy' }).click();
  await expect(d.getByText('Yours now. Looking expensive.')).toBeVisible();
  await expect(d.getByLabel('50 coins', { exact: true })).toBeVisible();
  await expect(d.getByRole('img', { name: 'your avatar preview' })).toHaveAttribute('data-hat', 'cap');
  await expect(d.getByRole('button', { name: 'cap, wearing' })).toBeVisible();
  expect((await state(d)).me.avatar.hat).toBe('cap');

  await d.getByRole('button', { name: 'crown, 300 coins' }).click();
  await d.getByRole('dialog', { name: 'Buy for 300?' }).getByRole('button', { name: 'yes, buy' }).click();
  await expect(d.getByText('Not enough coins. Go be lonely and win some.')).toBeVisible();
  await expect(d.getByRole('img', { name: 'your avatar preview' })).toHaveAttribute('data-hat', 'cap');
  await expect(d.getByLabel('50 coins', { exact: true })).toBeVisible();
  await shot(d, '13-glowup-signed-in');

  // Free items equip; unequip back to sprout and to cap again (owned).
  await d.getByRole('button', { name: 'sprout, free' }).click();
  await expect(d.getByRole('img', { name: 'your avatar preview' })).toHaveAttribute('data-hat', 'sprout');
  await d.getByRole('button', { name: 'cap, owned' }).click();
  await expect(d.getByRole('img', { name: 'your avatar preview' })).toHaveAttribute('data-hat', 'cap');

  // Header chip shows the new avatar.
  await d.goto('/');
  await d.getByRole('button', { name: 'PICK FOR TOMORROW' }).click();
  await expect(d.locator('.me-chip svg')).toHaveAttribute('data-hat', 'cap');

  // ---- after midnight: F (guest winner) holds the banner ----
  await setClock(request, '2026-12-20T19:00:00Z'); // 00:30 IST, 21 Dec
  const f = p.F;
  const fName = (await state(f)).me.displayName as string;
  await f.goto('/');
  const banner = f.getByLabel("last night's winner");
  await expect(banner).toContainText(`${fName} won with 4`);
  // A guest winner is asked to sign in instead of getting the message form.
  await expect(banner.getByRole('link', { name: /sign in to claim your coins/ })).toBeVisible();
  await expect(banner.getByRole('button', { name: /say something/ })).toHaveCount(0);
  // The API still refuses a guest message.
  const guestMsg = await f.request.post('/api/banner/message', { data: { message: 'hello world' } });
  expect(guestMsg.status()).toBe(401);
  await shot(f, '14-banner-guest-winner');

  // Others can't post.
  const notHolder = await p.A.request.post('/api/banner/message', { data: { message: 'me me me' } });
  expect(notHolder.status()).toBe(403);
  await p.A.goto('/');
  await expect(p.A.getByLabel("last night's winner").getByRole('button', { name: /say something/ })).toHaveCount(0);

  // F signs in (via glow-up), keeps 1000 coins and the banner.
  await f.goto('/glow-up');
  await f.getByRole('button', { name: 'sign in', exact: true }).click();
  await devSignIn(f, 'eff@e2e.test');
  await expect(f.getByLabel('1000 coins', { exact: true })).toBeVisible();

  await f.goto('/');
  await banner.getByRole('button', { name: 'say something (60 chars)' }).click();
  const box = banner.getByRole('textbox');
  await box.fill('visit www.lowque.com');
  await banner.getByRole('button', { name: 'post' }).click();
  await expect(banner.getByRole('alert')).toHaveText('No links, emails or phone numbers. 60 chars max.');
  await box.fill('call 98765 43210');
  await banner.getByRole('button', { name: 'post' }).click();
  await expect(banner.getByRole('alert')).toHaveText('No links, emails or phone numbers. 60 chars max.');
  await box.fill('tum sab bhenchod');
  await banner.getByRole('button', { name: 'post' }).click();
  await expect(banner.getByRole('alert')).toHaveText("That one's not banner-friendly. Keep it clean.");
  // maxLength caps the input at 60
  await box.fill('x'.repeat(80));
  await expect(box).toHaveValue('x'.repeat(60));

  // XSS-looking text is rendered as plain text.
  let dialogs = 0;
  f.on('dialog', (dlg) => {
    dialogs++;
    void dlg.dismiss();
  });
  const xss = '<img src=x onerror=alert(1)><b>hi</b>';
  await box.fill(xss);
  await banner.getByRole('button', { name: 'post' }).click();
  await expect(banner.locator('.banner__quote')).toHaveText(`"${xss}"`);
  await expect(banner.locator('img')).toHaveCount(0);
  await expect(banner.locator('b')).toHaveCount(0);
  await shot(f, '15-banner-message');

  // Everyone sees it.
  await p.B.goto('/');
  await expect(p.B.getByLabel("last night's winner").locator('.banner__quote')).toHaveText(`"${xss}"`);
  await expect(p.B.locator('.banner img')).toHaveCount(0);

  // Unicode is fine.
  await f.reload();
  await banner.getByRole('button', { name: 'change your line' }).click();
  await banner.getByRole('textbox').fill('अकेला और खुश, Zoë');
  await banner.getByRole('button', { name: 'post' }).click();
  await expect(banner.locator('.banner__quote')).toHaveText('"अकेला और खुश, Zoë"');
  expect(dialogs).toBe(0);

  // ---- admin hides the banner ----
  const bad = await request.post('/api/admin/banner/hide', { data: { roundId: '2026-12-20', what: 'banner' }, headers: { 'x-admin-token': 'nope' } });
  expect(bad.status()).toBe(401);
  expect((await bad.json()).error).toBe('unauthorized');
  const hide = await request.post('/api/admin/banner/hide', {
    data: { roundId: '2026-12-20', what: 'banner' },
    headers: { 'x-admin-token': ADMIN_TOKEN },
  });
  expect(hide.status()).toBe(200);
  for (const pg of [f, p.B]) {
    await pg.goto('/');
    await expect(pg.getByText("last night's winner is keeping it low-key.")).toBeVisible();
    await expect(pg.locator('.banner')).not.toContainText(fName);
    await expect(pg.locator('.banner')).not.toContainText('अकेला');
  }
  const s = await state(f);
  expect(s.banner).toMatchObject({ hidden: true, message: null });
  expect(s.me.coins).toBe(1000); // winner keeps coins
  await shot(f, '16-banner-hidden');
  const post = await f.request.post('/api/banner/message', { data: { message: 'back again' } });
  expect(post.status()).toBe(403);
});
