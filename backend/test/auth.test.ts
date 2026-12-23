import { describe, expect, it } from 'vitest';
import crypto from 'node:crypto';
import { buildApp, parseCorsOrigins } from '../src/app.js';
import { Client, at, get, makeApp, rows, useClockReset } from './helpers.js';

useClockReset();

describe('guest sessions (bearer tokens)', () => {
  it('first request creates a guest and returns a new token in X-Session-Token', async () => {
    at('2026-12-14', '10:00:00.000');
    const { app, db } = await makeApp();
    const res = await app.inject({ method: 'GET', url: '/api/state' });
    const token = res.headers['x-session-token'] as string;
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/); // 32 random bytes, base64url
    expect(Buffer.from(token, 'base64url')).toHaveLength(32);
    expect(res.headers['set-cookie']).toBeUndefined(); // no cookies any more
    const me = res.json().me;
    expect(me).toMatchObject({
      isGuest: true,
      coins: 0,
      coinsPending: true,
      streak: 0,
      avatar: { bg: 'lime', face: 'yellow', hat: 'none', eyes: 'dot' },
    });
    expect(me.displayName).toMatch(/^[A-Z][a-z]+[A-Z][a-z]+\d{2}$/);
    expect(((await get(db, 'SELECT COUNT(*) c FROM players')) as any).c).toBe(1);
  });

  it('reuses the session on subsequent requests (valid token -> same player, no new token)', async () => {
    const { app, db } = await makeApp();
    const c = new Client(app);
    const a = await c.me();
    const r = await c.get('/api/me');
    expect(r.body.id).toBe(a.id);
    expect(r.res.headers['x-session-token']).toBeUndefined();
    expect(((await get(db, 'SELECT COUNT(*) c FROM players')) as any).c).toBe(1);
  });

  it('a tampered / unknown token yields a fresh guest and a new token', async () => {
    const { app } = await makeApp();
    const c = new Client(app);
    const a = await c.me();
    const old = c.token!;
    c.token = old.replace(/^./, (x) => (x === 'A' ? 'B' : 'A'));
    const r = await c.get('/api/me');
    expect(r.body.id).not.toBe(a.id);
    expect(r.res.headers['x-session-token']).toBeTruthy();
    expect(r.res.headers['x-session-token']).not.toBe(old);
  });

  it('malformed Authorization headers yield a fresh guest', async () => {
    const { app } = await makeApp();
    const c = new Client(app);
    const a = await c.me();
    for (const authorization of [`Basic ${c.token}`, 'Bearer', 'Bearer short', `Bearer ${c.token}x`, c.token!]) {
      const r = await app.inject({ method: 'GET', url: '/api/me', headers: { authorization } });
      expect(r.json().id, authorization).not.toBe(a.id);
      expect(r.headers['x-session-token'], authorization).toBeTruthy();
    }
    // scheme is case-insensitive
    const ok = await app.inject({ method: 'GET', url: '/api/me', headers: { authorization: `bearer ${c.token}` } });
    expect(ok.json().id).toBe(a.id);
  });

  it('stores only the SHA-256 hash of the token', async () => {
    const { app, db } = await makeApp();
    const c = new Client(app);
    await c.me();
    const sessions = await rows(db, 'SELECT * FROM sessions');
    expect(sessions).toHaveLength(1);
    const hash = crypto.createHash('sha256').update(c.token!).digest('hex');
    expect(sessions[0].token_hash).toBe(hash);
    expect(JSON.stringify(sessions)).not.toContain(c.token!);
  });

  it('health does not create guests or tokens', async () => {
    const { app, db } = await makeApp();
    const r = await app.inject({ method: 'GET', url: '/api/health' });
    expect(r.json()).toEqual({ ok: true, db: true });
    expect(r.headers['x-session-token']).toBeUndefined();
    expect(((await get(db, 'SELECT COUNT(*) c FROM players')) as any).c).toBe(0);
  });

  it('health reports 503 when the database is unreachable', async () => {
    const { app, db } = await makeApp();
    const broken = { ...db, query: async () => Promise.reject(new Error('down')) };
    const app2 = await buildApp({ db: broken as any, rateLimit: false });
    const r = await app2.inject({ method: 'GET', url: '/api/health' });
    expect(r.statusCode).toBe(503);
    expect(r.json()).toEqual({ ok: false, db: false });
    await app.close();
  });
});

