import { describe, expect, it } from 'vitest';
import { Client, at, makeApp, useClockReset } from './helpers.js';

useClockReset();

describe('guest sessions', () => {
  it('first request creates a guest and sets a signed httpOnly lq_sid cookie', async () => {
    at('2026-12-14', '10:00:00.000');
    const { app, db } = await makeApp();
    const res = await app.inject({ method: 'GET', url: '/api/state' });
    const c = res.cookies.find((x) => x.name === 'lq_sid')!;
    expect(c).toBeTruthy();
    expect(c.httpOnly).toBe(true);
    expect(c.sameSite).toBe('Lax');
    expect(c.path).toBe('/');
    expect(c.maxAge).toBe(400 * 24 * 60 * 60);
    expect(c.value).toContain('.'); // signed
    const me = res.json().me;
    expect(me).toMatchObject({
      isGuest: true,
      coins: 0,
      coinsPending: true,
      streak: 0,
      avatar: { bg: 'lime', face: 'yellow', hat: 'none', eyes: 'dot' },
    });
    expect(me.displayName).toMatch(/^[A-Z][a-z]+[A-Z][a-z]+\d{2}$/);
    expect((db.prepare('SELECT COUNT(*) c FROM players').get() as any).c).toBe(1);
  });

  it('reuses the session on subsequent requests', async () => {
    const { app } = await makeApp();
    const c = new Client(app);
    const a = await c.me();
    const b = await c.me();
    expect(a.id).toBe(b.id);
  });

  it('a tampered cookie yields a fresh guest', async () => {
    const { app } = await makeApp();
    const c = new Client(app);
    const a = await c.me();
    c.cookie = c.cookie!.replace(/.$/, (x) => (x === 'A' ? 'B' : 'A'));
    const b = await c.me();
    expect(b.id).not.toBe(a.id);
  });

  it('health does not create guests', async () => {
    const { app, db } = await makeApp();
    const r = await app.inject({ method: 'GET', url: '/api/health' });
    expect(r.json()).toEqual({ ok: true });
    expect((db.prepare('SELECT COUNT(*) c FROM players').get() as any).c).toBe(0);
  });
});

describe('dev auth', () => {
  it('is disabled unless DEV_AUTH', async () => {
    const { app } = await makeApp({ devAuth: false });
    const r = await new Client(app).login('a@b.c');
    expect(r.status).toBe(404);
  });

  it('validates email', async () => {
    const { app } = await makeApp();
    expect((await new Client(app).post('/api/auth/dev', { name: 'x' })).status).toBe(400);
  });

  it('guest -> new account keeps the same player, coins stop being pending', async () => {
    at('2026-12-13', '10:00:00.000');
    const { app } = await makeApp();
    const c = new Client(app);
    const g = await c.me();
    await c.post('/api/pick', { number: 77 });
    at('2026-12-14', '10:00:00.000');
    const guestState = (await c.get('/api/state')).body;
    expect(guestState.me).toMatchObject({ coins: 1000, coinsPending: true });
    const r = await c.login('Ana@Example.com');
    expect(r.status).toBe(200);
    expect(r.body.me).toMatchObject({ id: g.id, displayName: g.displayName, isGuest: false, coins: 1000, coinsPending: false });
  });

  it('guest -> existing account merges picks and coins; same-round conflict keeps account pick', async () => {
    const { app, db } = await makeApp();
    // Account A: picks on 12th (wins alone) and on 14th
    const a = new Client(app);
    at('2026-12-12', '10:00:00.000');
    await a.login('a@x.com');
    const aMe = await a.me();
    await a.post('/api/pick', { number: 5 });

    // Guest G on another device: picks 13th, 14th
    const g = new Client(app);
    at('2026-12-13', '10:00:00.000');
    await g.post('/api/pick', { number: 3 });
    at('2026-12-14', '09:00:00.000');
    await a.post('/api/pick', { number: 10 });
    at('2026-12-14', '10:00:00.000');
    await g.post('/api/pick', { number: 20 });
    const gMe = await g.me();
    expect(gMe.coins).toBe(1000); // won the 13th as a guest

    const r = await g.login('a@x.com');
    expect(r.body.me.id).toBe(aMe.id);
    expect(r.body.me.coins).toBe(2000); // 12th + 13th wins
    expect(r.body.me.isGuest).toBe(false);

    // guest deleted, session points to A
    expect(db.prepare('SELECT 1 FROM players WHERE id = ?').get(gMe.id)).toBeUndefined();
    const s = (await g.get('/api/state')).body;
    expect(s.me.id).toBe(aMe.id);
    expect(s.myPick).toBe(10); // A's pick kept for the 14th
    expect(s.openRound.players).toBe(1); // G's 14th pick dropped
    const hist = (await g.get('/api/me/history')).body;
    expect(hist.map((h: any) => h.roundId)).toEqual(['2026-12-13', '2026-12-12']);
    // streak = max, lastPickRound = max
    const row = db.prepare('SELECT streak, last_pick_round FROM players WHERE id = ?').get(aMe.id) as any;
    expect(row.last_pick_round).toBe('2026-12-14');
  });

  it('merge conflict in an already-settled round keeps counts but drops guest rewards', async () => {
    const { app, db } = await makeApp();
    const a = new Client(app);
    const g = new Client(app);
    at('2026-12-13', '10:00:00.000');
    await a.login('acc@x.com');
    await a.post('/api/pick', { number: 4 });
    await g.post('/api/pick', { number: 2 });
    at('2026-12-14', '10:00:00.000');
    expect((await g.me()).coins).toBe(1000);
    const r = await g.login('acc@x.com');
    expect(r.body.me.coins).toBe(100); // A's tier-2 for number 4
    const res = (await a.get('/api/results/2026-12-13')).body;
    expect(res.players).toBe(2);
    expect(res.mine).toMatchObject({ number: 4, tier: 2 });
    expect(res.winner.number).toBe(2);
    expect((db.prepare('SELECT COUNT(*) c FROM picks WHERE player_id IS NULL').get() as any).c).toBe(1);
  });

  it('logout gives a fresh guest session', async () => {
    const { app } = await makeApp();
    const c = new Client(app);
    const acc = (await c.login('z@z.com')).body.me;
    const r = await c.post('/api/auth/logout');
    expect(r.status).toBe(200);
    expect(r.body.me.isGuest).toBe(true);
    expect(r.body.me.id).not.toBe(acc.id);
    expect((await c.me()).id).toBe(r.body.me.id);
    // logging back in returns to the account
    expect((await c.login('z@z.com')).body.me.id).toBe(acc.id);
  });
});

describe('google auth', () => {
  it('501 when not configured', async () => {
    const { app } = await makeApp({ googleClientId: '' });
    const r = await new Client(app).post('/api/auth/google', { credential: 'good:1' });
    expect(r.status).toBe(501);
    expect(r.body.error).toBe('google_not_configured');
  });

  it('verifies the credential and signs in', async () => {
    const { app } = await makeApp();
    const c = new Client(app);
    expect((await c.post('/api/auth/google', { credential: 'bad' })).status).toBe(401);
    const r = await c.post('/api/auth/google', { credential: 'good:sub123' });
    expect(r.status).toBe(200);
    expect(r.body.me.isGuest).toBe(false);
  });
});
