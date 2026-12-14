// Typed client for the Lowque API (SPEC section 7). All calls send cookies.

export type ColourName = 'lime' | 'yellow' | 'pale' | 'pink' | 'white';
export type BgValue = 'lime' | 'yellow' | 'pale' | 'pink';
export type FaceValue = 'yellow' | 'white' | 'lime' | 'pink';
export type HatValue = 'none' | 'sprout' | 'cap' | 'bow' | 'crown';
export type EyesValue = 'dot' | 'happy' | 'shades';
export type Slot = 'bg' | 'face' | 'hat' | 'eyes';

export interface AvatarParts {
  bg: BgValue;
  face: FaceValue;
  hat: HatValue;
  eyes: EyesValue;
}

export const DEFAULT_AVATAR: AvatarParts = { bg: 'lime', face: 'yellow', hat: 'none', eyes: 'dot' };

export interface Me {
  id: string;
  displayName: string;
  isGuest: boolean;
  avatar: AvatarParts;
  coins: number;
  coinsPending: boolean;
  streak: number;
}

export interface OpenRound {
  id: string;
  closesAt: string;
  revealAt: string;
  players: number;
}

export interface WinnerBanner {
  roundId: string;
  winningNumber: number;
  player: { displayName: string; avatar: AvatarParts };
  message: string | null;
  hidden: boolean;
}
export interface NoWinnerBanner {
  roundId: string;
  noWinner: true;
}
export type Banner = WinnerBanner | NoWinnerBanner;

export type Phase = 'open' | 'closed';
export type DefaultView = 'pick' | 'results' | 'countdown';

export interface GameState {
  now: string;
  phase: Phase;
  defaultView: DefaultView;
  openRound: OpenRound;
  lastRoundId: string | null;
  myPick: number | null;
  me: Me;
  banner: Banner | null;
}

export interface PickResponse {
  roundId: string;
  number: number;
  streak: number;
  streakBonus: number;
}

export interface Results {
  roundId: string;
  players: number;
  winner: { number: number; displayName: string; avatar: AvatarParts; message: string | null } | null;
  histogram: { n: number; count: number }[];
  over50: number;
  paid: { number: number; displayName: string; avatar: AvatarParts; tier: 2; coins: number }[];
  uniqueCount: number;
  mine: { number: number; count: number; tier: 1 | 2 | 3 | null; coins: number; streak: number } | null;
}

export interface Stats {
  mostCrowded: { number: number; count: number; roundId: string } | null;
  recordLow: { number: number; roundId: string } | null;
  luckiest: { number: number; wins: number } | null;
  cursed: { number: number; picks: number } | null;
  heatmap: { n: number; count: number }[];
  recentWinners: { roundId: string; number: number | null }[];
  hallOfFame: { roundId: string; number: number; displayName: string; avatar: AvatarParts }[];
  me: {
    played: number;
    wins: number;
    bestFinish: number | null;
    bestStreak: number;
    coinsEarned: number;
    uniqueCount: number;
    favouriteRange: string | null;
  };
}

export interface ShopItem {
  id: string;
  slot: Slot;
  value: string;
  price: number;
  owned: boolean;
}

export interface Shop {
  items: ShopItem[];
  coins: number;
  coinsPending: boolean;
  avatar: AvatarParts;
}

export interface HistoryEntry {
  roundId: string;
  number: number;
  count: number;
  tier: 1 | 2 | 3 | null;
  coins: number;
}

export type ErrorCode =
  | 'invalid_number'
  | 'already_picked'
  | 'round_closed'
  | 'not_revealed'
  | 'invalid_name'
  | 'name_blocked'
  | 'name_taken'
  | 'sign_in_required'
  | 'unknown_item'
  | 'already_owned'
  | 'not_enough_coins'
  | 'not_owned'
  | 'invalid_avatar'
  | 'not_banner_holder'
  | 'message_invalid'
  | 'message_blocked'
  | 'google_not_configured'
  | 'rate_limited'
  | 'network_error'
  | (string & {});

export class ApiError extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  constructor(status: number, code: ErrorCode, message: string) {
    super(message || code);
    this.status = status;
    this.code = code;
  }
}

/**
 * The very first API call of a page load may create the guest session (Set-Cookie). Pages that
 * fire several calls at once (glow-up: /shop + /me, stats: /stats + /me) would otherwise each
 * create a different guest, and the page would show one guest's data while the cookie points at
 * another. So every call waits for the first one to finish (capped, in case it hangs).
 */
let sessionReady: Promise<void> | null = null;
const SESSION_WAIT_MS = 4000;

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  if (sessionReady) {
    await sessionReady;
    return send<T>(method, path, body);
  }
  const first = send<T>(method, path, body);
  const settled = first.then(
    () => undefined,
    () => undefined,
  );
  sessionReady = Promise.race([settled, new Promise<void>((r) => setTimeout(r, SESSION_WAIT_MS))]);
  return first;
}

async function send<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      credentials: 'include',
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'network_error', 'Could not reach the server.');
  }
  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  if (!res.ok) {
    const err = (data ?? {}) as { error?: string; message?: string };
    throw new ApiError(res.status, err.error ?? `http_${res.status}`, err.message ?? res.statusText ?? '');
  }
  return data as T;
}

/** Some endpoints may wrap the player as `{ me: {...} }`; accept both. */
function unwrapMe(data: unknown): Me {
  const d = data as { me?: Me } & Me;
  return d && d.me ? d.me : d;
}

export const api = {
  health: () => request<{ ok: true }>('GET', '/health'),
  state: () => request<GameState>('GET', '/state'),
  pick: (number: string) => request<PickResponse>('POST', '/pick', { number }),
  latestResults: () => request<Results>('GET', '/results/latest'),
  results: (roundId: string) => request<Results>('GET', `/results/${encodeURIComponent(roundId)}`),
  stats: () => request<Stats>('GET', '/stats'),
  me: async () => unwrapMe(await request<unknown>('GET', '/me')),
  updateName: async (displayName: string) => unwrapMe(await request<unknown>('PATCH', '/me', { displayName })),
  setAvatar: (avatar: AvatarParts) => request<unknown>('PUT', '/me/avatar', avatar),
  history: () => request<HistoryEntry[]>('GET', '/me/history'),
  shop: () => request<Shop>('GET', '/shop'),
  buy: (itemId: string) => request<unknown>('POST', '/shop/buy', { itemId }),
  bannerMessage: (message: string) => request<unknown>('POST', '/banner/message', { message }),
  googleSignIn: (credential: string) => request<unknown>('POST', '/auth/google', { credential }),
  devSignIn: (email: string, name: string) => request<unknown>('POST', '/auth/dev', { email, name }),
  logout: () => request<unknown>('POST', '/auth/logout'),
};

export function isWinnerBanner(b: Banner | null | undefined): b is WinnerBanner {
  return !!b && !('noWinner' in b && b.noWinner);
}
