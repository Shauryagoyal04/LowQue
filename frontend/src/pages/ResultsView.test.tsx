import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import type { Results } from '../api';
import { err, makeHistogram, makeMe, makeResults, makeState, mockApi } from '../test/mockApi';
import { renderApp } from '../test/render';
import { ResultsView } from './ResultsView';

function show(results: Results) {
  const onPick = vi.fn();
  const user = userEvent.setup();
  render(
    <MemoryRouter>
      <ResultsView results={results} me={makeMe()} onPickTomorrow={onPick} />
    </MemoryRouter>,
  );
  return { onPick, user };
}

const col = (n: number) => screen.getByRole('list', { name: 'picks for numbers 1 to 20' }).querySelector(`[data-n="${n}"]`) as HTMLElement;

describe('Results view', () => {
  it('shows the winner block', () => {
    show(makeResults());
    const w = screen.getByRole('region', { name: 'winner' });
    expect(within(w).getByText('7')).toBeInTheDocument();
    expect(within(w).getByText('SleepyOtter11')).toBeInTheDocument();
    expect(within(w).getByText('+1,000 coins')).toBeInTheDocument();
    expect(within(w).getByText('"first try"')).toBeInTheDocument();
  });

  it('my line: crowded', () => {
    show(makeResults());
    expect(screen.getByText('You said 14. So did six others.')).toBeInTheDocument();
  });
  it('my line: won', () => {
    show(makeResults({ mine: { number: 7, count: 1, tier: 1, coins: 1000, streak: 3 } }));
    expect(screen.getByText('You won!')).toBeInTheDocument();
  });
  it('my line: tier 2', () => {
    show(makeResults({ mine: { number: 9, count: 1, tier: 2, coins: 100, streak: 3 } }));
    expect(screen.getByText('Solo! +100')).toBeInTheDocument();
  });
  it('my line: tier 3', () => {
    show(makeResults({ mine: { number: 33, count: 1, tier: 3, coins: 10, streak: 3 } }));
    expect(screen.getByText('Solo! +10')).toBeInTheDocument();
  });
  it('my line: sat out', () => {
    show(makeResults({ mine: null }));
    expect(screen.getByText('You sat this one out.')).toBeInTheDocument();
  });

  it('no-winner variant', () => {
    show(makeResults({ winner: null, paid: [], histogram: makeHistogram({ 1: 4, 2: 2 }) }));
    expect(screen.getByText('Nobody was lonely last night.')).toBeInTheDocument();
    expect(screen.queryByText('+1,000 coins')).toBeNull();
    expect(screen.queryByText(/also solo/)).toBeNull();
  });

  it('renders tier-2 chips', () => {
    show(makeResults());
    const chips = screen.getByRole('region', { name: /also solo/ });
    expect(within(chips).getAllByRole('listitem')).toHaveLength(2);
    expect(within(chips).getByText('LoudPickle03')).toBeInTheDocument();
  });

  it('dot chart: 20 columns, capped at 12, coloured by kind', () => {
    show(makeResults());
    const chart = screen.getByRole('list', { name: 'picks for numbers 1 to 20' });
    expect(within(chart).getAllByRole('listitem')).toHaveLength(20);
    expect(col(1).querySelectorAll('.dot')).toHaveLength(12); // 312 people
    expect(col(1).querySelectorAll('.dot--crowd')).toHaveLength(12);
    expect(col(7).querySelectorAll('.dot--winner')).toHaveLength(1);
    expect(col(9).querySelectorAll('.dot--unique')).toHaveLength(1);
    expect(col(14).querySelectorAll('.dot--mine').length).toBeGreaterThan(1);
    expect(col(14).querySelectorAll('.dot--mine').length).toBeLessThan(12);
    expect(col(8).querySelectorAll('.dot')).toHaveLength(0);
    for (let n = 1; n <= 20; n++) expect(col(n).querySelectorAll('.dot').length).toBeLessThanOrEqual(12);
    expect(col(14)).toHaveAttribute('aria-label', '14: 7 people, you');
    expect(screen.getByText('one dot, one person. a tower means a crowd.')).toBeInTheDocument();
  });

  it('dot chart is literal for small crowds', () => {
    show(makeResults({ histogram: makeHistogram({ 1: 5, 2: 3, 7: 1 }), mine: null }));
    expect(col(1).querySelectorAll('.dot')).toHaveLength(5);
    expect(col(2).querySelectorAll('.dot')).toHaveLength(3);
  });

  it('brag copies share text', async () => {
    const { user } = show(makeResults());
    await user.click(screen.getByRole('button', { name: 'brag' }));
    expect(await navigator.clipboard.readText()).toBe(`Lowque 13 Dec: I picked 14. Crowded. ${window.location.origin}/`);
    expect(screen.getByText('copied. go flex.')).toBeInTheDocument();
  });

  it('links to nerd stats and calls pick tomorrow', async () => {
    const { user, onPick } = show(makeResults());
    expect(screen.getByRole('link', { name: 'nerd stats' })).toHaveAttribute('href', '/stats');
    await user.click(screen.getByRole('button', { name: 'PICK FOR TOMORROW' }));
    expect(onPick).toHaveBeenCalledOnce();
  });
});

describe('/results routes', () => {
  it('/results/:roundId fetches that round', async () => {
    const api = mockApi({
      'GET /api/state': { body: makeState() },
      'GET /api/results/2026-12-01': { body: makeResults({ roundId: '2026-12-01' }) },
    });
    renderApp('/results/2026-12-01');
    expect(await screen.findByText(/1 Dec/)).toBeInTheDocument();
    expect(api.count('GET', '/api/results/2026-12-01')).toBe(1);
  });

  it('not revealed shows a friendly message', async () => {
    mockApi({ 'GET /api/state': { body: makeState() }, 'GET /api/results/2026-12-20': err(404, 'not_revealed') });
    renderApp('/results/2026-12-20');
    expect(await screen.findByText('Not revealed yet.')).toBeInTheDocument();
  });

  it('/results PICK FOR TOMORROW goes home to the pick view', async () => {
    mockApi({
      'GET /api/state': { body: makeState({ defaultView: 'results' }) },
      'GET /api/results/latest': { body: makeResults() },
    });
    const { user } = renderApp('/results');
    await user.click(await screen.findByRole('button', { name: 'PICK FOR TOMORROW' }));
    expect(await screen.findByRole('group', { name: 'number keypad' })).toBeInTheDocument();
  });
});

describe('no-winner copy for old rounds', () => {
  it('says "that night" when not the latest round', () => {
    render(
      <MemoryRouter>
        <ResultsView results={makeResults({ winner: null, paid: [] })} me={makeMe()} onPickTomorrow={() => {}} isLatest={false} />
      </MemoryRouter>,
    );
    expect(screen.getByText('Nobody was lonely that night.')).toBeInTheDocument();
  });
});
