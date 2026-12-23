// Tiny fetch mock for the Lowque API, plus fixtures matching SPEC section 7.
import { vi } from 'vitest';
import type { AvatarParts, GameState, Me, Results, Shop, Stats } from '../api';

export interface Reply {
  status?: number;
  body?: unknown;
  headers?: Record<string, string>;
}
export type Handler = Reply | ((ctx: { body: any; path: string; method: string }) => Reply | Promise<Reply>);

export interface Call {
  method: string;
  path: string;
  body: any;
  credentials?: RequestCredentials;
  /** Value of the Authorization header sent, if any. */
  authorization?: string;
  url: string;
}

/** Install a mocked global fetch. Routes are keyed "METHOD /api/path". */
export function mockApi(initial: Record<string, Handler> = {}) {
  const routes: Record<string, Handler> = { ...initial };
  const calls: Call[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const path = new URL(url, 'http://localhost').pathname;
    const method = (init?.method ?? 'GET').toUpperCase();
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const authorization = new Headers(init?.headers).get('Authorization') ?? undefined;
    calls.push({ method, path, body, credentials: init?.credentials, authorization, url });
    const h = routes[`${method} ${path}`];
    let reply: Reply;
    if (!h) reply = { status: 404, body: { error: 'not_found', message: `no mock for ${method} ${path}` } };
    else reply = typeof h === 'function' ? await h({ body, path, method }) : h;
    const status = reply.status ?? 200;
    const text = reply.body === undefined ? '' : JSON.stringify(reply.body);
    return {
      ok: status >= 200 && status < 300,
      status,
      statusText: '',
      headers: new Headers(reply.headers ?? {}),
      text: async () => text,
      json: async () => JSON.parse(text),
    } as unknown as Response;
  });
  vi.stubGlobal('fetch', fetchMock);
  return {
    calls,
    fetchMock,
    on(key: string, h: Handler) {
      routes[key] = h;
    },
    count(method: string, path: string) {
      return calls.filter((c) => c.method === method && c.path === path).length;
    },
  };
}

export const err = (status: number, error: string, message = error): Reply => ({ status, body: { error, message } });

export const AV: AvatarParts = { bg: 'lime', face: 'yellow', hat: 'none', eyes: 'dot' };

export function makeMe(over: Partial<Me> = {}): Me {
  return {
    id: 'p1',
    displayName: 'CosmicMango42',
    isGuest: true,
    avatar: AV,
    coins: 30,
    coinsPending: true,
    streak: 4,
    ...over,
  };
}

const HOUR = 3600 * 1000;

export function makeState(over: Partial<GameState> = {}): GameState {
  const now = Date.now();
  return {
    now: new Date(now).toISOString(),
    phase: 'open',
    defaultView: 'pick',
    openRound: {
      id: '2026-12-14',
      closesAt: new Date(now + 5 * HOUR).toISOString(),
      revealAt: new Date(now + 5 * HOUR + 11 * 60 * 1000).toISOString(),
      players: 2418,
    },
    lastRoundId: '2026-12-13',
    myPick: null,
    me: makeMe(),
    banner: {
      roundId: '2026-12-13',
      winningNumber: 7,
      player: { displayName: 'SleepyOtter11', avatar: { ...AV, hat: 'crown' } },
      message: 'first try',
      hidden: false,
    },
    ...over,
  };
}

export function makeHistogram(counts: Record<number, number> = {}) {
  return Array.from({ length: 50 }, (_, i) => ({ n: i + 1, count: counts[i + 1] ?? 0 }));
}

export function makeResults(over: Partial<Results> = {}): Results {
  return {
    roundId: '2026-12-13',
    players: 2391,
    winner: { number: 7, displayName: 'SleepyOtter11', avatar: { ...AV, hat: 'crown' }, message: 'first try' },
    histogram: makeHistogram({ 1: 312, 2: 150, 3: 90, 4: 40, 5: 12, 6: 3, 7: 1, 9: 1, 11: 1, 14: 7, 20: 2 }),
    over50: 214,
    paid: [
      { number: 9, displayName: 'LoudPickle03', avatar: AV, tier: 2, coins: 100 },
      { number: 11, displayName: 'TinyComet88', avatar: AV, tier: 2, coins: 100 },
    ],
    uniqueCount: 31,
    mine: { number: 14, count: 7, tier: null, coins: 0, streak: 5 },
    ...over,
  };
}

export function makeShop(over: Partial<Shop> = {}): Shop {
  const items: Shop['items'] = [
    { id: 'bg:lime', slot: 'bg', value: 'lime', price: 0, owned: true },
    { id: 'bg:yellow', slot: 'bg', value: 'yellow', price: 0, owned: true },
    { id: 'bg:pale', slot: 'bg', value: 'pale', price: 0, owned: true },
    { id: 'bg:pink', slot: 'bg', value: 'pink', price: 60, owned: false },
    { id: 'face:yellow', slot: 'face', value: 'yellow', price: 0, owned: true },
    { id: 'face:white', slot: 'face', value: 'white', price: 0, owned: true },
    { id: 'face:lime', slot: 'face', value: 'lime', price: 0, owned: true },
    { id: 'face:pink', slot: 'face', value: 'pink', price: 60, owned: false },
    { id: 'hat:none', slot: 'hat', value: 'none', price: 0, owned: true },
    { id: 'hat:sprout', slot: 'hat', value: 'sprout', price: 0, owned: true },
    { id: 'hat:cap', slot: 'hat', value: 'cap', price: 50, owned: true },
    { id: 'hat:bow', slot: 'hat', value: 'bow', price: 80, owned: false },
    { id: 'hat:crown', slot: 'hat', value: 'crown', price: 300, owned: false },
    { id: 'eyes:dot', slot: 'eyes', value: 'dot', price: 0, owned: true },
    { id: 'eyes:happy', slot: 'eyes', value: 'happy', price: 0, owned: true },
    { id: 'eyes:shades', slot: 'eyes', value: 'shades', price: 120, owned: false },
  ];
  return { items, coins: 420, coinsPending: false, avatar: AV, ...over };
}

export function makeStats(over: Partial<Stats> = {}): Stats {
  return {
    mostCrowded: { number: 1, count: 312, roundId: '2026-12-13' },
    recordLow: { number: 4, roundId: '2026-12-02' },
    luckiest: { number: 7, wins: 3 },
    cursed: { number: 13, picks: 900 },
    heatmap: Array.from({ length: 100 }, (_, i) => ({ n: i + 1, count: Math.max(0, 500 - i * 5) })),
    recentWinners: [
      { roundId: '2026-12-12', number: 9 },
      { roundId: '2026-12-13', number: null },
    ],
    hallOfFame: [{ roundId: '2026-12-12', number: 9, displayName: 'LoudPickle03', avatar: AV }],
    me: { played: 23, wins: 0, bestFinish: 2, bestStreak: 9, coinsEarned: 240, uniqueCount: 4, favouriteRange: '10-20' },
    ...over,
  };
}
