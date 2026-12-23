// Typed client for the Lowque API (SPEC section 7). Auth is a bearer session token kept in
// localStorage (see DEPLOY_CONTRACT.md); the backend may live on another origin (VITE_API_BASE).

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

// ---------------------------------------------------------------------------------------------
// Config: API origin (VITE_API_BASE, '' = same origin) and the bearer session token.
// ---------------------------------------------------------------------------------------------

/** Join VITE_API_BASE and an /api path, tolerating trailing slashes on the base. */
export function apiUrl(path: string, base: string = import.meta.env.VITE_API_BASE ?? ''): string {
  const b = base.trim().replace(/\/+$/, '');
  return `${b}/api${path}`;
}

export const TOKEN_KEY = 'lowque.token';
let memoryToken: string | null = null;

export function getToken(): string | null {
  try {
    return window.localStorage.getItem(TOKEN_KEY) ?? memoryToken;
  } catch {
    return memoryToken;
  }
}

export function setToken(token: string | null): void {
  memoryToken = token;
  try {
    if (token) window.localStorage.setItem(TOKEN_KEY, token);
    else window.localStorage.removeItem(TOKEN_KEY);
  } catch {
    // storage blocked (private mode, sandboxed iframe): the in-memory copy is used instead
  }
}

// ---------------------------------------------------------------------------------------------
// "Server is waking up" signal. The free backend sleeps when idle and can take about a minute to
// boot. Any request pending longer than WAKE_HINT_MS (or being retried) flips this on so the
// loading UI can explain the wait.
// ---------------------------------------------------------------------------------------------

export const WAKE_HINT_MS = 3000;
/** Total time we keep retrying a request that hits a sleeping/booting server. */
export const RETRY_BUDGET_MS = 90_000;
const RETRY_STATUSES = new Set([502, 503, 504]);

let slowCount = 0;
const wakeListeners = new Set<() => void>();
function emitWake() {
  for (const l of wakeListeners) l();
}
export function isServerWaking(): boolean {
  return slowCount > 0;
}
export function subscribeServerWaking(listener: () => void): () => void {
  wakeListeners.add(listener);
  return () => {
    wakeListeners.delete(listener);
  };
}

function backoffMs(attempt: number): number {
  return Math.min(1000 * 2 ** attempt, 8000);
}
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------------------------
// Session gate. A request without a valid token makes the backend create a new guest. Pages that
// fire several calls at once (glow-up: /shop + /me, stats: /stats + /me) would otherwise each create
// a different guest. So until one response has confirmed a session (handed us a token, or accepted
// the one we sent), requests go one at a time; after that they run in parallel.
// ---------------------------------------------------------------------------------------------

let sessionConfirmed = false;
let gate: Promise<void> | null = null;
/** Upper bound on how long queued calls wait for the leader (it may be retrying a cold start). */
const GATE_CAP_MS = RETRY_BUDGET_MS + 15_000;

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  while (gate && !sessionConfirmed) await gate;
  if (sessionConfirmed) return send<T>(method, path, body);
  const first = send<T>(method, path, body);
  let release!: () => void;
  const g: Promise<void> = new Promise<void>((r) => (release = r));
  gate = g;
  const timer = setTimeout(() => {
    // the leader hangs: let the others go rather than freeze the page
    sessionConfirmed = true;
    release();
  }, GATE_CAP_MS);
  first.then(
    () => undefined,
    () => undefined,
  ).finally(() => {
    clearTimeout(timer);
    if (gate === g) gate = null;
    release();
  });
  return first;
}

async function send<T>(method: string, path: string, body?: unknown): Promise<T> {
  const started = Date.now();
  let slow = false;
  const slowTimer = setTimeout(() => {
    slow = true;
    slowCount++;
    emitWake();
  }, WAKE_HINT_MS);
  try {
    for (let attempt = 0; ; attempt++) {
      const sentToken = getToken();
      let res: Response | null = null;
      try {
        res = await fetch(apiUrl(path), {
          method,
          headers: {
            ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
            ...(sentToken ? { Authorization: `Bearer ${sentToken}` } : {}),
          },
          body: body !== undefined ? JSON.stringify(body) : undefined,
        });
      } catch {
        res = null; // network error, or a CORS-less 502 page from the host while it boots
      }
      const retryable = res === null || RETRY_STATUSES.has(res.status);
      const wait = backoffMs(attempt);
      if (retryable && Date.now() - started + wait <= RETRY_BUDGET_MS) {
        await sleep(wait);
        continue;
      }
      if (res === null) throw new ApiError(0, 'network_error', 'Could not reach the server.');
      return await handle<T>(res, path, sentToken);
    }
  } finally {
    clearTimeout(slowTimer);
    if (slow) {
      slowCount--;
      emitWake();
    }
  }
}

async function handle<T>(res: Response, path: string, sentToken: string | null): Promise<T> {
  const headerToken = res.headers?.get?.('X-Session-Token') ?? null;
  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  const bodyToken =
    res.ok && path.startsWith('/auth/') && data && typeof (data as { token?: unknown }).token === 'string'
      ? (data as { token: string }).token
      : null;
  const newToken = bodyToken ?? headerToken;
  if (newToken) {
    setToken(newToken);
    sessionConfirmed = true;
  } else if (path === '/auth/logout' && res.ok) {
    setToken(null); // no replacement handed back: the next request starts a fresh guest
  } else if (sentToken && res.status !== 401) {
    sessionConfirmed = true; // the server accepted the token we already had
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
