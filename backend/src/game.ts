import crypto from 'node:crypto';
import { LOCK_SETTLE, all, isUniqueViolation, one, type Q } from './db.js';
import { err } from './errors.js';
import { fallbackName, randomName } from './names.js';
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
  created_at: Date | string;
}

interface RoundRow {
  id: string;
  settled_at: Date | string;
  players: number;
  unique_count: number;
  winning_number: number | null;
  winner_pick_id: number | null;
  banner_message: string | null;
  message_hidden: boolean;
  banner_hidden: boolean;
}

const ANON_NAME = 'someone';

// ---------------------------------------------------------------- players

export async function nameTaken(q: Q, name: string, exceptId?: string): Promise<boolean> {
  const row = await one<{ id: string }>(q, 'SELECT id FROM players WHERE display_name_lc = $1', [name.toLowerCase()]);
  return !!row && row.id !== exceptId;
}

export async function createPlayer(
  q: Q,
  now: Date,
  opts: { googleSub?: string | null; email?: string | null; displayName?: string; avatar?: Avatar } = {},
): Promise<PlayerRow> {
  const av = opts.avatar ?? DEFAULT_AVATAR;
  // Generated names are random; ON CONFLICT makes a (rare) clash with a concurrent request a retry
  // instead of an error that would abort the surrounding transaction.
  for (let attempt = 0; attempt < 50; attempt++) {
    const name = opts.displayName ?? (attempt < 25 ? randomName() : fallbackName());
    const row = await one<PlayerRow>(
      q,
      `INSERT INTO players (id, display_name, display_name_lc, google_sub, email, avatar_bg, avatar_face, avatar_hat, avatar_eyes, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       ON CONFLICT (display_name_lc) DO NOTHING
       RETURNING *`,
      [crypto.randomUUID(), name, name.toLowerCase(), opts.googleSub ?? null, opts.email ?? null, av.bg, av.face, av.hat, av.eyes, now.toISOString()],
    );
    if (row) return row;
    if (opts.displayName) throw err(409, 'name_taken', 'That name is taken.');
  }
  throw new Error('createPlayer: could not find a free display name');
}

export async function getPlayer(q: Q, id: string): Promise<PlayerRow | undefined> {
  return one<PlayerRow>(q, 'SELECT * FROM players WHERE id = $1', [id]);
}

export function avatarOf(p: Pick<PlayerRow, 'avatar_bg' | 'avatar_face' | 'avatar_hat' | 'avatar_eyes'> | null | undefined): Avatar {
  if (!p) return { ...DEFAULT_AVATAR };
  return { bg: p.avatar_bg, face: p.avatar_face, hat: p.avatar_hat, eyes: p.avatar_eyes };
}

export async function balance(q: Q, playerId: string): Promise<number> {
  const r = await one<{ b: number }>(q, 'SELECT COALESCE(SUM(amount), 0)::int AS b FROM coin_tx WHERE player_id = $1', [playerId]);
  return r!.b;
}

/** Streak to display: 0 once a day has been missed. */
export function displayStreak(p: PlayerRow, now: Date): number {
  const open = roundIdAt(now);
  if (p.last_pick_round === open || p.last_pick_round === previousRoundId(open)) return p.streak;
  return 0;
}

export async function meView(q: Q, p: PlayerRow, now: Date) {
  const isGuest = !p.google_sub;
  return {
    id: p.id,
    displayName: p.display_name,
    isGuest,
    avatar: avatarOf(p),
    coins: await balance(q, p.id),
    coinsPending: isGuest,
    streak: displayStreak(p, now),
  };
}