describe('CORS', () => {
  const ORIGINS = 'https://shauryagoyal04.github.io/LowQue/, https://lowque.in';

  it('preflight from an allowed origin allows Authorization and exposes X-Session-Token', async () => {
    const { app, db } = await makeApp({ corsOrigin: ORIGINS });
    for (const origin of ['https://shauryagoyal04.github.io', 'https://lowque.in']) {
      const r = await app.inject({
        method: 'OPTIONS',
        url: '/api/pick',
        headers: { origin, 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization,content-type' },
      });
      expect(r.statusCode).toBe(204);
      expect(r.headers['access-control-allow-origin']).toBe(origin);
      expect(String(r.headers['access-control-allow-headers']).toLowerCase()).toContain('authorization');
      expect(String(r.headers['access-control-allow-headers']).toLowerCase()).toContain('content-type');
      expect(String(r.headers['access-control-allow-methods'])).toContain('POST');
      expect(r.headers['access-control-allow-credentials']).toBeUndefined();
    }
    // preflights never create guests
    expect(((await get(db, 'SELECT COUNT(*) c FROM players')) as any).c).toBe(0);
    const g = await app.inject({ method: 'GET', url: '/api/state', headers: { origin: 'https://lowque.in' } });
    expect(g.headers['access-control-allow-origin']).toBe('https://lowque.in');
    expect(String(g.headers['access-control-expose-headers'])).toContain('X-Session-Token');
    expect(g.headers['x-session-token']).toBeTruthy();
  });

  it('a disallowed origin gets no CORS headers', async () => {
    const { app } = await makeApp({ corsOrigin: ORIGINS });
    const pre = await app.inject({
      method: 'OPTIONS',
      url: '/api/pick',
      headers: { origin: 'https://evil.example', 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization' },
    });
    expect(pre.headers['access-control-allow-origin']).toBeUndefined();
    expect(pre.headers['access-control-expose-headers']).toBeUndefined();
    const g = await app.inject({ method: 'GET', url: '/api/state', headers: { origin: 'https://evil.example' } });
    expect(g.headers['access-control-allow-origin']).toBeUndefined();
    expect(g.headers['access-control-expose-headers']).toBeUndefined();
  });

  it('parses the CORS_ORIGIN allow-list', () => {
    expect(parseCorsOrigins(' https://a.github.io/LowQue/ ,https://lowque.in/,,http://localhost:5173')).toEqual([
      'https://a.github.io',
      'https://lowque.in',
      'http://localhost:5173',
    ]);
    expect(parseCorsOrigins('')).toEqual([]);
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
    expect((await get(db, 'SELECT 1 FROM players WHERE id = ?', gMe.id))).toBeUndefined();
    const s = (await g.get('/api/state')).body;
    expect(s.me.id).toBe(aMe.id);
    expect(s.myPick).toBe(10); // A's pick kept for the 14th
    expect(s.openRound.players).toBe(1); // G's 14th pick dropped
    const hist = (await g.get('/api/me/history')).body;
    expect(hist.map((h: any) => h.roundId)).toEqual(['2026-12-13', '2026-12-12']);
    // streak = max, lastPickRound = max
    const row = (await get(db, 'SELECT streak, last_pick_round FROM players WHERE id = ?', aMe.id)) as any;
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
    expect(((await get(db, 'SELECT COUNT(*) c FROM picks WHERE player_id IS NULL')) as any).c).toBe(1);
  });

  it('sign-in returns the session token in body and X-Session-Token; the token keeps working', async () => {
    const { app } = await makeApp();
    const c = new Client(app);
    await c.me();
    const before = c.token;
    const r = await c.login('tok@x.com');
    expect(r.body.token).toBe(before);
    expect(r.res.headers['x-session-token']).toBe(r.body.token);
    const me = await c.me();
    expect(me).toMatchObject({ id: r.body.me.id, isGuest: false });
    const g = await c.post('/api/auth/google', { credential: 'good:sub-tok' });
    expect(g.body.token).toBe(before);
    expect(g.res.headers['x-session-token']).toBe(before);
  });

  it('merge into an existing account: same token now points at the account', async () => {
    const { app } = await makeApp();
    const a = new Client(app);
    const acc = (await a.login('m@x.com')).body.me;
    const g = new Client(app);
    await g.me();
    const r = await g.login('m@x.com');
    expect(r.body.me.id).toBe(acc.id);
    expect(r.res.headers['x-session-token']).toBe(g.token);
    expect((await g.me()).id).toBe(acc.id);
    expect((await a.me()).id).toBe(acc.id); // the other device stays signed in
  });

  it('logout gives a fresh guest session', async () => {
    const { app } = await makeApp();
    const c = new Client(app);
    const acc = (await c.login('z@z.com')).body.me;
    const oldToken = c.token;
    const r = await c.post('/api/auth/logout');
    expect(r.status).toBe(200);
    expect(r.body.me.isGuest).toBe(true);
    expect(r.body.me.id).not.toBe(acc.id);
    expect(r.body.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(r.body.token).not.toBe(oldToken);
    expect(r.res.headers['x-session-token']).toBe(r.body.token);
    // the old token is dead: using it gives yet another guest
    const stale = await app.inject({ method: 'GET', url: '/api/me', headers: { authorization: `Bearer ${oldToken}` } });
    expect(stale.json().id).not.toBe(acc.id);
    expect(stale.headers['x-session-token']).toBeTruthy();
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
