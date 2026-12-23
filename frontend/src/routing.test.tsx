import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { App } from './App';
import { routerBasename } from './lib';
import { makeMe, makeStats, mockApi } from './test/mockApi';

describe('routing under a GitHub Pages sub-path', () => {
  it('serves /LowQue/stats and keeps internal links under /LowQue/', async () => {
    mockApi({ 'GET /api/stats': { body: makeStats() }, 'GET /api/me': { body: makeMe() } });
    render(
      <MemoryRouter basename={routerBasename('/LowQue/')} initialEntries={['/LowQue/stats']}>
        <App />
      </MemoryRouter>,
    );
    expect(await screen.findByText('LoudPickle03')).toBeInTheDocument();
    const hrefs = screen.getAllByRole('link').map((a) => a.getAttribute('href'));
    expect(hrefs.length).toBeGreaterThan(0);
    for (const h of hrefs) expect(h).toMatch(/^\/LowQue(\/|$)/);
  });
});
