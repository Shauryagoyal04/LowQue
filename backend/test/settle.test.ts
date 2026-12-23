import { describe, expect, it } from 'vitest';
import { balance } from '../src/game.js';
import { settleDue } from '../src/settle.js';
import { ist } from '../src/time.js';
import type { DB } from '../src/db.js';
import { fakePicks, freshDb, get, rows } from './helpers.js';

const R = '2026-12-14';
const AFTER = ist(R, '23:11:00.000');

async function picksOf(db: DB, ids: string[]) {
  const out: any[] = [];
  for (const id of ids) out.push(await get(db, 'SELECT number, tier, coins, rank FROM picks WHERE player_id = ?', id));
  return out;
}

describe('settlement', () => {
  it('does not settle before reveal time', async () => {
    const db = await freshDb();
    await fakePicks(db, R, [1, 2]);
    expect(await settleDue(db, ist(R, '23:10:59.999'))).toEqual([]);
    expect((await get(db, 'SELECT COUNT(*) c FROM rounds'))).toEqual({ c: 0 });
    expect(await settleDue(db, AFTER)).toHaveLength(1);
  });

  it('pays tier 1 / tier 2 (max 9) / tier 3', async () => {
    const db = await freshDb();
    // duplicates: 1,1 and 2,2,2 ; uniques: 3..15 (13 uniques)
    const numbers = [1, 1, 2, 2, 2, ...Array.from({ length: 13 }, (_, i) => i + 3)];
    const ids = await fakePicks(db, R, numbers);
    await settleDue(db, AFTER);
    const res = await picksOf(db, ids);
    // duplicates get nothing
    for (const p of res.slice(0, 5)) expect(p).toMatchObject({ tier: null, coins: 0, rank: null });
    expect(res[5]).toEqual({ number: 3, tier: 1, coins: 1000, rank: 1 });
    for (let i = 6; i <= 14; i++) expect(res[i]).toMatchObject({ tier: 2, coins: 100, rank: i - 4 });
    for (let i = 15; i <= 17; i++) expect(res[i]).toMatchObject({ tier: 3, coins: 10 });
    expect(await balance(db, ids[5])).toBe(1000);
    expect(await balance(db, ids[6])).toBe(100);
    expect(await balance(db, ids[17])).toBe(10);
    expect(await balance(db, ids[0])).toBe(0);
    const round = (await get(db, 'SELECT * FROM rounds WHERE id = ?', R)) as any;
    expect(round).toMatchObject({ players: 18, unique_count: 13, winning_number: 3 });
    const tx = (await rows(db, "SELECT reason, COUNT(*) c FROM coin_tx GROUP BY reason ORDER BY reason"));
    expect(tx).toEqual([
      { reason: 'win_tier1', c: 1 },
      { reason: 'win_tier2', c: 9 },
      { reason: 'win_tier3', c: 3 },
    ]);
  });

  it('with few uniques only existing tiers are paid', async () => {
    const db = await freshDb();
    const ids = await fakePicks(db, R, [5, 9, 9]);
    await settleDue(db, AFTER);
    expect((await picksOf(db, ids)).map((p) => p.tier)).toEqual([1, null, null]);
  });

  it('no unique numbers -> no winner, no payouts', async () => {
    const db = await freshDb();
    const ids = await fakePicks(db, R, [1, 1, 2, 2, 7, 7, 7]);
    await settleDue(db, AFTER);
    const round = (await get(db, 'SELECT * FROM rounds WHERE id = ?', R)) as any;
    expect(round.winning_number).toBeNull();
    expect(round.winner_pick_id).toBeNull();
    expect(round.unique_count).toBe(0);
    expect((await get(db, 'SELECT COUNT(*) c FROM coin_tx'))).toEqual({ c: 0 });
    for (const id of ids) expect(await balance(db, id)).toBe(0);
  });

  it('exactly one player wins with any number', async () => {
    const db = await freshDb();
    const [id] = await fakePicks(db, R, [123456]);
    await settleDue(db, AFTER);
    expect((await picksOf(db, [id]))[0]).toEqual({ number: 123456, tier: 1, coins: 1000, rank: 1 });
  });

  it('ties (everyone on the same number) produce no winner', async () => {
    const db = await freshDb();
    await fakePicks(db, R, [4, 4]);
    await settleDue(db, AFTER);
    expect(((await get(db, 'SELECT winning_number FROM rounds')) as any).winning_number).toBeNull();
  });

  it('lowest unique wins even when a crowded number is lower', async () => {
    const db = await freshDb();
    const ids = await fakePicks(db, R, [1, 1, 1, 50, 2, 2, 30]);
    await settleDue(db, AFTER);
    const res = await picksOf(db, ids);
    expect(res[6]).toMatchObject({ number: 30, tier: 1 });
    expect(res[3]).toMatchObject({ number: 50, tier: 2, rank: 2 });
  });

  it('is idempotent', async () => {
    const db = await freshDb();
    const ids = await fakePicks(db, R, [1, 2, 2]);
    expect(await settleDue(db, AFTER)).toHaveLength(1);
    expect(await settleDue(db, AFTER)).toHaveLength(0);
    expect(await settleDue(db, new Date(AFTER.getTime() + 60_000))).toHaveLength(0);
    expect(await balance(db, ids[0])).toBe(1000);
    expect((await get(db, 'SELECT COUNT(*) c FROM coin_tx'))).toEqual({ c: 1 });
  });

  it('settles several missed rounds at once, and never the open round', async () => {
    const db = await freshDb();
    await fakePicks(db, '2026-12-12', [3]);
    await fakePicks(db, '2026-12-13', [4]);
    await fakePicks(db, R, [5]);
    await fakePicks(db, '2026-12-15', [6]);
    const out = await settleDue(db, AFTER);
    expect(out.map((o) => o.roundId)).toEqual(['2026-12-12', '2026-12-13', R]);
  });

  it('adds an empty row for a revealed round with no picks once history exists', async () => {
    const db = await freshDb();
    await fakePicks(db, '2026-12-12', [3]);
    await settleDue(db, AFTER);
    const ids = ((await rows(db, 'SELECT id, players FROM rounds ORDER BY id')) as any[]);
    expect(ids).toEqual([
      { id: '2026-12-12', players: 1 },
      { id: R, players: 0 },
    ]);
  });

  it('empty database settles nothing', async () => {
    const db = await freshDb();
    expect(await settleDue(db, AFTER)).toEqual([]);
  });
});
