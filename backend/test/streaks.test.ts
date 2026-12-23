import { describe, expect, it } from 'vitest';
import { STREAK_MILESTONES, balance, createPlayer, displayStreak, getPlayer, recordPick } from '../src/game.js';
import { addDays, ist } from '../src/time.js';
import type { DB } from '../src/db.js';
import { Client, at, freshDb, get, makeApp, useClockReset } from './helpers.js';

useClockReset();
const START = '2026-01-01';

async function pickDays(db: DB, playerId: string, days: string[]) {
  const out = [];
  for (const d of days) out.push(await recordPick(db, playerId, d, 42, ist(d, '09:00:00.000')));
  return out;
}

describe('streaks', () => {
  it('consecutive rounds increment, a gap resets to 1', async () => {
    const db = await freshDb();
    const p = await createPlayer(db, new Date());
    const r = await pickDays(db, p.id, [START, addDays(START, 1), addDays(START, 2), addDays(START, 4), addDays(START, 5)]);
    expect(r.map((x) => x.streak)).toEqual([1, 2, 3, 1, 2]);
    expect(r.map((x) => x.streakBonus)).toEqual([0, 0, 3, 0, 0]);
  });

  it('pays milestone bonuses equal to the milestone and resets after 365', async () => {
    const db = await freshDb();
    const p = await createPlayer(db, new Date());
    const days = Array.from({ length: 367 }, (_, i) => addDays(START, i));
    const r = await pickDays(db, p.id, days);
    const bonuses = r.filter((x) => x.streakBonus > 0).map((x) => [x.streak, x.streakBonus]);
    expect(bonuses).toEqual(STREAK_MILESTONES.map((m) => [m, m]));
    expect(r[364].streak).toBe(365);
    expect(r[365].streak).toBe(1);
    expect(r[366].streak).toBe(2);
    const total = STREAK_MILESTONES.reduce((a, b) => a + b, 0);
    expect(await balance(db, p.id)).toBe(total);
    const tx = (await get(db, "SELECT COUNT(*) c FROM coin_tx WHERE reason = 'streak'")) as any;
    expect(tx.c).toBe(STREAK_MILESTONES.length);
  });

  it('displayed streak is 0 after a missed day', async () => {
    const db = await freshDb();
    const p = await createPlayer(db, new Date());
    await pickDays(db, p.id, ['2026-12-10', '2026-12-11']);
    const row = (await getPlayer(db, p.id))!;
    // open round 2026-12-12: last pick was previous round -> still shows 2
    expect(displayStreak(row, ist('2026-12-12', '10:00:00.000'))).toBe(2);
    // after reveal of 12th, open round is 13th; previous = 12th, not picked -> 0
    expect(displayStreak(row, ist('2026-12-12', '23:11:00.000'))).toBe(0);
    expect(displayStreak(row, ist('2026-12-13', '10:00:00.000'))).toBe(0);
    // picked in open round -> shows it
    expect(displayStreak(row, ist('2026-12-11', '10:00:00.000'))).toBe(2);
  });

  it('via API: streak in pick response and in state.me', async () => {
    const { app } = await makeApp();
    const c = new Client(app);
    at('2026-12-12', '10:00:00.000');
    expect((await c.post('/api/pick', { number: 1 })).body.streak).toBe(1);
    at('2026-12-13', '10:00:00.000');
    expect((await c.post('/api/pick', { number: 2 })).body.streak).toBe(2);
    at('2026-12-14', '10:00:00.000');
    const r = await c.post('/api/pick', { number: 3 });
    expect(r.body).toMatchObject({ streak: 3, streakBonus: 3 });
    expect((await c.get('/api/state')).body.me.streak).toBe(3);
    at('2026-12-16', '10:00:00.000');
    expect((await c.get('/api/state')).body.me.streak).toBe(0);
  });
});
