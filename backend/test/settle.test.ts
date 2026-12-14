import { describe, expect, it } from 'vitest';
import { balance } from '../src/game.js';
import { settleDue } from '../src/settle.js';
import { ist } from '../src/time.js';
import { fakePicks, openDb } from './helpers.js';

const R = '2026-12-14';
const AFTER = ist(R, '23:11:00.000');

function picksOf(db: ReturnType<typeof openDb>, ids: string[]) {
  return ids.map((id) => db.prepare('SELECT number, tier, coins, rank FROM picks WHERE player_id = ?').get(id) as any);
}

describe('settlement', () => {
  it('does not settle before reveal time', () => {
    const db = openDb(':memory:');
    fakePicks(db, R, [1, 2]);
    expect(settleDue(db, ist(R, '23:10:59.999'))).toEqual([]);
    expect(db.prepare('SELECT COUNT(*) c FROM rounds').get()).toEqual({ c: 0 });
    expect(settleDue(db, AFTER)).toHaveLength(1);
  });

  it('pays tier 1 / tier 2 (max 9) / tier 3', () => {
    const db = openDb(':memory:');
    // duplicates: 1,1 and 2,2,2 ; uniques: 3..15 (13 uniques)
    const numbers = [1, 1, 2, 2, 2, ...Array.from({ length: 13 }, (_, i) => i + 3)];
    const ids = fakePicks(db, R, numbers);
    settleDue(db, AFTER);
    const res = picksOf(db, ids);
    // duplicates get nothing
    for (const p of res.slice(0, 5)) expect(p).toMatchObject({ tier: null, coins: 0, rank: null });
    expect(res[5]).toEqual({ number: 3, tier: 1, coins: 1000, rank: 1 });
    for (let i = 6; i <= 14; i++) expect(res[i]).toMatchObject({ tier: 2, coins: 100, rank: i - 4 });
    for (let i = 15; i <= 17; i++) expect(res[i]).toMatchObject({ tier: 3, coins: 10 });
    expect(balance(db, ids[5])).toBe(1000);
    expect(balance(db, ids[6])).toBe(100);
    expect(balance(db, ids[17])).toBe(10);
    expect(balance(db, ids[0])).toBe(0);
    const round = db.prepare('SELECT * FROM rounds WHERE id = ?').get(R) as any;
    expect(round).toMatchObject({ players: 18, unique_count: 13, winning_number: 3 });
    const tx = db.prepare("SELECT reason, COUNT(*) c FROM coin_tx GROUP BY reason ORDER BY reason").all();
    expect(tx).toEqual([
      { reason: 'win_tier1', c: 1 },
      { reason: 'win_tier2', c: 9 },
      { reason: 'win_tier3', c: 3 },
    ]);
  });

  it('with few uniques only existing tiers are paid', () => {
    const db = openDb(':memory:');
    const ids = fakePicks(db, R, [5, 9, 9]);
    settleDue(db, AFTER);
    expect(picksOf(db, ids).map((p) => p.tier)).toEqual([1, null, null]);
  });

  it('no unique numbers -> no winner, no payouts', () => {
    const db = openDb(':memory:');
    const ids = fakePicks(db, R, [1, 1, 2, 2, 7, 7, 7]);
    settleDue(db, AFTER);
    const round = db.prepare('SELECT * FROM rounds WHERE id = ?').get(R) as any;
    expect(round.winning_number).toBeNull();
    expect(round.winner_pick_id).toBeNull();
    expect(round.unique_count).toBe(0);
    expect(db.prepare('SELECT COUNT(*) c FROM coin_tx').get()).toEqual({ c: 0 });
    for (const id of ids) expect(balance(db, id)).toBe(0);
  });

  it('exactly one player wins with any number', () => {
    const db = openDb(':memory:');
    const [id] = fakePicks(db, R, [123456]);
    settleDue(db, AFTER);
    expect(picksOf(db, [id])[0]).toEqual({ number: 123456, tier: 1, coins: 1000, rank: 1 });
  });

  it('ties (everyone on the same number) produce no winner', () => {
    const db = openDb(':memory:');
    fakePicks(db, R, [4, 4]);
    settleDue(db, AFTER);
    expect((db.prepare('SELECT winning_number FROM rounds').get() as any).winning_number).toBeNull();
  });

  it('lowest unique wins even when a crowded number is lower', () => {
    const db = openDb(':memory:');
    const ids = fakePicks(db, R, [1, 1, 1, 50, 2, 2, 30]);
    settleDue(db, AFTER);
    const res = picksOf(db, ids);
    expect(res[6]).toMatchObject({ number: 30, tier: 1 });
    expect(res[3]).toMatchObject({ number: 50, tier: 2, rank: 2 });
  });

  it('is idempotent', () => {
    const db = openDb(':memory:');
    const ids = fakePicks(db, R, [1, 2, 2]);
    expect(settleDue(db, AFTER)).toHaveLength(1);
    expect(settleDue(db, AFTER)).toHaveLength(0);
    expect(settleDue(db, new Date(AFTER.getTime() + 60_000))).toHaveLength(0);
    expect(balance(db, ids[0])).toBe(1000);
    expect(db.prepare('SELECT COUNT(*) c FROM coin_tx').get()).toEqual({ c: 1 });
  });

  it('settles several missed rounds at once, and never the open round', () => {
    const db = openDb(':memory:');
    fakePicks(db, '2026-12-12', [3]);
    fakePicks(db, '2026-12-13', [4]);
    fakePicks(db, R, [5]);
    fakePicks(db, '2026-12-15', [6]);
    const out = settleDue(db, AFTER);
    expect(out.map((o) => o.roundId)).toEqual(['2026-12-12', '2026-12-13', R]);
  });

  it('adds an empty row for a revealed round with no picks once history exists', () => {
    const db = openDb(':memory:');
    fakePicks(db, '2026-12-12', [3]);
    settleDue(db, AFTER);
    const ids = (db.prepare('SELECT id, players FROM rounds ORDER BY id').all() as any[]);
    expect(ids).toEqual([
      { id: '2026-12-12', players: 1 },
      { id: R, players: 0 },
    ]);
  });

  it('empty database settles nothing', () => {
    const db = openDb(':memory:');
    expect(settleDue(db, AFTER)).toEqual([]);
  });
});
