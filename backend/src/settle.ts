import type { DB } from './db.js';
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

/** Settle a single round. Caller must hold a transaction. No-op if already settled. */
function settleRoundTx(db: DB, roundId: string, settledAt: string): SettleOutcome | null {
  if (db.prepare('SELECT 1 FROM rounds WHERE id = ?').get(roundId)) return null;

  const picks = db
    .prepare('SELECT id, player_id, number FROM picks WHERE round_id = ? ORDER BY number, id')
    .all(roundId) as { id: number; player_id: string | null; number: number }[];

  const counts = new Map<number, number>();
  for (const p of picks) counts.set(p.number, (counts.get(p.number) ?? 0) + 1);

  const uniquePicks = picks.filter((p) => counts.get(p.number) === 1).sort((a, b) => a.number - b.number);

  const updatePick = db.prepare('UPDATE picks SET tier = ?, coins = ?, rank = ? WHERE id = ?');
  const insertTx = db.prepare(
    'INSERT INTO coin_tx (player_id, amount, reason, round_id, created_at) VALUES (?, ?, ?, ?, ?)',
  );

  uniquePicks.forEach((p, i) => {
    const rank = i + 1;
    const tier = rank === 1 ? 1 : rank <= 1 + TIER2_MAX ? 2 : 3;
    const coins = tier === 1 ? TIER1_COINS : tier === 2 ? TIER2_COINS : TIER3_COINS;
    updatePick.run(tier, coins, rank, p.id);
    if (p.player_id) insertTx.run(p.player_id, coins, `win_tier${tier}`, roundId, settledAt);
  });

  const winner = uniquePicks[0] ?? null;
  db.prepare(
    `INSERT INTO rounds (id, settled_at, players, unique_count, winning_number, winner_pick_id)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(roundId, settledAt, picks.length, uniquePicks.length, winner?.number ?? null, winner?.id ?? null);

  return {
    roundId,
    players: picks.length,
    uniqueCount: uniquePicks.length,
    winningNumber: winner?.number ?? null,
  };
}

/**
 * Settle every round whose reveal time has passed and which is not yet settled.
 * Idempotent; everything happens in one transaction.
 *
 * Once the game has any history, the latest revealed round always gets a row (even with
 * zero picks) so the banner can say "no winner last night" instead of showing stale data.
 */
export function settleDue(db: DB, now: Date): SettleOutcome[] {
  const lastRevealed = lastRevealedRoundIdAt(now);
  const settledAt = now.toISOString();
  return db.transaction(() => {
    const due = db
      .prepare(
        `SELECT DISTINCT round_id FROM picks
         WHERE round_id <= ? AND round_id NOT IN (SELECT id FROM rounds)
         ORDER BY round_id`,
      )
      .all(lastRevealed) as { round_id: string }[];
    const out: SettleOutcome[] = [];
    for (const { round_id } of due) {
      const r = settleRoundTx(db, round_id, settledAt);
      if (r) out.push(r);
    }
    const hasHistory = db.prepare('SELECT 1 FROM rounds LIMIT 1').get();
    if (hasHistory) {
      const r = settleRoundTx(db, lastRevealed, settledAt);
      if (r) out.push(r);
    }
    return out;
  })();
}
