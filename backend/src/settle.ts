import { LOCK_SETTLE, all, one, type Q } from './db.js';
import { lastRevealedRoundIdAt } from './time.js';

export const TIER1_COINS = 1000;
export const TIER2_COINS = 100;
export const TIER3_COINS = 10;
export const TIER2_MAX = 9;

export interface SettleOutcome {
  roundId: string;
  players: number;
  uniqueCount: number;
  winningNumber: number | null;
}

/** Settle a single round. Caller must hold a transaction and the settle lock. No-op if already settled. */
async function settleRoundTx(q: Q, roundId: string, settledAt: string): Promise<SettleOutcome | null> {
  if (await one(q, 'SELECT 1 FROM rounds WHERE id = $1', [roundId])) return null;

  const picks = await all<{ id: number; player_id: string | null; number: number }>(
    q,
    'SELECT id, player_id, number FROM picks WHERE round_id = $1 ORDER BY number, id',
    [roundId],
  );

  const counts = new Map<number, number>();
  for (const p of picks) counts.set(p.number, (counts.get(p.number) ?? 0) + 1);

  const uniquePicks = picks.filter((p) => counts.get(p.number) === 1).sort((a, b) => a.number - b.number);

  const upd = { id: [] as number[], tier: [] as number[], coins: [] as number[], rank: [] as number[] };
  const pay = { player: [] as string[], amount: [] as number[], reason: [] as string[] };
  uniquePicks.forEach((p, i) => {
    const rank = i + 1;
    const tier = rank === 1 ? 1 : rank <= 1 + TIER2_MAX ? 2 : 3;
    const coins = tier === 1 ? TIER1_COINS : tier === 2 ? TIER2_COINS : TIER3_COINS;
    upd.id.push(p.id);
    upd.tier.push(tier);
    upd.coins.push(coins);
    upd.rank.push(rank);
    if (p.player_id) {
      pay.player.push(p.player_id);
      pay.amount.push(coins);
      pay.reason.push(`win_tier${tier}`);
    }
  });

  // Bulk statements: one round-trip each, whatever the number of players.
  if (upd.id.length) {
    await q.query(
      `UPDATE picks AS p SET tier = v.tier, coins = v.coins, rank = v.rank
       FROM unnest($1::int[], $2::int[], $3::int[], $4::int[]) AS v(id, tier, coins, rank)
       WHERE p.id = v.id`,
      [upd.id, upd.tier, upd.coins, upd.rank],
    );
  }
  if (pay.player.length) {
    await q.query(
      `INSERT INTO coin_tx (player_id, amount, reason, round_id, created_at)
       SELECT v.player_id, v.amount, v.reason, $4, $5
       FROM unnest($1::text[], $2::int[], $3::text[]) WITH ORDINALITY AS v(player_id, amount, reason, ord)
       ORDER BY v.ord`,
      [pay.player, pay.amount, pay.reason, roundId, settledAt],
    );
  }

  const winner = uniquePicks[0] ?? null;
  await q.query(
    `INSERT INTO rounds (id, settled_at, players, unique_count, winning_number, winner_pick_id)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [roundId, settledAt, picks.length, uniquePicks.length, winner?.number ?? null, winner?.id ?? null],
  );

  return {
    roundId,
    players: picks.length,
    uniqueCount: uniquePicks.length,
    winningNumber: winner?.number ?? null,
  };
}

/**
 * Settle every round whose reveal time has passed and which is not yet settled.
 * Idempotent and safe under concurrency: everything happens in one transaction holding a
 * transaction-scoped advisory lock, so two requests (or two server instances) settling at the same
 * moment are serialised and the second one finds the rounds already settled (rounds.id is also a
 * primary key, so a double insert could never commit anyway).
 *
 * Once the game has any history, the latest revealed round always gets a row (even with
 * zero picks) so the banner can say "no winner last night" instead of showing stale data.
 *
 * Runs on every API request, so it starts with a cheap lock-free check. Picks only ever go into
 * the open round (never into a revealed one), so "anything to do" means: picks in a revealed round
 * newer than the newest settled round, or a missing row for the latest revealed round.
 */
export async function settleDue(db: Q, now: Date): Promise<SettleOutcome[]> {
  const lastRevealed = lastRevealedRoundIdAt(now);
  const check = await one<{ due: boolean }>(
    db,
    `SELECT (
       EXISTS (SELECT 1 FROM picks
               WHERE round_id <= $1 AND round_id > COALESCE((SELECT MAX(id) FROM rounds), ''))
       OR (EXISTS (SELECT 1 FROM rounds) AND NOT EXISTS (SELECT 1 FROM rounds WHERE id = $1))
     ) AS due`,
    [lastRevealed],
  );
  if (!check?.due) return [];

  const settledAt = now.toISOString();
  return db.tx(async (q) => {
    await q.query('SELECT pg_advisory_xact_lock($1::bigint)', [LOCK_SETTLE]);
    const due = await all<{ round_id: string }>(
      q,
      `SELECT DISTINCT round_id FROM picks
       WHERE round_id <= $1 AND round_id NOT IN (SELECT id FROM rounds)
       ORDER BY round_id`,
      [lastRevealed],
    );
    const out: SettleOutcome[] = [];
    for (const { round_id } of due) {
      const r = await settleRoundTx(q, round_id, settledAt);
      if (r) out.push(r);
    }
    if (await one(q, 'SELECT 1 FROM rounds LIMIT 1')) {
      const r = await settleRoundTx(q, lastRevealed, settledAt);
      if (r) out.push(r);
    }
    return out;
  });
}
