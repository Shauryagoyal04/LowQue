import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeMe, makeStats, mockApi } from '../test/mockApi';
import { renderApp } from '../test/render';
import { youSentence } from './StatsPage';

describe('Nerd stats', () => {
  it('renders records, heatmap, timeline, hall of fame and you card', async () => {
    mockApi({ 'GET /api/stats': { body: makeStats() }, 'GET /api/me': { body: makeMe() } });
    renderApp('/stats');
    expect(await screen.findByText('most crowded')).toBeInTheDocument();
    expect(screen.getByText('312 people picked it last round. groupthink.')).toBeInTheDocument();
    expect(screen.getByText('won 3 times. suspicious.')).toBeInTheDocument();
    expect(screen.getByText('picked 900 times. never won. cursed.')).toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: 'all-time picks, 1 to 100' })).getAllByRole('listitem')).toHaveLength(100);
    expect(screen.getByRole('region', { name: 'hall of fame' })).toHaveTextContent('LoudPickle03');
    const you = screen.getByRole('region', { name: 'you' });
    expect(you).toHaveTextContent('CosmicMango42');
    expect(you).toHaveTextContent('You played 23 rounds');
  });

  it('handles empty stats', async () => {
    mockApi({
      'GET /api/stats': {
        body: makeStats({ mostCrowded: null, recordLow: null, luckiest: null, cursed: null, recentWinners: [], hallOfFame: [] }),
      },
      'GET /api/me': { body: makeMe() },
    });
    renderApp('/stats');
    expect(await screen.findByText('no reveals yet.')).toBeInTheDocument();
    expect(screen.getAllByText('not enough data yet.')).toHaveLength(4);
  });

  it('you sentence', () => {
    expect(youSentence({ played: 0, wins: 0, bestFinish: null, bestStreak: 0, coinsEarned: 0, uniqueCount: 0, favouriteRange: null })).toMatch(
      /haven't played/,
    );
    expect(youSentence({ played: 1, wins: 1, bestFinish: 1, bestStreak: 1, coinsEarned: 1000, uniqueCount: 1, favouriteRange: null })).toBe(
      'You played 1 round, won 1 time. Best streak 1 day. 1,000 coins earned. Solo 1 time.',
    );
  });
});
