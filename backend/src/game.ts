import crypto from 'node:crypto';
import type { DB } from './db.js';
import { err } from './errors.js';
import { generateUniqueName } from './names.js';
import { type Avatar, DEFAULT_AVATAR, CATALOG } from './shop.js';
import {
  closesAt,
  defaultViewAt,
  isRevealed,
  isValidRoundId,
  lastRevealedRoundIdAt,
  phaseAt,
  previousRoundId,
  revealAt,
  roundIdAt,
} from './time.js';

export const STREAK_MILESTONES = [3, 7, 15, 30, 50, 100, 200, 300, 365];
export const STREAK_MAX = 365;

export interface PlayerRow {
  id: string;
  display_name: string;
  display_name_lc: string;
  google_sub: string | null;
  email: string | null;
  avatar_bg: string;
  avatar_face: string;
  avatar_hat: string;
  avatar_eyes: string;
  streak: number;
  last_pick_round: string | null;
  created_at: string;
}

interface RoundRow {
  id: string;
  settled_at: string;
  players: number;
  unique_count: number;
  winning_number: number | null;
  winner_pick_id: number | null;
  banner_message: string | null;
  message_hidden: number;
  banner_hidden: number;
}

const ANON_NAME = 'someone';

// ---------------------------------------------------------------- players

export function nameTaken(db: DB, name: string, exceptId?: string): boolean {
  const row = db.prepare('SELECT id FROM players WHERE display_name_lc = ?').get(name.toLowerCase()) as
    | { id: string }
    | undefined;
  return !!row && row.id !== exceptId;
}

