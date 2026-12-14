// Pure IST round logic. IST = UTC+05:30, no DST.
//
// Round D (id "YYYY-MM-DD", the IST date of its reveal day):
//   picking opens  (D-1) 23:11:00 IST
//   picking closes  D    23:00:00 IST
//   reveal          D    23:11:00 IST

export const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
export const CLOSE_MS_OF_DAY = 23 * 60 * 60 * 1000; // 23:00:00.000
export const REVEAL_MS_OF_DAY = (23 * 60 + 11) * 60 * 1000; // 23:11:00.000

export type Phase = 'open' | 'closed';
export type DefaultView = 'pick' | 'results' | 'countdown';

const ROUND_ID_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isValidRoundId(id: string): boolean {
  const m = ROUND_ID_RE.exec(id);
  if (!m) return false;
  const d = new Date(`${id}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === id;
}

/** IST calendar date ("YYYY-MM-DD") and milliseconds since IST midnight for an instant. */
export function istParts(t: Date): { date: string; msOfDay: number } {
  const shifted = t.getTime() + IST_OFFSET_MS;
  const dayStart = Math.floor(shifted / DAY_MS) * DAY_MS;
  return {
    date: new Date(dayStart).toISOString().slice(0, 10),
    msOfDay: shifted - dayStart,
  };
}

export function addDays(roundId: string, n: number): string {
  const d = new Date(`${roundId}T00:00:00Z`);
  return new Date(d.getTime() + n * DAY_MS).toISOString().slice(0, 10);
}

export function previousRoundId(roundId: string): string {
  return addDays(roundId, -1);
}

/** UTC instant of IST midnight starting the given IST date. */
function istMidnight(roundId: string): number {
  return new Date(`${roundId}T00:00:00Z`).getTime() - IST_OFFSET_MS;
}

export function closesAt(roundId: string): Date {
  return new Date(istMidnight(roundId) + CLOSE_MS_OF_DAY);
}

export function revealAt(roundId: string): Date {
  return new Date(istMidnight(roundId) + REVEAL_MS_OF_DAY);
}

export function opensAt(roundId: string): Date {
  return revealAt(previousRoundId(roundId));
}

export function phaseAt(t: Date): Phase {
  const { msOfDay } = istParts(t);
  return msOfDay >= CLOSE_MS_OF_DAY && msOfDay < REVEAL_MS_OF_DAY ? 'closed' : 'open';
}

/**
 * The "current" round at instant t: the round you can pick in when phase is open,
 * or the round that is closed and awaiting reveal when phase is closed.
 */
export function roundIdAt(t: Date): string {
  const { date, msOfDay } = istParts(t);
  return msOfDay >= REVEAL_MS_OF_DAY ? addDays(date, 1) : date;
}

/** The most recent round whose reveal time is <= t. */
export function lastRevealedRoundIdAt(t: Date): string {
  const { date, msOfDay } = istParts(t);
  return msOfDay >= REVEAL_MS_OF_DAY ? date : addDays(date, -1);
}

export function defaultViewAt(t: Date): DefaultView {
  const { msOfDay } = istParts(t);
  if (msOfDay >= REVEAL_MS_OF_DAY) return 'results';
  if (msOfDay >= CLOSE_MS_OF_DAY) return 'countdown';
  return 'pick';
}

export function isRevealed(roundId: string, t: Date): boolean {
  return t.getTime() >= revealAt(roundId).getTime();
}

/** Build a UTC Date from an IST wall-clock time, e.g. ist('2026-12-14', '23:00:00.000'). */
export function ist(date: string, time = '00:00:00.000'): Date {
  return new Date(`${date}T${time.length === 5 ? time + ':00' : time}+05:30`);
}
