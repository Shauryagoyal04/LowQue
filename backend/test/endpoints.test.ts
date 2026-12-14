import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { seed } from '../src/seed.js';
import { ist } from '../src/time.js';
import { Client, at, fakePicks, makeApp, openDb, useClockReset } from './helpers.js';

useClockReset();

describe('GET /api/state', () => {
  it('has the documented shape during open phase', async () => {
    at('2026-12-14', '10:00:00.000');
    const { app } = await makeApp();
    const s = (await new Client(app).get('/api/state')).body;
    expect(s).toEqual({
      now: '2026-12-14T04:30:00.000Z',
      phase: 'open',
      defaultView: 'pick',
      openRound: { id: '2026-12-14', closesAt: '2026-12-14T17:30:00.000Z', revealAt: '2026-12-14T17:41:00.000Z', players: 0 },
      lastRoundId: null,
      myPick: null,
      me: expect.objectContaining({ isGuest: true, coins: 0, coinsPending: true, streak: 0 }),
      banner: null,
    });
    expect(Object.keys(s.me).sort()).toEqual(['avatar', 'coins', 'coinsPending', 'displayName', 'id', 'isGuest', 'streak']);
  });

  it('closed phase -> countdown for the closing round; after 23:11 -> results + tomorrow', async () => {
    const { app } = await makeApp();
    const c = new Client(app);
    at('2026-12-14', '10:00:00.000');
    await c.post('/api/pick', { number: 9 });
    at('2026-12-14', '23:05:00.000');
    let s = (await c.get('/api/state')).body;
    expect(s).toMatchObject({ phase: 'closed', defaultView: 'countdown', myPick: 9, openRound: { id: '2026-12-14', players: 1 } });
    at('2026-12-14', '23:11:00.000');
    s = (await c.get('/api/state')).body;
    expect(s).toMatchObject({ phase: 'open', defaultView: 'results', myPick: null, lastRoundId: '2026-12-14', openRound: { id: '2026-12-15' } });
    expect(s.me.coins).toBe(1000);
  });
});

describe('results', () => {
  async function played() {
    const { app, db } = await makeApp();
    const me = new Client(app);
    at('2026-12-13', '10:00:00.000');
    // crowd: 1 x3, 2 x2, 4 unique, 6 unique, 60, 70 (over50), my 2
    fakePicks(db, '2026-12-13', [1, 1, 1, 2, 4, 6, 60, 70, 70]);
    await me.post('/api/pick', { number: '2' });
    return { app, db, me };
  }

  it('404 not_revealed for future, closed and invalid rounds', async () => {
    const { me } = await played();
    for (const id of ['2026-12-13', '2026-12-20', 'garbage', '2026-13-01']) {
      const r = await me.get(`/api/results/${id}`);
      expect(r.status, id).toBe(404);
      expect(r.body.error).toBe('not_revealed');
    }
    at('2026-12-13', '23:10:59.000');
    expect((await me.get('/api/results/2026-12-13')).status).toBe(404);
    expect((await me.get('/api/results/latest')).status).toBe(404);
  });

  it('has the documented shape after reveal', async () => {
    const { me } = await played();
    at('2026-12-13', '23:11:00.000');
    const r = await me.get('/api/results/2026-12-13');
    expect(r.status).toBe(200);
    const b = r.body;
    expect(Object.keys(b).sort()).toEqual(['histogram', 'mine', 'over50', 'paid', 'players', 'roundId', 'uniqueCount', 'winner'].sort());
    expect(b.roundId).toBe('2026-12-13');
    expect(b.players).toBe(10);
    expect(b.histogram).toHaveLength(50);
    expect(b.histogram[0]).toEqual({ n: 1, count: 3 });
    expect(b.histogram[1]).toEqual({ n: 2, count: 2 });
    expect(b.histogram[49]).toEqual({ n: 50, count: 0 });
    expect(b.over50).toBe(3);
    expect(b.uniqueCount).toBe(3); // 4, 6, 60
    expect(b.winner).toMatchObject({ number: 4, message: null, avatar: expect.any(Object), displayName: expect.any(String) });
    expect(b.paid.map((p: any) => [p.number, p.tier, p.coins])).toEqual([
      [6, 2, 100],
      [60, 2, 100],
    ]);
    expect(b.paid[0]).toHaveProperty('displayName');
    expect(b.paid[0]).toHaveProperty('avatar');
    expect(b.mine).toEqual({ number: 2, count: 2, tier: null, coins: 0, streak: 1 });
    const latest = await me.get('/api/results/latest');
    expect(latest.body).toEqual(b);
  });

  it('mine is null when the viewer did not play', async () => {
    const { app } = await played();
    at('2026-12-14', '01:00:00.000');
    const r = await new Client(app).get('/api/results/latest');
    expect(r.body.mine).toBeNull();
  });

  it('history lists revealed picks newest first', async () => {
    const { me } = await played();
    at('2026-12-14', '10:00:00.000');
    await me.post('/api/pick', { number: 8 });
    const h = (await me.get('/api/me/history')).body;
    expect(h).toEqual([{ roundId: '2026-12-13', number: 2, count: 2, tier: null, coins: 0 }]);
  });
});

