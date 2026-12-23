import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { err, makeMe, makeState, mockApi } from '../test/mockApi';
import { renderApp } from '../test/render';

const display = () => screen.getByLabelText(/your number|no number yet/);
const keypad = () => within(screen.getByRole('group', { name: 'number keypad' }));
const key = (k: string) => keypad().getByRole('button', { name: k });

async function setup(stateOver = {}) {
  const api = mockApi({ 'GET /api/state': { body: makeState(stateOver) } });
  const r = renderApp('/');
  await screen.findByRole('group', { name: 'number keypad' });
  return { api, ...r };
}

describe('Pick view keypad', () => {
  it('shows the empty state', async () => {
    await setup();
    expect(display()).toHaveAttribute('aria-label', 'no number yet');
    expect(display()).toHaveAttribute('aria-live', 'polite');
    expect(screen.getByRole('button', { name: 'PICK A NUMBER' })).toBeDisabled();
    expect(screen.getByText(/Go low\. Stay/)).toBeInTheDocument();
    expect(screen.getByText('2,418 playing')).toBeInTheDocument();
    expect(screen.getByText(/closes in/)).toBeInTheDocument();
  });

  it('types digits, no leading zero, max 9', async () => {
    const { user } = await setup();
    await user.click(key('0'));
    expect(display()).toHaveAttribute('aria-label', 'no number yet');
    await user.click(key('1'));
    await user.click(key('0'));
    expect(display()).toHaveAttribute('aria-label', 'your number: 10');
    for (const d of '23456789') await user.click(key(d));
    expect(display()).toHaveAttribute('aria-label', 'your number: 102345678');
    expect(screen.getByRole('button', { name: 'LOCK 102345678!' })).toBeEnabled();
  });

  it('backspace and clear', async () => {
    const { user } = await setup();
    await user.click(key('4'));
    await user.click(key('2'));
    await user.click(key('Backspace'));
    expect(display()).toHaveAttribute('aria-label', 'your number: 4');
    await user.click(key('7'));
    await user.click(key('clear'));
    expect(display()).toHaveAttribute('aria-label', 'no number yet');
  });

  it('supports the physical keyboard', async () => {
    const { user } = await setup();
    await user.keyboard('0');
    expect(display()).toHaveAttribute('aria-label', 'no number yet');
    await user.keyboard('1234567890123');
    expect(display()).toHaveAttribute('aria-label', 'your number: 123456789');
    await user.keyboard('{Backspace}{Backspace}');
    expect(display()).toHaveAttribute('aria-label', 'your number: 1234567');
    await user.keyboard('{Escape}');
    expect(display()).toHaveAttribute('aria-label', 'no number yet');
  });

  it('Enter locks the number and shows the Picked view', async () => {
    const { api, user } = await setup();
    api.on('POST /api/pick', ({ body }) => ({ status: 201, body: { roundId: '2026-12-14', number: Number(body.number), streak: 5, streakBonus: 0 } }));
    await user.keyboard('14');
    expect(screen.getByRole('button', { name: 'LOCK 14!' })).toBeInTheDocument();
    api.on('GET /api/state', { body: makeState({ myPick: 14 }) });
    await user.keyboard('{Enter}');
    expect(await screen.findByText(/Locked in\./)).toBeInTheDocument();
    const pick = api.calls.find((c) => c.path === '/api/pick')!;
    expect(pick.method).toBe('POST');
    expect(pick.body).toEqual({ number: '14' });
    expect(pick.credentials).toBeUndefined(); // bearer tokens, no cookies
    expect(api.count('POST', '/api/pick')).toBe(1);
  });

  it('LOCK button flow shows streak bonus', async () => {
    const { api, user } = await setup();
    api.on('POST /api/pick', { status: 201, body: { roundId: '2026-12-14', number: 3, streak: 7, streakBonus: 7 } });
    await user.click(key('3'));
    await user.click(screen.getByRole('button', { name: 'LOCK 3!' }));
    expect(await screen.findByText('LOCKED')).toBeInTheDocument();
    expect(screen.getByText('+7')).toBeInTheDocument();
    expect(screen.getByText('Back at 11:11 PM. Pray nobody copies you.')).toBeInTheDocument();
  });

  it('round_closed shows a message and refetches state', async () => {
    const { api, user } = await setup();
    api.on('POST /api/pick', err(409, 'round_closed'));
    await user.keyboard('5');
    expect(api.count('GET', '/api/state')).toBe(1);
    await user.click(screen.getByRole('button', { name: 'LOCK 5!' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Too late');
    await waitFor(() => expect(api.count('GET', '/api/state')).toBe(2));
  });

  it('already_picked refetches and lands on the Picked view', async () => {
    const { api, user } = await setup();
    api.on('POST /api/pick', err(409, 'already_picked'));
    api.on('GET /api/state', { body: makeState({ myPick: 22 }) });
    await user.keyboard('5{Enter}');
    expect(await screen.findByText(/Locked in\./)).toBeInTheDocument();
    expect(screen.getByLabelText('your number: 22, locked')).toBeInTheDocument();
  });

  it('other errors keep the number so you can retry', async () => {
    const { api, user } = await setup();
    api.on('POST /api/pick', err(429, 'rate_limited'));
    await user.keyboard('8{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent('Easy, tiger');
    expect(display()).toHaveAttribute('aria-label', 'your number: 8');
  });

  it('opens the how it works sheet', async () => {
    const { user } = await setup();
    await user.click(screen.getByRole('button', { name: 'How it works' }));
    const dialog = screen.getByRole('dialog', { name: 'how it works' });
    expect(within(dialog).getAllByRole('listitem')).toHaveLength(3);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('shows winner banner and my chip', async () => {
    await setup({ me: makeMe({ displayName: 'Zed_01', streak: 4 }) });
    expect(screen.getByText('SleepyOtter11')).toBeInTheDocument();
    expect(screen.getByText('"first try"')).toBeInTheDocument();
    const chip = screen.getByRole('link', { name: /Zed_01/ });
    expect(chip).toHaveAttribute('href', '/glow-up');
    expect(within(chip).getByText('4d')).toBeInTheDocument();
  });

  it('shows the no-winner strip', async () => {
    await setup({ banner: { roundId: '2026-12-13', noWinner: true } });
    expect(screen.getByText(/nobody won last night/)).toBeInTheDocument();
  });
});

describe('pick racing the close', () => {
  it('keeps a "too late" note on the countdown view', async () => {
    const { api, user } = await setup();
    api.on('POST /api/pick', err(409, 'round_closed'));
    api.on('GET /api/state', { body: makeState({ phase: 'closed', defaultView: 'countdown' }) });
    await user.keyboard('5');
    await user.click(screen.getByRole('button', { name: 'LOCK 5!' }));
    expect(await screen.findByText(/Too late. Picking closed at 11:00 PM/)).toBeInTheDocument();
  });
});
