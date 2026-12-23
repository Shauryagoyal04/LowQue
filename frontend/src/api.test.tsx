import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type ApiModule = typeof import('./api');

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}) {
  const text = JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: '',
    headers: new Headers(headers),
    text: async () => text,
  } as unknown as Response;
}

const authOf = (init?: RequestInit) => new Headers(init?.headers).get('Authorization');

describe('api client', () => {
  let mod: ApiModule;
  let api: ApiModule['api'];
  beforeEach(async () => {
    vi.resetModules();
    window.localStorage.clear();
    mod = await import('./api');
    api = mod.api;
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it('waits for the first (session-creating) call before sending parallel calls', async () => {
    let releaseFirst!: () => void;
    const order: string[] = [];
    const fetchMock = vi.fn(async (url: string) => {
      order.push(url);
      if (url === '/api/shop') {
        await new Promise<void>((r) => (releaseFirst = r));
        return jsonResponse({ items: [], coins: 0, coinsPending: true, avatar: {} }, 200, { 'X-Session-Token': 'tok-1' });
      }
      return jsonResponse({ id: 'p1', displayName: 'X' });
    });
    vi.stubGlobal('fetch', fetchMock);

    const shop = api.shop();
    const me = api.me();
    await new Promise((r) => setTimeout(r, 20));
    expect(order).toEqual(['/api/shop']); // /api/me held back until the token exists
    releaseFirst();
    await shop;
    await me;
    expect(order).toEqual(['/api/shop', '/api/me']);
    // the held-back call used the token the first response created
    expect(authOf(fetchMock.mock.calls[1][1 as never] as RequestInit)).toBe('Bearer tok-1');
  });

  it('unwraps { me } from auth endpoints and accepts the bare me object from /api/me', async () => {
    const me = { id: 'p1', displayName: 'X', isGuest: false, avatar: {}, coins: 0, coinsPending: false, streak: 0 };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => jsonResponse(url === '/api/me' ? me : { me })),
    );
    expect(await api.me()).toEqual(me);
    expect(await api.updateName('X')).toEqual(me);
  });

  it('turns backend error bodies into ApiError with status and code', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ error: 'sign_in_required', message: 'Sign in.' }, 401)));
    await expect(api.bannerMessage('hi')).rejects.toMatchObject({ status: 401, code: 'sign_in_required', message: 'Sign in.' });
  });

  it('sends the pick as a string, without cookies', async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => jsonResponse({ roundId: 'r', number: 14, streak: 1, streakBonus: 0 }, 201));
    vi.stubGlobal('fetch', fetchMock);
    await api.pick('14');
    const init = fetchMock.mock.calls[0][1]!;
    expect(init.credentials).toBeUndefined();
    expect(new Headers(init.headers).get('Content-Type')).toBe('application/json');
    expect(JSON.parse(String(init.body))).toEqual({ number: '14' });
  });

  describe('session token', () => {
    it('sends no Authorization header until a token exists, then stores X-Session-Token and sends it', async () => {
      const fetchMock = vi.fn(async (_url: string, init?: RequestInit) =>
        jsonResponse({ ok: true }, 200, authOf(init) ? {} : { 'X-Session-Token': 'guest-tok' }),
      );
      vi.stubGlobal('fetch', fetchMock);
      await api.state();
      expect(authOf(fetchMock.mock.calls[0][1])).toBeNull();
      expect(window.localStorage.getItem('lowque.token')).toBe('guest-tok');
      await api.stats();
      expect(authOf(fetchMock.mock.calls[1][1])).toBe('Bearer guest-tok');
    });

    it('replaces the stored token whenever a response carries a new one', async () => {
      window.localStorage.setItem('lowque.token', 'old');
      const fetchMock = vi.fn(async () => jsonResponse({ ok: true }, 200, { 'X-Session-Token': 'rotated' }));
      vi.stubGlobal('fetch', fetchMock);
      await api.me();
      expect(authOf(fetchMock.mock.calls[0][1 as never] as RequestInit)).toBe('Bearer old');
      expect(mod.getToken()).toBe('rotated');
    });

    it('keeps the token across a reload via localStorage', async () => {
      vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ ok: true }, 200, { 'X-Session-Token': 'persisted' })));
      await api.state();
      vi.resetModules();
      const fresh = await import('./api');
      const fetchMock = vi.fn(async () => jsonResponse({ ok: true }));
      vi.stubGlobal('fetch', fetchMock);
      await fresh.api.state();
      expect(authOf(fetchMock.mock.calls[0][1 as never] as RequestInit)).toBe('Bearer persisted');
    });

    it('stores the token from an auth response body', async () => {
      vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ me: { id: 'p2' }, token: 'signed-in' })));
      await api.devSignIn('a@b.c', 'A');
      expect(mod.getToken()).toBe('signed-in');
    });

    it('sign-out swaps in the new guest token', async () => {
      window.localStorage.setItem('lowque.token', 'signed-in');
      const fetchMock = vi.fn(async (url: string) =>
        url === '/api/auth/logout'
          ? jsonResponse({ me: { id: 'g2' }, token: 'new-guest' }, 200, { 'X-Session-Token': 'new-guest' })
          : jsonResponse({ ok: true }),
      );
      vi.stubGlobal('fetch', fetchMock);
      await api.logout();
      expect(authOf(fetchMock.mock.calls[0][1 as never] as RequestInit)).toBe('Bearer signed-in');
      expect(window.localStorage.getItem('lowque.token')).toBe('new-guest');
      await api.me();
      expect(authOf(fetchMock.mock.calls[1][1 as never] as RequestInit)).toBe('Bearer new-guest');
    });

    it('falls back to memory when localStorage throws', async () => {
      vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
        throw new Error('blocked');
      });
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new Error('blocked');
      });
      const fetchMock = vi.fn(async (_url: string, init?: RequestInit) =>
        jsonResponse({ ok: true }, 200, authOf(init) ? {} : { 'X-Session-Token': 'mem-tok' }),
      );
      vi.stubGlobal('fetch', fetchMock);
      await api.state();
      await api.state();
      expect(authOf(fetchMock.mock.calls[1][1])).toBe('Bearer mem-tok');
    });
  });

  describe('API base', () => {
    it('prefixes VITE_API_BASE and tolerates a trailing slash', async () => {
      vi.stubEnv('VITE_API_BASE', 'https://lowque-api.onrender.com/');
      const fetchMock = vi.fn(async () => jsonResponse({ ok: true }));
      vi.stubGlobal('fetch', fetchMock);
      await api.results('2026-12-13');
      expect(fetchMock.mock.calls[0][0 as never]).toBe('https://lowque-api.onrender.com/api/results/2026-12-13');
    });

    it('apiUrl defaults to same origin', () => {
      expect(mod.apiUrl('/state', '')).toBe('/api/state');
      expect(mod.apiUrl('/state', 'https://x.example//')).toBe('https://x.example/api/state');
    });
  });

  describe('cold start', () => {
    it('retries 503 / network errors with backoff, then succeeds', async () => {
      vi.useFakeTimers();
      let n = 0;
      const fetchMock = vi.fn(async () => {
        n++;
        if (n === 1) throw new TypeError('Failed to fetch');
        if (n === 2) return jsonResponse({ error: 'x' }, 503);
        if (n === 3) return jsonResponse({}, 502);
        return jsonResponse({ ok: true }, 200, { 'X-Session-Token': 't' });
      });
      vi.stubGlobal('fetch', fetchMock);
      const p = api.health();
      await vi.advanceTimersByTimeAsync(1000 + 2000 + 4000);
      await expect(p).resolves.toEqual({ ok: true });
      expect(fetchMock).toHaveBeenCalledTimes(4);
    });

    it('gives up after about 90 seconds with a network error', async () => {
      vi.useFakeTimers();
      const fetchMock = vi.fn(async () => jsonResponse({}, 503));
      vi.stubGlobal('fetch', fetchMock);
      const p = api.state();
      const settled = expect(p).rejects.toMatchObject({ status: 503 });
      await vi.advanceTimersByTimeAsync(95_000);
      await settled;
      expect(fetchMock.mock.calls.length).toBeGreaterThan(5);
    });

    it('does not retry ordinary errors', async () => {
      const fetchMock = vi.fn(async () => jsonResponse({ error: 'rate_limited' }, 429));
      vi.stubGlobal('fetch', fetchMock);
      await expect(api.state()).rejects.toMatchObject({ code: 'rate_limited' });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('flags the server as waking after 3 s and shows the wake-up message', async () => {
      vi.useFakeTimers();
      let release!: () => void;
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => {
          await new Promise<void>((r) => (release = r));
          return jsonResponse({ ok: true }, 200, { 'X-Session-Token': 't' });
        }),
      );
      const { Loading } = await import('./components/Bits');
      render(<Loading label="counting the lonely ones" />);
      const p = api.state();
      expect(screen.getByText('counting the lonely ones...')).toBeInTheDocument();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2900);
      });
      expect(mod.isServerWaking()).toBe(false);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(200);
      });
      expect(mod.isServerWaking()).toBe(true);
      expect(screen.getByText('waking up the server...')).toBeInTheDocument();
      expect(screen.getByText(/free hosting, big dreams/)).toBeInTheDocument();
      await act(async () => {
        release();
        await p;
      });
      expect(mod.isServerWaking()).toBe(false);
      expect(screen.getByText('counting the lonely ones...')).toBeInTheDocument();
    });
  });
});