describe('GET /api/stats', () => {
  it('has the documented shape with no data', async () => {
    at('2026-12-14', '10:00:00.000');
    const { app } = await makeApp();
    const s = (await new Client(app).get('/api/stats')).body;
    expect(s.mostCrowded).toBeNull();
    expect(s.recordLow).toBeNull();
    expect(s.luckiest).toBeNull();
    expect(s.cursed).toBeNull();
    expect(s.heatmap).toHaveLength(100);
    expect(s.recentWinners).toEqual([]);
    expect(s.hallOfFame).toEqual([]);
    expect(s.me).toEqual({ played: 0, wins: 0, bestFinish: null, bestStreak: 0, coinsEarned: 0, uniqueCount: 0, favouriteRange: null });
  });

  it('computes records', async () => {
    const { app, db } = await makeApp();
    const me = new Client(app);
    at('2026-12-11', '10:00:00.000');
    fakePicks(db, '2026-12-11', [1, 1, 5, 13, 13]); // winner 5
    await me.post('/api/pick', { number: 12 }); // rank 2
    at('2026-12-12', '10:00:00.000');
    fakePicks(db, '2026-12-12', [1, 1, 2, 2, 13]); // winner 13? no, me 3 wins
    await me.post('/api/pick', { number: 3 });
    at('2026-12-13', '10:00:00.000');
    fakePicks(db, '2026-12-13', [1, 1, 1, 3]); // winner 3
    at('2026-12-14', '10:00:00.000');
    fakePicks(db, '2026-12-14', [2]); // open round: must not leak into stats
    const s = (await me.get('/api/stats')).body;
    expect(s.mostCrowded).toEqual({ number: 1, count: 3, roundId: '2026-12-13' });
    expect(s.recordLow).toEqual({ number: 3, roundId: '2026-12-12' });
    expect(s.luckiest).toEqual({ number: 3, wins: 2 });
    expect(s.cursed).toEqual({ number: 1, picks: 7 });
    expect(s.heatmap[0]).toEqual({ n: 1, count: 7 });
    expect(s.heatmap[1]).toEqual({ n: 2, count: 2 });
    expect(s.recentWinners).toEqual([
      { roundId: '2026-12-11', number: 5 },
      { roundId: '2026-12-12', number: 3 },
      { roundId: '2026-12-13', number: 3 },
    ]);
    expect(s.hallOfFame.map((h: any) => [h.roundId, h.number])).toEqual([
      ['2026-12-13', 3],
      ['2026-12-12', 3],
      ['2026-12-11', 5],
    ]);
    expect(s.hallOfFame[1].displayName).toBe((await me.me()).displayName);
    expect(s.me).toEqual({ played: 2, wins: 1, bestFinish: 1, bestStreak: 2, coinsEarned: 1100, uniqueCount: 2, favouriteRange: '1-10' });
  });
});

describe('misc', () => {
  it('unknown endpoints return error shape', async () => {
    const { app } = await makeApp();
    const r = await new Client(app).get('/api/nope');
    expect(r.status).toBe(404);
    expect(r.body).toEqual({ error: 'not_found', message: expect.any(String) });
  });

  it('rate limits POSTs at 60/min per IP when enabled', async () => {
    at('2026-12-14', '10:00:00.000');
    const { app } = await makeApp({ rateLimit: true });
    const c = new Client(app);
    let last;
    for (let i = 0; i < 61; i++) last = await c.post('/api/auth/logout');
    expect(last!.status).toBe(429);
    expect(last!.body.error).toBe('rate_limited');
    expect((await c.get('/api/state')).status).toBe(200);
    await app.close();
  });

  it('rate limiting is off by default under NODE_ENV=test', async () => {
    const db = openDb(':memory:');
    const app = await buildApp({ db, sessionSecret: 's'.repeat(32) });
    for (let i = 0; i < 65; i++) {
      const r = await app.inject({ method: 'POST', url: '/api/auth/logout' });
      expect(r.statusCode).toBe(200);
    }
  });

  it('seed creates 14 revealed rounds incl. one with no winner', async () => {
    const t = ist('2026-12-14', '15:00:00.000');
    at('2026-12-14', '15:00:00.000');
    const db = openDb(':memory:');
    const res = seed(db, t);
    expect(res.players).toBe(40);
    expect(res.rounds).toHaveLength(14);
    const rounds = db.prepare('SELECT * FROM rounds ORDER BY id').all() as any[];
    expect(rounds).toHaveLength(14);
    expect(rounds.at(-1).id).toBe('2026-12-13');
    expect(rounds.filter((r) => r.winning_number === null)).toHaveLength(1);
    expect(rounds.every((r) => r.players > 10)).toBe(true);
    // re-runnable
    seed(db, t);
    expect((db.prepare('SELECT COUNT(*) c FROM rounds').get() as any).c).toBe(14);
    expect((db.prepare('SELECT COUNT(*) c FROM players').get() as any).c).toBe(40);
    const app = await buildApp({ db, sessionSecret: 's'.repeat(32) });
    const r = await app.inject({ method: 'GET', url: '/api/results/latest' });
    expect(r.statusCode).toBe(200);
    expect(r.json().roundId).toBe('2026-12-13');
    const st = await app.inject({ method: 'GET', url: '/api/state' });
    expect(st.json().banner).toMatchObject({ roundId: '2026-12-13', message: 'first try, no notes' });
    expect(st.json().openRound.players).toBe(18);
  });
});
