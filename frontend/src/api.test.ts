import { beforeEach, describe, expect, it, vi } from 'vitest';

type Api = typeof import('./api');

function jsonResponse(body: unknown, status = 200) {
  const text = JSON.stringify(body);
  return { ok: status >= 200 && status < 300, status, statusText: '', text: async () => text } as unknown as Response;
}

describe('api client', () => {
  let api: Api['api'];
  beforeEach(async () => {
    vi.resetModules();
    ({ api } = await import('./api'));
  });

  it('waits for the first (session-creating) call before sending parallel calls', async () => {
    let releaseFirst!: () => void;
    const order: string[] = [];
    const fetchMock = vi.fn(async (url: string) => {
      order.push(url);
      if (url === '/api/shop') {
        await new Promise<void>((r) => (releaseFirst = r));
        return jsonResponse({ items: [], coins: 0, coinsPending: true, avatar: {} });
      }
      return jsonResponse({ id: 'p1', displayName: 'X' });
    });
    vi.stubGlobal('fetch', fetchMock);

    const shop = api.shop();
    const me = api.me();
    await new Promise((r) => setTimeout(r, 20));
    expect(order).toEqual(['/api/shop']); // /api/me held back until the cookie exists
    releaseFirst();
    await shop;
    await me;
    expect(order).toEqual(['/api/shop', '/api/me']);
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

  it('sends the pick as a string', async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => jsonResponse({ roundId: 'r', number: 14, streak: 1, streakBonus: 0 }, 201));
    vi.stubGlobal('fetch', fetchMock);
    await api.pick('14');
    const init = fetchMock.mock.calls[0][1]!;
    expect(init.credentials).toBe('include');
    expect(JSON.parse(String(init.body))).toEqual({ number: '14' });
  });
});
