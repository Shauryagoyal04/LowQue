import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeMe, makeResults, makeState, mockApi } from '../test/mockApi';
import { renderApp } from '../test/render';

describe('Home view switching', () => {
  it('shows the Pick view for defaultView=pick', async () => {
    mockApi({ 'GET /api/state': { body: makeState() } });
    renderApp('/');
    expect(await screen.findByRole('group', { name: 'number keypad' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'stats' })).toHaveAttribute('href', '/stats');
  });

  it('shows the Picked view when myPick is set', async () => {
    mockApi({ 'GET /api/state': { body: makeState({ myPick: 14 }) } });
    renderApp('/');
    expect(await screen.findByText(/Locked in\./)).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'number keypad' })).toBeNull();
    expect(screen.getByLabelText('your number: 14, locked')).toBeInTheDocument();
    expect(screen.getByText('If you win, this is you on the banner:')).toBeInTheDocument();
    expect(screen.getByText('(say something)')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Glow up' })).toHaveAttribute('href', '/glow-up');
    expect(screen.getByRole('button', { name: 'Save with Google' })).toBeInTheDocument();
    expect(screen.getByText(/reveal in/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'stats' })).toHaveAttribute('href', '/stats');
  });

  it('hides Save with Google when signed in', async () => {
    mockApi({ 'GET /api/state': { body: makeState({ myPick: 14, me: makeMe({ isGuest: false, coinsPending: false }) }) } });
    renderApp('/');
    await screen.findByText(/Locked in\./);
    expect(screen.queryByRole('button', { name: 'Save with Google' })).toBeNull();
  });

  it('Save with Google opens the dev sign-in and reloads state', async () => {
    const api = mockApi({
      'GET /api/state': { body: makeState({ myPick: 14 }) },
      'POST /api/auth/dev': { body: { ok: true } },
    });
    const { user } = renderApp('/');
    await user.click(await screen.findByRole('button', { name: 'Save with Google' }));
    api.on('GET /api/state', { body: makeState({ myPick: 14, me: makeMe({ isGuest: false }) }) });
    await user.type(screen.getByLabelText('email'), 'a@b.co');
    await user.type(screen.getByLabelText('name'), 'Ann');
    await user.click(screen.getByRole('button', { name: 'Dev sign in' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Save with Google' })).toBeNull());
    expect(api.calls.find((c) => c.path === '/api/auth/dev')!.body).toEqual({ email: 'a@b.co', name: 'Ann' });
  });

  it('shows Results for defaultView=results, then switches to pick', async () => {
    mockApi({
      'GET /api/state': { body: makeState({ defaultView: 'results' }) },
      'GET /api/results/latest': { body: makeResults() },
    });
    const { user } = renderApp('/');
    expect(await screen.findByText('the loneliest number was')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'PICK FOR TOMORROW' }));
    expect(await screen.findByRole('group', { name: 'number keypad' })).toBeInTheDocument();
  });

  it('PICK FOR TOMORROW goes to Picked view if already picked', async () => {
    mockApi({
      'GET /api/state': { body: makeState({ defaultView: 'results', myPick: 3 }) },
      'GET /api/results/latest': { body: makeResults() },
    });
    const { user } = renderApp('/');
    await user.click(await screen.findByRole('button', { name: 'PICK FOR TOMORROW' }));
    expect(await screen.findByText(/Locked in\./)).toBeInTheDocument();
  });

  it('shows the Countdown view and refetches when it hits zero', async () => {
    const now = Date.now();
    const state = makeState({
      phase: 'closed',
      defaultView: 'countdown',
      now: new Date(now).toISOString(),
      openRound: {
        id: '2026-12-14',
        closesAt: new Date(now - 10 * 60_000).toISOString(),
        revealAt: new Date(now + 1200).toISOString(),
        players: 10,
      },
    });
    const api = mockApi({ 'GET /api/state': { body: state } });
    renderApp('/');
    expect(await screen.findByRole('timer')).toHaveTextContent(/^00:00:0[12]$/);
    expect(screen.getByText('picking is closed. reveal in')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'stats' })).toHaveAttribute('href', '/stats');
    api.on('GET /api/state', { body: makeState({ defaultView: 'results' }) });
    api.on('GET /api/results/latest', { body: makeResults() });
    await waitFor(() => expect(api.count('GET', '/api/state')).toBeGreaterThanOrEqual(2), { timeout: 4000 });
    expect(await screen.findByText('the loneliest number was')).toBeInTheDocument();
  });

  it('shows an on-brand error with retry', async () => {
    const api = mockApi({ 'GET /api/state': { status: 500, body: { error: 'oops', message: 'boom' } } });
    const { user } = renderApp('/');
    expect(await screen.findByText('Something went sideways.')).toBeInTheDocument();
    api.on('GET /api/state', { body: makeState() });
    await user.click(screen.getByRole('button', { name: 'try again' }));
    expect(await screen.findByRole('group', { name: 'number keypad' })).toBeInTheDocument();
  });
});
