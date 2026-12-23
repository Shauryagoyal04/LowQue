// Pure helpers: number entry rules, time formatting, results copy, dot scaling.
import type { Results } from './api';

export const MAX_DIGITS = 9;

/** Append a typed digit: max 9 digits, no leading zero. */
export function appendDigit(current: string, digit: string): string {
  if (!/^[0-9]$/.test(digit)) return current;
  if (current.length >= MAX_DIGITS) return current;
  if (current === '' && digit === '0') return current;
  return current + digit;
}

export function backspace(current: string): string {
  return current.slice(0, -1);
}

const pad = (n: number) => String(n).padStart(2, '0');

/** Milliseconds → "HH:MM:SS" (never negative; hours can exceed 24). */
export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `${pad(h)}:${pad(m)}:${pad(s)}`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2026-12-13" → "13 Dec". */
export function formatRoundDate(roundId: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(roundId);
  if (!m) return roundId;
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]}`;
}

export function formatInt(n: number): string {
  return n.toLocaleString('en-IN');
}

/** Thousands separators the western way for coin pills ("+1,000"). */
export function formatCoins(n: number): string {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

const WORDS = [
  'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty',
];

export function numberWord(n: number): string {
  return n >= 0 && n < WORDS.length ? WORDS[n] : formatCoins(n);
}

/** The "my line" on the results screen. */
export function myResultLine(mine: Results['mine']): string {
  if (!mine) return 'You sat this one out.';
  if (mine.tier === 1) return 'You won!';
  if (mine.tier === 2) return `Solo! +${formatCoins(mine.coins || 100)}`;
  if (mine.tier === 3) return `Solo! +${formatCoins(mine.coins || 10)}`;
  const others = Math.max(0, mine.count - 1);
  if (others === 0) return `You said ${formatCoins(mine.number)}. All alone.`;
  return `You said ${formatCoins(mine.number)}. So did ${numberWord(others)} other${others === 1 ? '' : 's'}.`;
}

/** React Router basename for Vite's BASE_URL ('/LowQue/' -> '/LowQue', '/' -> '/'). */
export function routerBasename(baseUrl: string = import.meta.env.BASE_URL): string {
  const trimmed = baseUrl.replace(/\/+$/, '');
  return trimmed === '' || trimmed === '.' ? '/' : trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
}

/** Public URL of the app's home page, e.g. https://shauryagoyal04.github.io/LowQue/. */
export function siteUrl(baseUrl: string = import.meta.env.BASE_URL): string {
  const base = routerBasename(baseUrl);
  return `${window.location.origin}${base === '/' ? '/' : `${base}/`}`;
}

/** Share text for the "brag" link. */
export function shareText(results: Results, link: string = siteUrl()): string {
  const date = formatRoundDate(results.roundId);
  const mine = results.mine;
  if (!mine) {
    return results.winner
      ? `Lowque ${date}: the loneliest number was ${results.winner.number}. ${link}`
      : `Lowque ${date}: nobody was lonely. ${link}`;
  }
  const verdict = mine.tier === 1 ? 'Loneliest. I won.' : mine.tier ? 'Solo.' : 'Crowded.';
  return `Lowque ${date}: I picked ${mine.number}. ${verdict} ${link}`;
}

export const MAX_DOTS = 12;

/**
 * Dots to draw for a number picked `count` times when the busiest number in the
 * chart was picked `maxCount` times. Small crowds are literal (one dot, one person);
 * once anything exceeds 12 the stacks are log scaled so the tallest is 12 dots.
 */
export function dotCount(count: number, maxCount: number): number {
  if (count <= 0) return 0;
  if (maxCount <= MAX_DOTS) return Math.min(count, MAX_DOTS);
  if (count <= 1) return 1;
  const scaled = 1 + ((MAX_DOTS - 1) * Math.log(count)) / Math.log(maxCount);
  return Math.max(1, Math.min(MAX_DOTS, Math.round(scaled)));
}

export type DotKind = 'winner' | 'mine' | 'unique' | 'crowd';

export function dotKind(n: number, count: number, winnerNumber: number | null, myNumber: number | null): DotKind {
  if (winnerNumber !== null && n === winnerNumber) return 'winner';
  if (myNumber !== null && n === myNumber) return 'mine';
  if (count === 1) return 'unique';
  return 'crowd';
}

/**
 * Target for the "reveal" countdown during the closed window. The reveal is at most
 * 11 minutes after close, so if the open round's revealAt is a day out (backend already
 * rolled to tomorrow's round) step it back by 24h.
 */
export function closedRevealTarget(revealAtMs: number, nowMs: number): number {
  const DAY = 24 * 3600 * 1000;
  let t = revealAtMs;
  while (t - nowMs > 11 * 60 * 1000 + 5000) t -= DAY;
  return t;
}