export async function setDisplayName(q: Q, playerId: string, name: string): Promise<void> {
  if (await nameTaken(q, name, playerId)) throw err(409, 'name_taken', 'That name is taken.');
  try {
    await q.query('UPDATE players SET display_name = $1, display_name_lc = $2 WHERE id = $3', [name, name.toLowerCase(), playerId]);
  } catch (e) {
    if (isUniqueViolation(e)) throw err(409, 'name_taken', 'That name is taken.');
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

const alreadyPicked = () => err(409, 'already_picked', 'You already picked this round.');

/**
 * Insert a pick and update streak / milestone bonus. No phase checks (seed uses it directly).
 * Concurrency: the player row is locked (FOR NO KEY UPDATE) so two simultaneous picks by the same
 * player run one after the other; the UNIQUE (player_id, round_id) constraint is the backstop.
 */
export async function recordPick(db: Q, playerId: string, roundId: string, number: number, createdAt: Date): Promise<PickResult> {
  try {
    return await db.tx(async (q) => {
      const p = await one<PlayerRow>(q, 'SELECT * FROM players WHERE id = $1 FOR NO KEY UPDATE', [playerId]);
      if (await one(q, 'SELECT 1 FROM picks WHERE round_id = $1 AND player_id = $2', [roundId, playerId])) throw alreadyPicked();
      if (!p) throw err(401, 'no_session', 'No player.');
      const consecutive = p.last_pick_round === previousRoundId(roundId);
      const streak = consecutive && p.streak < STREAK_MAX ? p.streak + 1 : 1;
      const streakBonus = STREAK_MILESTONES.includes(streak) ? streak : 0;
      const at = createdAt.toISOString();
      await q.query(
        'INSERT INTO picks (round_id, player_id, number, streak, streak_bonus, created_at) VALUES ($1, $2, $3, $4, $5, $6)',
        [roundId, playerId, number, streak, streakBonus, at],
      );
      await q.query('UPDATE players SET streak = $1, last_pick_round = $2 WHERE id = $3', [streak, roundId, playerId]);
      if (streakBonus > 0) {
        await q.query("INSERT INTO coin_tx (player_id, amount, reason, round_id, created_at) VALUES ($1, $2, 'streak', $3, $4)", [
          playerId,
          streakBonus,
          roundId,
          at,
        ]);
      }
      return { roundId, number, streak, streakBonus };
    });
  } catch (e) {
    if (isUniqueViolation(e, 'picks_player_round')) throw alreadyPicked();
    throw e;
  }
}

export async function submitPick(db: Q, playerId: string, input: unknown, now: Date): Promise<PickResult> {
  const number = parsePickNumber(input);
  if (number === null) {
    throw err(400, 'invalid_number', 'Pick a whole number from 1 to 999999999.');
  }
  if (phaseAt(now) === 'closed') throw err(409, 'round_closed', 'Picking is closed until 11:11 PM.');
  return recordPick(db, playerId, roundIdAt(now), number, now);
}

export async function myPickIn(q: Q, playerId: string, roundId: string): Promise<number | null> {
  const r = await one<{ number: number }>(q, 'SELECT number FROM picks WHERE round_id = $1 AND player_id = $2', [roundId, playerId]);
  return r?.number ?? null;
}

// ---------------------------------------------------------------- auth / merge

/** Merge guest G into account A (spec §4). Caller holds a transaction (and the settle lock). */
async function mergeGuestInto(q: Q, guestId: string, accountId: string): Promise<void> {
  const g = (await getPlayer(q, guestId))!;
  const a = (await getPlayer(q, accountId))!;

  const conflicts = await all<{ pick_id: number; round_id: string }>(
    q,
    `SELECT g.id AS pick_id, g.round_id FROM picks g
     JOIN picks a ON a.round_id = g.round_id AND a.player_id = $1
     WHERE g.player_id = $2`,
    [accountId, guestId],
  );

  for (const c of conflicts) {
    const settled = !!(await one(q, 'SELECT 1 FROM rounds WHERE id = $1', [c.round_id]));
    if (settled) {
      // Keep the pick anonymously so the round's published counts stay correct; drop its rewards.
      await q.query('UPDATE picks SET player_id = NULL WHERE id = $1', [c.pick_id]);
      await q.query(
        "DELETE FROM coin_tx WHERE player_id = $1 AND round_id = $2 AND reason IN ('win_tier1','win_tier2','win_tier3','streak')",
        [guestId, c.round_id],
      );
    } else {
      await q.query('DELETE FROM picks WHERE id = $1', [c.pick_id]);
      await q.query("DELETE FROM coin_tx WHERE player_id = $1 AND round_id = $2 AND reason = 'streak'", [guestId, c.round_id]);
    }
  }

  await q.query('UPDATE picks SET player_id = $1 WHERE player_id = $2', [accountId, guestId]);
  await q.query('UPDATE coin_tx SET player_id = $1 WHERE player_id = $2', [accountId, guestId]);
  await q.query(
    `INSERT INTO owned_items (player_id, item_id, created_at)
     SELECT $1, item_id, created_at FROM owned_items WHERE player_id = $2
     ON CONFLICT DO NOTHING`,
    [accountId, guestId],
  );

  const streak = Math.max(a.streak, g.streak);
  const lastPick = [a.last_pick_round, g.last_pick_round].filter((x): x is string => !!x).sort().pop() ?? null;
  await q.query('UPDATE players SET streak = $1, last_pick_round = $2 WHERE id = $3', [streak, lastPick, accountId]);

  await q.query('UPDATE sessions SET player_id = $1 WHERE player_id = $2', [accountId, guestId]);
  await q.query('DELETE FROM players WHERE id = $1', [guestId]);
}

/**
 * Sign the session's player in to Google identity `sub`.
 * Returns the player id the session now points to (the session token itself is unchanged).
 */
export async function signIn(
  db: Q,
  sessionHash: string,
  currentPlayerId: string,
  sub: string,
  email: string | null,
  now: Date,
): Promise<string> {
  const attempt = () =>
    db.tx(async (q) => {
      // Serialise with settlement (a merge moves picks / coins that settlement may be paying out)
      // and with other requests of this player.
      await q.query('SELECT pg_advisory_xact_lock($1::bigint)', [LOCK_SETTLE]);
      const cur = await one<PlayerRow>(q, 'SELECT * FROM players WHERE id = $1 FOR UPDATE', [currentPlayerId]);
      const existing = await one<PlayerRow>(q, 'SELECT * FROM players WHERE google_sub = $1 FOR UPDATE', [sub]);
      let target: string;
      if (cur && existing && existing.id === cur.id) {
        target = cur.id;
      } else if (cur && !cur.google_sub) {
        if (!existing) {
          await q.query('UPDATE players SET google_sub = $1, email = $2 WHERE id = $3', [sub, email, cur.id]);
          target = cur.id;
        } else {
          await mergeGuestInto(q, cur.id, existing.id);
          target = existing.id;
        }
      } else {
        // Already signed in as a different account (or player vanished): just switch accounts.
        target = existing ? existing.id : (await createPlayer(q, now, { googleSub: sub, email })).id;
      }
      if (email) await q.query('UPDATE players SET email = $1 WHERE id = $2', [email, target]);
      await q.query('UPDATE sessions SET player_id = $1 WHERE token_hash = $2', [target, sessionHash]);
      return target;
    });
  try {
    return await attempt();
  } catch (e) {
    // Two guests claiming the same brand-new Google account at the same instant: the loser retries
    // and now finds the account, so it merges into it.
    if (isUniqueViolation(e)) return attempt();
    throw e;
  }
}

// ---------------------------------------------------------------- shop / avatar

export async function ownedItemIds(q: Q, playerId: string): Promise<Set<string>> {
  const rows = await all<{ item_id: string }>(q, 'SELECT item_id FROM owned_items WHERE player_id = $1', [playerId]);
  const set = new Set(rows.map((r) => r.item_id));
  for (const i of CATALOG) if (i.price === 0) set.add(i.id);
  return set;
}

/**
 * Buy a catalogue item. The player row is locked for the whole check-then-spend so concurrent
 * purchases cannot overspend; owned_items' primary key stops double ownership.
 */
export async function buyItem(db: Q, playerId: string, item: { id: string; price: number }, now: Date): Promise<number> {
  try {
    return await db.tx(async (q) => {
      await q.query('SELECT 1 FROM players WHERE id = $1 FOR NO KEY UPDATE', [playerId]);
      if ((await ownedItemIds(q, playerId)).has(item.id)) throw err(409, 'already_owned', 'You already own that.');
      if ((await balance(q, playerId)) < item.price) throw err(402, 'not_enough_coins', 'Not enough coins.');
      await q.query("INSERT INTO coin_tx (player_id, amount, reason, round_id, created_at) VALUES ($1, $2, 'purchase', NULL, $3)", [
        playerId,
        -item.price,
        now.toISOString(),
      ]);
      await q.query('INSERT INTO owned_items (player_id, item_id, created_at) VALUES ($1, $2, $3)', [playerId, item.id, now.toISOString()]);
      return balance(q, playerId);
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw err(409, 'already_owned', 'You already own that.');
    throw e;
  }
}

// ---------------------------------------------------------------- rounds / banner

async function latestRound(q: Q, now: Date): Promise<RoundRow | undefined> {
  return one<RoundRow>(q, 'SELECT * FROM rounds WHERE id <= $1 ORDER BY id DESC LIMIT 1', [lastRevealedRoundIdAt(now)]);
}

async function pickOwner(q: Q, pickId: number | null): Promise<{ player: PlayerRow | undefined; pick: any }> {
  if (pickId == null) return { player: undefined, pick: undefined };
  const pick = await one(q, 'SELECT * FROM picks WHERE id = $1', [pickId]);
  const player = pick?.player_id ? await getPlayer(q, pick.player_id) : undefined;
  return { player, pick };
}

function visibleMessage(r: RoundRow): string | null {
  if (r.banner_hidden || r.message_hidden) return null;
  return r.banner_message ?? null;
}

export async function bannerView(q: Q, now: Date) {
  const r = await latestRound(q, now);
  if (!r) return null;
  if (r.winning_number == null) return { roundId: r.id, noWinner: true as const };
  const { player } = await pickOwner(q, r.winner_pick_id);
  return {
    roundId: r.id,
    winningNumber: r.winning_number,
    player: { displayName: player?.display_name ?? ANON_NAME, avatar: avatarOf(player) },
    message: visibleMessage(r),
    hidden: !!r.banner_hidden,
  };
}

/** Current banner holder's round, if `playerId` holds the live banner. */
export async function setBannerMessage(q: Q, player: PlayerRow, input: unknown, now: Date, check: (m: unknown) => any): Promise<string> {
  const r = await latestRound(q, now);
  const live = r && r.id === lastRevealedRoundIdAt(now) && r.winning_number != null && !r.banner_hidden;
  const { player: holder } = live ? await pickOwner(q, r!.winner_pick_id) : { player: undefined };
  if (!live || !holder || holder.id !== player.id) {
    throw err(403, 'not_banner_holder', 'Only last night’s winner can set the banner message.');
  }
  if (!player.google_sub) throw err(401, 'sign_in_required', 'Sign in with Google to set your message.');
  if (r!.message_hidden) throw err(400, 'message_blocked', 'Your message was removed by a moderator.');
  const c = check(input);
  if (!c.ok) throw err(400, c.code, c.reason);
  // Re-check message_hidden in the UPDATE so a moderator's hide can't be raced.
  const res = await q.query('UPDATE rounds SET banner_message = $1 WHERE id = $2 AND NOT message_hidden', [c.message, r!.id]);
  if (res.rowCount === 0) throw err(400, 'message_blocked', 'Your message was removed by a moderator.');
  return c.message;
}

export async function hideBanner(q: Q, roundId: unknown, what: unknown): Promise<void> {
  if (typeof roundId !== 'string' || (what !== 'message' && what !== 'banner')) {
    throw err(400, 'invalid_request', 'Expected { roundId, what: "message" | "banner" }.');
  }
  const col = what === 'message' ? 'message_hidden' : 'banner_hidden';
  const res = await q.query(`UPDATE rounds SET ${col} = TRUE WHERE id = $1`, [roundId]);
  if (res.rowCount === 0) throw err(404, 'not_found', 'No such settled round.');
}

// ---------------------------------------------------------------- results

export async function latestRoundId(q: Q, now: Date): Promise<string | null> {
  return (await latestRound(q, now))?.id ?? null;
}

export async function resultsView(q: Q, roundId: string, viewerId: string | null, now: Date) {
  if (!isValidRoundId(roundId) || !isRevealed(roundId, now)) {
    throw err(404, 'not_revealed', 'That round has not been revealed yet.');
  }
  const r = await one<RoundRow>(q, 'SELECT * FROM rounds WHERE id = $1', [roundId]);

  const counts = await all<{ number: number; c: number }>(
    q,
    'SELECT number, COUNT(*)::int AS c FROM picks WHERE round_id = $1 GROUP BY number',
    [roundId],
  );
  const countMap = new Map(counts.map((x) => [x.number, x.c]));
  const histogram = Array.from({ length: 50 }, (_, i) => ({ n: i + 1, count: countMap.get(i + 1) ?? 0 }));
  const over50 = counts.filter((x) => x.number > 50).reduce((s, x) => s + x.c, 0);
  const totalPicks = counts.reduce((s, x) => s + x.c, 0);

  let winner = null;
  if (r?.winning_number != null) {
    const { player } = await pickOwner(q, r.winner_pick_id);
    winner = {
      number: r.winning_number,
      displayName: player?.display_name ?? ANON_NAME,
      avatar: avatarOf(player),
      message: visibleMessage(r),
    };
  }

  const paidRows = await all(
    q,
    `SELECT p.number, p.tier, p.coins, pl.display_name, pl.avatar_bg, pl.avatar_face, pl.avatar_hat, pl.avatar_eyes
     FROM picks p LEFT JOIN players pl ON pl.id = p.player_id
     WHERE p.round_id = $1 AND p.tier = 2 ORDER BY p.number ASC`,
    [roundId],
  );
  const paid = paidRows.map((x) => ({
    number: x.number,
    displayName: x.display_name ?? ANON_NAME,
    avatar: x.display_name ? avatarOf(x) : avatarOf(null),
    tier: 2,
    coins: x.coins,
  }));

  let mine = null;
  if (viewerId) {
    const p = await one(q, 'SELECT * FROM picks WHERE round_id = $1 AND player_id = $2', [roundId, viewerId]);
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

export async function historyView(q: Q, playerId: string) {
  return all(
    q,
    `SELECT p.round_id AS "roundId", p.number,
            (SELECT COUNT(*)::int FROM picks x WHERE x.round_id = p.round_id AND x.number = p.number) AS count,
            p.tier, p.coins
     FROM picks p JOIN rounds r ON r.id = p.round_id
     WHERE p.player_id = $1
     ORDER BY p.round_id DESC`,
    [playerId],
  );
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

export async function statsView(q: Q, viewerId: string, now: Date) {
  const lastRevealed = lastRevealedRoundIdAt(now);
  // Only settled (revealed) rounds feed stats, so the open round never leaks.
  const settled = 'SELECT id FROM rounds WHERE id <= $1';

  const lastWithPicks = await one<{ id: string }>(
    q,
    'SELECT id FROM rounds WHERE id <= $1 AND players > 0 ORDER BY id DESC LIMIT 1',
    [lastRevealed],
  );
  let mostCrowded = null;
  if (lastWithPicks) {
    const m = (await one<{ number: number; c: number }>(
      q,
      'SELECT number, COUNT(*)::int AS c FROM picks WHERE round_id = $1 GROUP BY number ORDER BY c DESC, number ASC LIMIT 1',
      [lastWithPicks.id],
    ))!;
    mostCrowded = { number: m.number, count: m.c, roundId: lastWithPicks.id };
  }

  const rl = await one<{ number: number; roundId: string }>(
    q,
    `SELECT winning_number AS number, id AS "roundId" FROM rounds
     WHERE id <= $1 AND winning_number IS NOT NULL ORDER BY winning_number ASC, id ASC LIMIT 1`,
    [lastRevealed],
  );
  const recordLow = rl ?? null;

  const lk = await one<{ number: number; wins: number }>(
    q,
    `SELECT winning_number AS number, COUNT(*)::int AS wins FROM rounds
     WHERE id <= $1 AND winning_number IS NOT NULL
     GROUP BY winning_number ORDER BY wins DESC, number ASC LIMIT 1`,
    [lastRevealed],
  );
  const luckiest = lk ?? null;

  const cu = await one<{ number: number; picks: number }>(
    q,
    `SELECT number, COUNT(*)::int AS picks FROM picks
     WHERE round_id IN (${settled}) AND number BETWEEN 1 AND 20
       AND number NOT IN (SELECT winning_number FROM rounds WHERE id <= $1 AND winning_number IS NOT NULL)
     GROUP BY number ORDER BY picks DESC, number ASC LIMIT 1`,
    [lastRevealed],
  );
  const cursed = cu ?? null;

  const heat = await all<{ number: number; c: number }>(
    q,
    `SELECT number, COUNT(*)::int AS c FROM picks WHERE round_id IN (${settled}) AND number BETWEEN 1 AND 100 GROUP BY number`,
    [lastRevealed],
  );
  const heatMap = new Map(heat.map((h) => [h.number, h.c]));
  const heatmap = Array.from({ length: 100 }, (_, i) => ({ n: i + 1, count: heatMap.get(i + 1) ?? 0 }));

  const recentWinners = (
    await all<{ roundId: string; number: number | null }>(
      q,
      'SELECT id AS "roundId", winning_number AS number FROM rounds WHERE id <= $1 ORDER BY id DESC LIMIT 14',
      [lastRevealed],
    )
  ).reverse();

  const hof = await all(
    q,
    `SELECT r.id AS "roundId", r.winning_number AS number, pl.display_name, pl.avatar_bg, pl.avatar_face, pl.avatar_hat, pl.avatar_eyes
     FROM rounds r JOIN picks p ON p.id = r.winner_pick_id LEFT JOIN players pl ON pl.id = p.player_id
     WHERE r.id <= $1 AND r.winning_number IS NOT NULL AND NOT r.banner_hidden
     ORDER BY r.id DESC LIMIT 10`,
    [lastRevealed],
  );
  const hallOfFame = hof.map((h) => ({
    roundId: h.roundId,
    number: h.number,
    displayName: h.display_name ?? ANON_NAME,
    avatar: h.display_name ? avatarOf(h) : avatarOf(null),
  }));

  const myPicks = await all<{ number: number; tier: number | null; rank: number | null; streak: number }>(
    q,
    `SELECT number, tier, rank, streak FROM picks WHERE player_id = $2 AND round_id IN (${settled})`,
    [lastRevealed, viewerId],
  );
  const allStreaks = (await one<{ s: number | null }>(q, 'SELECT MAX(streak) AS s FROM picks WHERE player_id = $1', [viewerId]))!;
  const earned = (await one<{ s: number }>(
    q,
    "SELECT COALESCE(SUM(amount), 0)::int AS s FROM coin_tx WHERE player_id = $1 AND reason IN ('win_tier1','win_tier2','win_tier3','streak')",
    [viewerId],
  ))!;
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

export async function stateView(q: Q, player: PlayerRow, now: Date) {
  const openId = roundIdAt(now);
  const players = (await one<{ c: number }>(q, 'SELECT COUNT(*)::int AS c FROM picks WHERE round_id = $1', [openId]))!.c;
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
    lastRoundId: await latestRoundId(q, now),
    myPick: await myPickIn(q, player.id, openId),
    me: await meView(q, player, now),
    banner: await bannerView(q, now),
  };
}
