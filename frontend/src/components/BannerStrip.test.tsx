import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { err, makeMe, makeState, mockApi } from '../test/mockApi';
import { renderApp } from '../test/render';

const holderState = () =>
  makeState({
    me: makeMe({ displayName: 'SleepyOtter11', isGuest: false, coinsPending: false }),
    banner: {
      roundId: '2026-12-13',
      winningNumber: 7,
      player: { displayName: 'SleepyOtter11', avatar: makeMe().avatar },
      message: null,
      hidden: false,
    },
  });

describe('banner message', () => {
  it('is not offered to non-holders', async () => {
    mockApi({ 'GET /api/state': { body: makeState() } });
    renderApp('/');
    await screen.findByText('SleepyOtter11');
    expect(screen.queryByRole('button', { name: /say something/ })).toBeNull();
  });

  it('is not offered for an old round', async () => {
    mockApi({ 'GET /api/state': { body: { ...holderState(), lastRoundId: '2026-12-14' } } });
    renderApp('/');
    await screen.findByRole('group', { name: 'number keypad' });
    expect(screen.getByLabelText("last night's winner")).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /say something/ })).toBeNull();
  });

  it('holder posts a message; typing does not hit the keypad', async () => {
    const api = mockApi({ 'GET /api/state': { body: holderState() }, 'POST /api/banner/message': { body: { ok: true } } });
    const { user } = renderApp('/');
    await user.click(await screen.findByRole('button', { name: 'say something (60 chars)' }));
    const input = screen.getByLabelText('say something (60 chars)');
    expect(input).toHaveAttribute('maxLength', '60');
    await user.type(input, 'lonely 4 life');
    expect(screen.getByLabelText('no number yet')).toBeInTheDocument();
    const s = holderState();
    api.on('GET /api/state', { body: { ...s, banner: { ...s.banner!, message: 'lonely 4 life' } } });
    await user.click(screen.getByRole('button', { name: 'post' }));
    await waitFor(() => expect(api.calls.find((c) => c.path === '/api/banner/message')?.body).toEqual({ message: 'lonely 4 life' }));
    expect(await screen.findByText('"lonely 4 life"')).toBeInTheDocument();
  });

  it.each([
    ['message_blocked', "That one's not banner-friendly"],
    ['message_invalid', 'No links, emails or phone numbers'],
  ])('shows %s', async (code, text) => {
    mockApi({ 'GET /api/state': { body: holderState() }, 'POST /api/banner/message': err(400, code) });
    const { user } = renderApp('/');
    await user.click(await screen.findByRole('button', { name: 'say something (60 chars)' }));
    await user.type(screen.getByLabelText('say something (60 chars)'), 'visit www.spam.com{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent(text);
  });
});

describe('hidden banner (backend still sends the player)', () => {
  it('shows neither the player nor the message, and no message form even for the holder', async () => {
    const s = holderState();
    mockApi({
      'GET /api/state': {
        body: {
          ...s,
          me: makeMe({ displayName: 'SomeoneElse01' }),
          banner: { ...s.banner, player: { displayName: 'NaughtyWinner99', avatar: makeMe().avatar }, message: null, hidden: true },
        },
      },
    });
    renderApp('/');
    await screen.findByText("last night's winner is keeping it low-key.");
    expect(screen.queryByText(/NaughtyWinner99/)).toBeNull();
    expect(screen.queryByLabelText("last night's winner")).toBeNull();
    expect(screen.queryByRole('button', { name: /say something/ })).toBeNull();
  });
});

describe('guest banner holder', () => {
  it('is asked to sign in instead of getting the message form', async () => {
    const st = holderState();
    mockApi({ 'GET /api/state': { body: { ...st, me: { ...st.me, isGuest: true, coinsPending: true } } } });
    renderApp('/');
    expect(await screen.findByRole('link', { name: /sign in to claim your coins/ })).toHaveAttribute('href', '/glow-up');
    expect(screen.queryByRole('button', { name: /say something/ })).toBeNull();
  });
});