export function createPlayer(
  db: DB,
  now: Date,
  opts: { googleSub?: string | null; email?: string | null; displayName?: string; avatar?: Avatar } = {},
): PlayerRow {
  const id = crypto.randomUUID();
  const name = opts.displayName ?? generateUniqueName((n) => nameTaken(db, n));
  const av = opts.avatar ?? DEFAULT_AVATAR;
  db.prepare(
    `INSERT INTO players (id, display_name, display_name_lc, google_sub, email, avatar_bg, avatar_face, avatar_hat, avatar_eyes, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, name, name.toLowerCase(), opts.googleSub ?? null, opts.email ?? null, av.bg, av.face, av.hat, av.eyes, now.toISOString());
  return getPlayer(db, id)!;
}

export function getPlayer(db: DB, id: string): PlayerRow | undefined {
  return db.prepare('SELECT * FROM players WHERE id = ?').get(id) as PlayerRow | undefined;
}

export function avatarOf(p: Pick<PlayerRow, 'avatar_bg' | 'avatar_face' | 'avatar_hat' | 'avatar_eyes'> | null | undefined): Avatar {
  if (!p) return { ...DEFAULT_AVATAR };
  return { bg: p.avatar_bg, face: p.avatar_face, hat: p.avatar_hat, eyes: p.avatar_eyes };
}

export function balance(db: DB, playerId: string): number {
  const r = db.prepare('SELECT COALESCE(SUM(amount), 0) AS b FROM coin_tx WHERE player_id = ?').get(playerId) as { b: number };
  return r.b;
}

/** Streak to display: 0 once a day has been missed. */
export function displayStreak(p: PlayerRow, now: Date): number {
  const open = roundIdAt(now);
  if (p.last_pick_round === open || p.last_pick_round === previousRoundId(open)) return p.streak;
  return 0;
}

export function meView(db: DB, p: PlayerRow, now: Date) {
  const isGuest = !p.google_sub;
  return {
    id: p.id,
    displayName: p.display_name,
    isGuest,
    avatar: avatarOf(p),
    coins: balance(db, p.id),
    coinsPending: isGuest,
    streak: displayStreak(p, now),
  };
}

export function setDisplayName(db: DB, playerId: string, name: string): void {
  if (nameTaken(db, name, playerId)) throw err(409, 'name_taken', 'That name is taken.');
  try {
    db.prepare('UPDATE players SET display_name = ?, display_name_lc = ? WHERE id = ?').run(name, name.toLowerCase(), playerId);
  } catch (e: any) {
    if (String(e?.code).startsWith('SQLITE_CONSTRAINT')) throw err(409, 'name_taken', 'That name is taken.');
    throw e;
  }
}

// ---------------------------------------------------------------- picks

/** Returns the normalised pick or null if invalid. */
export function parsePickNumber(input: unknown): number | null {
  let s: string;
  if (typeof input === 'number') {
    if (!Number.isFinite(input) || !Number.isInteger(input)) return null;
    s = String(input);
  } else if (typeof input === 'string') {
    s = input;
  } else {
    return null;
  }
  s = s.trim();
  if (!/^[0-9]+$/.test(s)) return null;
  s = s.replace(/^0+/, '');
  if (s.length === 0 || s.length > 9) return null;
  const n = Number(s);
  return n >= 1 ? n : null;
}

export interface PickResult {
  roundId: string;
  number: number;
  streak: number;
  streakBonus: number;
}

/** Insert a pick and update streak / milestone bonus. No phase checks (seed uses it directly). */
export function recordPick(db: DB, playerId: string, roundId: string, number: number, createdAt: Date): PickResult {
  return db.transaction(() => {
    if (db.prepare('SELECT 1 FROM picks WHERE round_id = ? AND player_id = ?').get(roundId, playerId)) {
      throw err(409, 'already_picked', 'You already picked this round.');
    }
    const p = getPlayer(db, playerId);
    if (!p) throw err(401, 'no_session', 'No player.');
    const consecutive = p.last_pick_round === previousRoundId(roundId);
    const streak = consecutive && p.streak < STREAK_MAX ? p.streak + 1 : 1;
    const streakBonus = STREAK_MILESTONES.includes(streak) ? streak : 0;
    const at = createdAt.toISOString();
    db.prepare(
      'INSERT INTO picks (round_id, player_id, number, streak, streak_bonus, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(roundId, playerId, number, streak, streakBonus, at);
    db.prepare('UPDATE players SET streak = ?, last_pick_round = ? WHERE id = ?').run(streak, roundId, playerId);
    if (streakBonus > 0) {
      db.prepare("INSERT INTO coin_tx (player_id, amount, reason, round_id, created_at) VALUES (?, ?, 'streak', ?, ?)").run(
        playerId,
        streakBonus,
        roundId,
        at,
      );
    }
    return { roundId, number, streak, streakBonus };
  })();
}

export function submitPick(db: DB, playerId: string, input: unknown, now: Date): PickResult {
  const number = parsePickNumber(input);
  if (number === null) {
    throw err(400, 'invalid_number', 'Pick a whole number from 1 to 999999999.');
  }
  if (phaseAt(now) === 'closed') throw err(409, 'round_closed', 'Picking is closed until 11:11 PM.');
  return recordPick(db, playerId, roundIdAt(now), number, now);
}

export function myPickIn(db: DB, playerId: string, roundId: string): number | null {
  const r = db.prepare('SELECT number FROM picks WHERE round_id = ? AND player_id = ?').get(roundId, playerId) as
    | { number: number }
    | undefined;
  return r?.number ?? null;
}

// ---------------------------------------------------------------- auth / merge

/** Merge guest G into account A (spec §4). Caller holds a transaction. */
function mergeGuestInto(db: DB, guestId: string, accountId: string): void {
  const g = getPlayer(db, guestId)!;
  const a = getPlayer(db, accountId)!;

  const conflicts = db
    .prepare(
      `SELECT g.id AS pick_id, g.round_id FROM picks g
       JOIN picks a ON a.round_id = g.round_id AND a.player_id = ?
       WHERE g.player_id = ?`,
    )
    .all(accountId, guestId) as { pick_id: number; round_id: string }[];

  for (const c of conflicts) {
    const settled = !!db.prepare('SELECT 1 FROM rounds WHERE id = ?').get(c.round_id);
    if (settled) {
      // Keep the pick anonymously so the round's published counts stay correct; drop its rewards.
      db.prepare('UPDATE picks SET player_id = NULL WHERE id = ?').run(c.pick_id);
      db.prepare(
        "DELETE FROM coin_tx WHERE player_id = ? AND round_id = ? AND reason IN ('win_tier1','win_tier2','win_tier3','streak')",
      ).run(guestId, c.round_id);
    } else {
      db.prepare('DELETE FROM picks WHERE id = ?').run(c.pick_id);
      db.prepare("DELETE FROM coin_tx WHERE player_id = ? AND round_id = ? AND reason = 'streak'").run(guestId, c.round_id);
    }
  }

  db.prepare('UPDATE picks SET player_id = ? WHERE player_id = ?').run(accountId, guestId);
  db.prepare('UPDATE coin_tx SET player_id = ? WHERE player_id = ?').run(accountId, guestId);
  db.prepare(
    'INSERT OR IGNORE INTO owned_items (player_id, item_id, created_at) SELECT ?, item_id, created_at FROM owned_items WHERE player_id = ?',
  ).run(accountId, guestId);

  const streak = Math.max(a.streak, g.streak);
  const lastPick =
    [a.last_pick_round, g.last_pick_round].filter((x): x is string => !!x).sort().pop() ?? null;
  db.prepare('UPDATE players SET streak = ?, last_pick_round = ? WHERE id = ?').run(streak, lastPick, accountId);

  db.prepare('UPDATE sessions SET player_id = ? WHERE player_id = ?').run(accountId, guestId);
  db.prepare('DELETE FROM players WHERE id = ?').run(guestId);
}

/**
 * Sign the session's player in to Google identity `sub`.
 * Returns the player id the session should now point to.
 */
export function signIn(db: DB, sessionId: string, currentPlayerId: string, sub: string, email: string | null, now: Date): string {
  return db.transaction(() => {
    const cur = getPlayer(db, currentPlayerId);
    const existing = db.prepare('SELECT * FROM players WHERE google_sub = ?').get(sub) as PlayerRow | undefined;
    let target: string;
    if (cur && existing && existing.id === cur.id) {
      target = cur.id;
    } else if (cur && !cur.google_sub) {
      if (!existing) {
        db.prepare('UPDATE players SET google_sub = ?, email = ? WHERE id = ?').run(sub, email, cur.id);
        target = cur.id;
      } else {
        mergeGuestInto(db, cur.id, existing.id);
        target = existing.id;
      }
    } else {
      // Already signed in as a different account (or player vanished): just switch accounts.
      target = existing ? existing.id : createPlayer(db, now, { googleSub: sub, email }).id;
    }
    if (email) db.prepare('UPDATE players SET email = ? WHERE id = ?').run(email, target);
    db.prepare('UPDATE sessions SET player_id = ? WHERE id = ?').run(target, sessionId);
    return target;
  })();
}

// ---------------------------------------------------------------- shop / avatar

export function ownedItemIds(db: DB, playerId: string): Set<string> {
  const rows = db.prepare('SELECT item_id FROM owned_items WHERE player_id = ?').all(playerId) as { item_id: string }[];
  const set = new Set(rows.map((r) => r.item_id));
  for (const i of CATALOG) if (i.price === 0) set.add(i.id);
  return set;
}

// ---------------------------------------------------------------- rounds / banner

function latestRound(db: DB, now: Date): RoundRow | undefined {
  return db
    .prepare('SELECT * FROM rounds WHERE id <= ? ORDER BY id DESC LIMIT 1')
    .get(lastRevealedRoundIdAt(now)) as RoundRow | undefined;
}

function pickOwner(db: DB, pickId: number | null): { player: PlayerRow | undefined; pick: any } {
  if (pickId == null) return { player: undefined, pick: undefined };
  const pick = db.prepare('SELECT * FROM picks WHERE id = ?').get(pickId) as any;
  const player = pick?.player_id ? getPlayer(db, pick.player_id) : undefined;
  return { player, pick };
}

function visibleMessage(r: RoundRow): string | null {
  if (r.banner_hidden || r.message_hidden) return null;
  return r.banner_message ?? null;
}

export function bannerView(db: DB, now: Date) {
  const r = latestRound(db, now);
  if (!r) return null;
  if (r.winning_number == null) return { roundId: r.id, noWinner: true as const };
  const { player } = pickOwner(db, r.winner_pick_id);
  return {
    roundId: r.id,
    winningNumber: r.winning_number,
    player: { displayName: player?.display_name ?? ANON_NAME, avatar: avatarOf(player) },
    message: visibleMessage(r),
    hidden: !!r.banner_hidden,
  };
}

/** Current banner holder's round, if `playerId` holds the live banner. */
export function setBannerMessage(db: DB, player: PlayerRow, input: unknown, now: Date, check: (m: unknown) => any): string {
  const r = latestRound(db, now);
  const live = r && r.id === lastRevealedRoundIdAt(now) && r.winning_number != null && !r.banner_hidden;
  const { player: holder } = live ? pickOwner(db, r!.winner_pick_id) : { player: undefined };
  if (!live || !holder || holder.id !== player.id) {
    throw err(403, 'not_banner_holder', 'Only last night’s winner can set the banner message.');
  }
  if (!player.google_sub) throw err(401, 'sign_in_required', 'Sign in with Google to set your message.');
  if (r!.message_hidden) throw err(400, 'message_blocked', 'Your message was removed by a moderator.');
  const c = check(input);
  if (!c.ok) throw err(400, c.code, c.reason);
  db.prepare('UPDATE rounds SET banner_message = ? WHERE id = ?').run(c.message, r!.id);
  return c.message;
}

export function hideBanner(db: DB, roundId: unknown, what: unknown): void {
  if (typeof roundId !== 'string' || (what !== 'message' && what !== 'banner')) {
    throw err(400, 'invalid_request', 'Expected { roundId, what: "message" | "banner" }.');
  }
  const col = what === 'message' ? 'message_hidden' : 'banner_hidden';
  const res = db.prepare(`UPDATE rounds SET ${col} = 1 WHERE id = ?`).run(roundId);
  if (res.changes === 0) throw err(404, 'not_found', 'No such settled round.');
}

// ---------------------------------------------------------------- results

export function latestRoundId(db: DB, now: Date): string | null {
  return latestRound(db, now)?.id ?? null;
}

export function resultsView(db: DB, roundId: string, viewerId: string | null, now: Date) {
  if (!isValidRoundId(roundId) || !isRevealed(roundId, now)) {
    throw err(404, 'not_revealed', 'That round has not been revealed yet.');
  }
  const r = db.prepare('SELECT * FROM rounds WHERE id = ?').get(roundId) as RoundRow | undefined;

  const counts = db
    .prepare('SELECT number, COUNT(*) AS c FROM picks WHERE round_id = ? GROUP BY number')
    .all(roundId) as { number: number; c: number }[];
  const countMap = new Map(counts.map((x) => [x.number, x.c]));
  const histogram = Array.from({ length: 50 }, (_, i) => ({ n: i + 1, count: countMap.get(i + 1) ?? 0 }));
  const over50 = counts.filter((x) => x.number > 50).reduce((s, x) => s + x.c, 0);
  const totalPicks = counts.reduce((s, x) => s + x.c, 0);

  let winner = null;
  if (r?.winning_number != null) {
    const { player } = pickOwner(db, r.winner_pick_id);
    winner = {
      number: r.winning_number,
      displayName: player?.display_name ?? ANON_NAME,
      avatar: avatarOf(player),
      message: visibleMessage(r),
    };
  }

  const paidRows = db
    .prepare(
      `SELECT p.number, p.tier, p.coins, pl.display_name, pl.avatar_bg, pl.avatar_face, pl.avatar_hat, pl.avatar_eyes
       FROM picks p LEFT JOIN players pl ON pl.id = p.player_id
       WHERE p.round_id = ? AND p.tier = 2 ORDER BY p.number ASC`,
    )
    .all(roundId) as any[];
  const paid = paidRows.map((x) => ({
    number: x.number,
    displayName: x.display_name ?? ANON_NAME,
    avatar: x.display_name ? avatarOf(x) : avatarOf(null),
    tier: 2,
    coins: x.coins,
  }));

  let mine = null;
  if (viewerId) {
    const p = db.prepare('SELECT * FROM picks WHERE round_id = ? AND player_id = ?').get(roundId, viewerId) as any;
    if (p) mine = { number: p.number, count: countMap.get(p.number) ?? 1, tier: p.tier ?? null, coins: p.coins, streak: p.streak };
  }

  return {
    roundId,
    players: r?.players ?? totalPicks,
    winner,
    histogram,
    over50,
    paid,
    uniqueCount: r?.unique_count ?? 0,
    mine,
  };
}

// ---------------------------------------------------------------- history & stats

export function historyView(db: DB, playerId: string) {
  return db
    .prepare(
      `SELECT p.round_id AS roundId, p.number,
              (SELECT COUNT(*) FROM picks q WHERE q.round_id = p.round_id AND q.number = p.number) AS count,
              p.tier, p.coins
       FROM picks p JOIN rounds r ON r.id = p.round_id
       WHERE p.player_id = ?
       ORDER BY p.round_id DESC`,
    )
    .all(playerId);
}

function favouriteRange(numbers: number[]): string | null {
  if (numbers.length === 0) return null;
  const buckets = new Map<number, number>();
  for (const n of numbers) {
    const b = n >= 100 ? 100 : Math.floor(n / 10) * 10;
    buckets.set(b, (buckets.get(b) ?? 0) + 1);
  }
  let best = -1;
  let bestCount = -1;
  for (const [b, c] of [...buckets.entries()].sort((x, y) => x[0] - y[0])) {
    if (c > bestCount) {
      best = b;
      bestCount = c;
    }
  }
  if (best === 0) return '1-10';
  if (best === 100) return '100+';
  return `${best}-${best + 10}`;
}

export function statsView(db: DB, viewerId: string, now: Date) {
  const lastRevealed = lastRevealedRoundIdAt(now);
  // Only settled (revealed) rounds feed stats, so the open round never leaks.
  const settled = 'SELECT id FROM rounds WHERE id <= ?';

  const lastWithPicks = db
    .prepare('SELECT id FROM rounds WHERE id <= ? AND players > 0 ORDER BY id DESC LIMIT 1')
    .get(lastRevealed) as { id: string } | undefined;
  let mostCrowded = null;
  if (lastWithPicks) {
    const m = db
      .prepare('SELECT number, COUNT(*) AS c FROM picks WHERE round_id = ? GROUP BY number ORDER BY c DESC, number ASC LIMIT 1')
      .get(lastWithPicks.id) as { number: number; c: number };
    mostCrowded = { number: m.number, count: m.c, roundId: lastWithPicks.id };
  }

  const rl = db
    .prepare('SELECT winning_number AS number, id AS roundId FROM rounds WHERE id <= ? AND winning_number IS NOT NULL ORDER BY winning_number ASC, id ASC LIMIT 1')
    .get(lastRevealed) as { number: number; roundId: string } | undefined;
  const recordLow = rl ?? null;

  const lk = db
    .prepare(
      'SELECT winning_number AS number, COUNT(*) AS wins FROM rounds WHERE id <= ? AND winning_number IS NOT NULL GROUP BY winning_number ORDER BY wins DESC, number ASC LIMIT 1',
    )
    .get(lastRevealed) as { number: number; wins: number } | undefined;
  const luckiest = lk ?? null;

  const cu = db
    .prepare(
      `SELECT number, COUNT(*) AS picks FROM picks
       WHERE round_id IN (${settled}) AND number BETWEEN 1 AND 20
         AND number NOT IN (SELECT winning_number FROM rounds WHERE id <= ? AND winning_number IS NOT NULL)
       GROUP BY number ORDER BY picks DESC, number ASC LIMIT 1`,
    )
    .get(lastRevealed, lastRevealed) as { number: number; picks: number } | undefined;
  const cursed = cu ?? null;

  const heat = db
    .prepare(`SELECT number, COUNT(*) AS c FROM picks WHERE round_id IN (${settled}) AND number BETWEEN 1 AND 100 GROUP BY number`)
    .all(lastRevealed) as { number: number; c: number }[];
  const heatMap = new Map(heat.map((h) => [h.number, h.c]));
  const heatmap = Array.from({ length: 100 }, (_, i) => ({ n: i + 1, count: heatMap.get(i + 1) ?? 0 }));

  const recentWinners = (
    db.prepare('SELECT id AS roundId, winning_number AS number FROM rounds WHERE id <= ? ORDER BY id DESC LIMIT 14').all(lastRevealed) as {
      roundId: string;
      number: number | null;
    }[]
  ).reverse();

  const hof = db
    .prepare(
      `SELECT r.id AS roundId, r.winning_number AS number, pl.display_name, pl.avatar_bg, pl.avatar_face, pl.avatar_hat, pl.avatar_eyes
       FROM rounds r JOIN picks p ON p.id = r.winner_pick_id LEFT JOIN players pl ON pl.id = p.player_id
       WHERE r.id <= ? AND r.winning_number IS NOT NULL AND r.banner_hidden = 0
       ORDER BY r.id DESC LIMIT 10`,
    )
    .all(lastRevealed) as any[];
  const hallOfFame = hof.map((h) => ({
    roundId: h.roundId,
    number: h.number,
    displayName: h.display_name ?? ANON_NAME,
    avatar: h.display_name ? avatarOf(h) : avatarOf(null),
  }));

  const myPicks = db
    .prepare(`SELECT number, tier, rank, streak FROM picks WHERE player_id = ? AND round_id IN (${settled})`)
    .all(viewerId, lastRevealed) as { number: number; tier: number | null; rank: number | null; streak: number }[];
  const allStreaks = db.prepare('SELECT MAX(streak) AS s FROM picks WHERE player_id = ?').get(viewerId) as { s: number | null };
  const earned = db
    .prepare("SELECT COALESCE(SUM(amount), 0) AS s FROM coin_tx WHERE player_id = ? AND reason IN ('win_tier1','win_tier2','win_tier3','streak')")
    .get(viewerId) as { s: number };
  const ranks = myPicks.map((p) => p.rank).filter((x): x is number => x != null);

  const me = {
    played: myPicks.length,
    wins: myPicks.filter((p) => p.tier === 1).length,
    bestFinish: ranks.length ? Math.min(...ranks) : null,
    bestStreak: allStreaks.s ?? 0,
    coinsEarned: earned.s,
    uniqueCount: ranks.length,
    favouriteRange: favouriteRange(myPicks.map((p) => p.number)),
  };

  return { mostCrowded, recordLow, luckiest, cursed, heatmap, recentWinners, hallOfFame, me };
}

// ---------------------------------------------------------------- state

export function stateView(db: DB, player: PlayerRow, now: Date) {
  const openId = roundIdAt(now);
  const players = (db.prepare('SELECT COUNT(*) AS c FROM picks WHERE round_id = ?').get(openId) as { c: number }).c;
  return {
    now: now.toISOString(),
    phase: phaseAt(now),
    defaultView: defaultViewAt(now),
    openRound: {
      id: openId,
      closesAt: closesAt(openId).toISOString(),
      revealAt: revealAt(openId).toISOString(),
      players,
    },
    lastRoundId: latestRoundId(db, now),
    myPick: myPickIn(db, player.id, openId),
    me: meView(db, player, now),
    banner: bannerView(db, now),
  };
}
