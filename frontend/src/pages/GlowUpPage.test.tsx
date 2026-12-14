import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AV, err, makeMe, makeShop, mockApi } from '../test/mockApi';
import { renderApp } from '../test/render';

const signedIn = makeMe({ isGuest: false, coinsPending: false, coins: 420 });

function setup(opts: { me?: ReturnType<typeof makeMe>; shop?: ReturnType<typeof makeShop> } = {}) {
  const api = mockApi({
    'GET /api/me': { body: opts.me ?? signedIn },
    'GET /api/shop': { body: opts.shop ?? makeShop() },
    'PUT /api/me/avatar': ({ body }) => ({ body: { avatar: body } }),
  });
  const r = renderApp('/glow-up');
  return { api, ...r };
}

const tile = (name: RegExp) => within(screen.getByRole('tabpanel')).getByRole('button', { name });
const preview = () => screen.getByRole('img', { name: 'your avatar preview' });

describe('Glow up', () => {
  it('shows balance, preview, tabs and tiles', async () => {
    setup();
    expect(await screen.findByLabelText('420 coins')).toBeInTheDocument();
    expect(preview()).toBeInTheDocument();
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Background', 'Face', 'Hat', 'Eyes']);
    expect(tile(/^lime/)).toHaveAttribute('aria-pressed', 'true');
    expect(within(tile(/^lime/)).getByText('on')).toBeInTheDocument();
    expect(within(tile(/^yellow/)).getByText('free')).toBeInTheDocument();
    expect(within(tile(/^pink/)).getByText('60')).toBeInTheDocument();
    expect(screen.queryByText(/Coins are pending/)).toBeNull();
    expect(screen.getByRole('button', { name: 'sign out' })).toBeInTheDocument();
  });

  it('equips a free item', async () => {
    const { api, user } = setup();
    await screen.findByRole('tabpanel');
    await user.click(screen.getByRole('tab', { name: 'Eyes' }));
    await user.click(tile(/^happy/));
    await waitFor(() => expect(preview()).toHaveAttribute('data-eyes', 'happy'));
    expect(api.calls.find((c) => c.method === 'PUT')!.body).toEqual({ ...AV, eyes: 'happy' });
    expect(api.count('POST', '/api/shop/buy')).toBe(0);
  });

  it('equips an owned paid item without buying', async () => {
    const { api, user } = setup();
    await screen.findByRole('tabpanel');
    await user.click(screen.getByRole('tab', { name: 'Hat' }));
    expect(within(tile(/^cap/)).getByText('owned')).toBeInTheDocument();
    await user.click(tile(/^cap/));
    await waitFor(() => expect(preview()).toHaveAttribute('data-hat', 'cap'));
    expect(api.count('POST', '/api/shop/buy')).toBe(0);
  });

  it('buys then equips an unowned item after confirming', async () => {
    const { api, user } = setup();
    api.on('POST /api/shop/buy', { body: { ok: true, coins: 120 } });
    await screen.findByRole('tabpanel');
    await user.click(screen.getByRole('tab', { name: 'Hat' }));
    await user.click(tile(/^crown/));
    const dialog = screen.getByRole('dialog', { name: 'Buy for 300?' });
    const owned = makeShop({ coins: 120 });
    owned.items = owned.items.map((i) => (i.id === 'hat:crown' ? { ...i, owned: true } : i));
    api.on('GET /api/shop', { body: owned });
    await user.click(within(dialog).getByRole('button', { name: 'yes, buy' }));
    await waitFor(() => expect(preview()).toHaveAttribute('data-hat', 'crown'));
    expect(api.calls.find((c) => c.path === '/api/shop/buy')!.body).toEqual({ itemId: 'hat:crown' });
    expect(api.calls.filter((c) => c.method === 'PUT').at(-1)!.body).toEqual({ ...AV, hat: 'crown' });
    expect(await screen.findByLabelText('120 coins')).toBeInTheDocument();
    expect(screen.getByText('Yours now. Looking expensive.')).toBeInTheDocument();
  });

  it('cancelling the confirm buys nothing', async () => {
    const { api, user } = setup();
    await screen.findByRole('tabpanel');
    await user.click(screen.getByRole('tab', { name: 'Eyes' }));
    await user.click(tile(/^shades/));
    await user.click(screen.getByRole('button', { name: 'nah' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(api.count('POST', '/api/shop/buy')).toBe(0);
  });

  it('not enough coins shows a playful message', async () => {
    const { api, user } = setup({ shop: makeShop({ coins: 10 }) });
    api.on('POST /api/shop/buy', err(402, 'not_enough_coins'));
    await screen.findByRole('tabpanel');
    await user.click(screen.getByRole('tab', { name: 'Hat' }));
    await user.click(tile(/^crown/));
    await user.click(screen.getByRole('button', { name: 'yes, buy' }));
    expect(await screen.findByText('Not enough coins. Go be lonely and win some.')).toBeInTheDocument();
    expect(preview()).toHaveAttribute('data-hat', 'none');
    expect(api.count('PUT', '/api/me/avatar')).toBe(0);
  });

  it('guests see the pending strip and cannot buy', async () => {
    const { api, user } = setup({ me: makeMe(), shop: makeShop({ coins: 30, coinsPending: true }) });
    expect(await screen.findByText('Coins are pending. Sign in with Google to spend them.')).toBeInTheDocument();
    expect(screen.getByText('pending')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'sign out' })).toBeNull();
    await user.click(screen.getByRole('tab', { name: 'Background' }));
    await user.click(tile(/^pink/));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText('Sign in with Google to spend coins.')).toBeInTheDocument();
    expect(api.count('POST', '/api/shop/buy')).toBe(0);
    // free items still work for guests
    await user.click(tile(/^yellow/));
    await waitFor(() => expect(preview()).toHaveAttribute('data-bg', 'yellow'));
    // sign in button opens the sheet
    await user.click(screen.getByRole('button', { name: 'sign in' }));
    expect(screen.getByRole('dialog', { name: 'sign in to spend' })).toBeInTheDocument();
  });

  it('sign out posts logout and reloads', async () => {
    const { api, user } = setup();
    api.on('POST /api/auth/logout', { body: { ok: true } });
    await user.click(await screen.findByRole('button', { name: 'sign out' }));
    api.on('GET /api/me', { body: makeMe() });
    await waitFor(() => expect(api.count('POST', '/api/auth/logout')).toBe(1));
    await waitFor(() => expect(api.count('GET', '/api/me')).toBe(2));
  });

  describe('display name', () => {
    it('saves a valid name', async () => {
      const { api, user } = setup();
      const input = await screen.findByLabelText('name');
      await waitFor(() => expect(input).toHaveValue('CosmicMango42'));
      api.on('PATCH /api/me', ({ body }) => ({ body: { ...signedIn, displayName: body.displayName } }));
      await user.clear(input);
      await user.type(input, 'Loner_9{Enter}');
      expect(await screen.findByText('saved. fresh.')).toBeInTheDocument();
      expect(api.calls.find((c) => c.method === 'PATCH')!.body).toEqual({ displayName: 'Loner_9' });
    });

    it('catches invalid names before sending', async () => {
      const { api, user } = setup();
      const input = await screen.findByLabelText('name');
      await user.clear(input);
      await user.type(input, 'no spaces!{Enter}');
      expect(await screen.findByRole('alert')).toHaveTextContent('3 to 20 letters, digits or underscores');
      expect(api.count('PATCH', '/api/me')).toBe(0);
    });

    it.each([
      [400, 'invalid_name', '3 to 20 letters'],
      [400, 'name_blocked', "Let's keep it friendly"],
      [409, 'name_taken', 'Someone got there first'],
    ])('shows server error %s %s', async (status, code, text) => {
      const { api, user } = setup();
      api.on('PATCH /api/me', err(status, code));
      const input = await screen.findByLabelText('name');
      await user.clear(input);
      await user.type(input, 'Okay_Name{Enter}');
      expect(await screen.findByRole('alert')).toHaveTextContent(text);
      expect(input).toHaveAttribute('aria-invalid', 'true');
    });
  });
});
