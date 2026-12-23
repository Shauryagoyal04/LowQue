// Contract test: asserts the exact JSON key sets of every endpoint against SPEC.md section 7
// (plus the documented extras in backend/README.md), so any drift between backend and frontend
// is caught here first.
import { describe, expect, it } from 'vitest';
import { seed } from '../src/seed.js';
import { ADMIN, Client, at, fakePicks, makeApp, run, useClockReset } from './helpers.js';

useClockReset();

const keys = (o: unknown) => Object.keys(o as object).sort();
const sorted = (...k: string[]) => [...k].sort();

const ME_KEYS = sorted('id', 'displayName', 'isGuest', 'avatar', 'coins', 'coinsPending', 'streak');
const AVATAR_KEYS = sorted('bg', 'face', 'hat', 'eyes');
const ERROR_KEYS = sorted('error', 'message');

function expectMe(me: any) {
  expect(keys(me)).toEqual(ME_KEYS);
  expect(keys(me.avatar)).toEqual(AVATAR_KEYS);
  expect(typeof me.id).toBe('string');
  expect(typeof me.displayName).toBe('string');
  expect(typeof me.isGuest).toBe('boolean');
  expect(typeof me.coins).toBe('number');
  expect(typeof me.coinsPending).toBe('boolean');
  expect(typeof me.streak).toBe('number');
}

function expectError(r: { status: number; body: any }, status: number, code: string) {
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  expect(keys(r.body)).toEqual(ERROR_KEYS);
  expect(r.body.error).toBe(code);
  expect(typeof r.body.message).toBe('string');
}

async function seeded(time = '15:30:00.000') {
  at('2026-12-14', time);
  const { app, db } = await makeApp();
  await seed(db, new Date(Date.parse(`2026-12-14T${time}+05:30`)));
  return { app, db, c: new Client(app) };
}

describe('contract: SPEC section 7 key sets', () => {
  it('GET /api/health', async () => {
    const { app } = await makeApp();
    const r = await new Client(app).get('/api/health');
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ ok: true, db: true });
    expect(r.res.headers['x-session-token']).toBeUndefined();
  });

  it('GET /api/state with a winner banner', async () => {
    const { c } = await seeded();
    const r = await c.get('/api/state');
    expect(r.status).toBe(200);
    const s = r.body;
    expect(keys(s)).toEqual(sorted('now', 'phase', 'defaultView', 'openRound', 'lastRoundId', 'myPick', 'me', 'banner'));
    expect(keys(s.openRound)).toEqual(sorted('id', 'closesAt', 'revealAt', 'players'));
    expectMe(s.me);
    expect(s.phase).toBe('open');
    expect(s.defaultView).toBe('pick');
    expect(s.myPick).toBeNull();
    expect(s.lastRoundId).toBe('2026-12-13');
    expect(keys(s.banner)).toEqual(sorted('roundId', 'winningNumber', 'player', 'message', 'hidden'));
    expect(keys(s.banner.player)).toEqual(sorted('displayName', 'avatar'));
    expect(keys(s.banner.player.avatar)).toEqual(AVATAR_KEYS);
    expect(s.banner.hidden).toBe(false);
    expect(typeof s.banner.winningNumber).toBe('number');
  });

  it('GET /api/state: no-winner banner, null banner, myPick number', async () => {
    at('2026-12-14', '10:00:00.000');
    const { app, db } = await makeApp();
    const c = new Client(app);
    let s = (await c.get('/api/state')).body;
    expect(s.banner).toBeNull();
    expect(s.lastRoundId).toBeNull();

    await fakePicks(db, '2026-12-13', [3, 3]);
    s = (await c.get('/api/state')).body;
    expect(s.banner).toEqual({ roundId: '2026-12-13', noWinner: true });

    await c.post('/api/pick', { number: '14' });
    s = (await c.get('/api/state')).body;
    expect(s.myPick).toBe(14);
  });

  it('GET /api/state: hidden banner keeps the shape, message null', async () => {
    const { c } = await seeded();
    const admin = await c.post('/api/admin/banner/hide', { roundId: '2026-12-13', what: 'banner' }, { 'x-admin-token': ADMIN });
    expect(admin.status).toBe(200);
    expect(admin.body).toEqual({ ok: true });
    const b = (await c.get('/api/state')).body.banner;
    expect(keys(b)).toEqual(sorted('roundId', 'winningNumber', 'player', 'message', 'hidden'));
    expect(b.hidden).toBe(true);
    expect(b.message).toBeNull();
  });

  it('POST /api/pick (201) and errors', async () => {
    const { app, c } = await seeded();
    const r = await c.post('/api/pick', { number: '14' });
    expect(r.status).toBe(201);
    expect(keys(r.body)).toEqual(sorted('roundId', 'number', 'streak', 'streakBonus'));
    expect(r.body).toMatchObject({ roundId: '2026-12-14', number: 14, streak: 1, streakBonus: 0 });
    expectError(await c.post('/api/pick', { number: '15' }), 409, 'already_picked');
    expectError(await new Client(app).post('/api/pick', { number: '0' }), 400, 'invalid_number');
  });

  it('GET /api/results/latest and /:roundId', async () => {
    const { c, db } = await seeded();
    // make sure "mine" is present for this viewer in the latest round
    const me = await c.me();
    (await run(db, "UPDATE picks SET player_id = ? WHERE id = (SELECT MAX(id) FROM picks WHERE round_id = '2026-12-13')", me.id));
    for (const url of ['/api/results/latest', '/api/results/2026-12-13']) {
      const r = await c.get(url);
      expect(r.status).toBe(200);
      const x = r.body;
      expect(keys(x)).toEqual(sorted('roundId', 'players', 'winner', 'histogram', 'over50', 'paid', 'uniqueCount', 'mine'));
      expect(keys(x.winner)).toEqual(sorted('number', 'displayName', 'avatar', 'message'));
      expect(keys(x.winner.avatar)).toEqual(AVATAR_KEYS);
      expect(x.histogram).toHaveLength(50);
      x.histogram.forEach((h: any, i: number) => {
        expect(keys(h)).toEqual(['count', 'n']);
        expect(h.n).toBe(i + 1);
      });
      expect(x.paid.length).toBeGreaterThan(0);
      for (const p of x.paid) {
        expect(keys(p)).toEqual(sorted('number', 'displayName', 'avatar', 'tier', 'coins'));
        expect(p.tier).toBe(2);
      }
      expect(keys(x.mine)).toEqual(sorted('number', 'count', 'tier', 'coins', 'streak'));
    }
    expectError(await c.get('/api/results/2026-12-14'), 404, 'not_revealed');
  });

  it('GET /api/results for a no-winner round has winner null', async () => {
    const { c } = await seeded();
    const winners = (await c.get('/api/stats')).body.recentWinners as { roundId: string; number: number | null }[];
    const none = winners.find((w) => w.number === null)!;
    const r = await c.get(`/api/results/${none.roundId}`);
    expect(r.body.winner).toBeNull();
    expect(r.body.mine).toBeNull();
  });

  it('GET /api/stats', async () => {
    const { c } = await seeded();
    const s = (await c.get('/api/stats')).body;
    expect(keys(s)).toEqual(sorted('mostCrowded', 'recordLow', 'luckiest', 'cursed', 'heatmap', 'recentWinners', 'hallOfFame', 'me'));
    expect(keys(s.mostCrowded)).toEqual(sorted('number', 'count', 'roundId'));
    expect(keys(s.recordLow)).toEqual(sorted('number', 'roundId'));
    expect(keys(s.luckiest)).toEqual(sorted('number', 'wins'));
    expect(keys(s.cursed)).toEqual(sorted('number', 'picks'));
    expect(s.heatmap).toHaveLength(100);
    expect(keys(s.heatmap[0])).toEqual(['count', 'n']);
    expect(s.recentWinners).toHaveLength(14);
    for (const w of s.recentWinners) expect(keys(w)).toEqual(['number', 'roundId']);
    expect(s.hallOfFame.length).toBeGreaterThan(0);
    expect(s.hallOfFame.length).toBeLessThanOrEqual(10);
    for (const h of s.hallOfFame) {
      expect(keys(h)).toEqual(sorted('roundId', 'number', 'displayName', 'avatar'));
      expect(keys(h.avatar)).toEqual(AVATAR_KEYS);
    }
    expect(keys(s.me)).toEqual(sorted('played', 'wins', 'bestFinish', 'bestStreak', 'coinsEarned', 'uniqueCount', 'favouriteRange'));
  });

  it('GET /api/stats on an empty DB: nulls', async () => {
    at('2026-12-14', '10:00:00.000');
    const { app } = await makeApp();
    const s = (await new Client(app).get('/api/stats')).body;
    expect(s).toMatchObject({ mostCrowded: null, recordLow: null, luckiest: null, cursed: null, recentWinners: [], hallOfFame: [] });
    expect(s.me).toEqual({ played: 0, wins: 0, bestFinish: null, bestStreak: 0, coinsEarned: 0, uniqueCount: 0, favouriteRange: null });
  });

  it('/api/me family returns the bare me object; /api/auth/* returns { me, token }', async () => {
    const { c } = await seeded();
    expectMe((await c.get('/api/me')).body);
    expectMe((await c.patch('/api/me', { displayName: 'ContractKid' })).body);
    expectMe((await c.put('/api/me/avatar', { bg: 'pale', face: 'white', hat: 'sprout', eyes: 'happy' })).body);

    for (const r of [await c.post('/api/auth/dev', { email: 'contract@example.com', name: 'x' }), await c.post('/api/auth/logout')]) {
      expect(r.status).toBe(200);
      expect(keys(r.body)).toEqual(['me', 'token']);
      expectMe(r.body.me);
      expect(r.body.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(r.res.headers['x-session-token']).toBe(r.body.token);
    }
  });

  it('GET /api/me/history', async () => {
    const { c, db } = await seeded();
    const me = await c.me();
    (await run(db, "UPDATE picks SET player_id = ? WHERE id = (SELECT MAX(id) FROM picks WHERE round_id = '2026-12-12')", me.id));
    const h = (await c.get('/api/me/history')).body;
    expect(h).toHaveLength(1);
    expect(keys(h[0])).toEqual(sorted('roundId', 'number', 'count', 'tier', 'coins'));
  });

  it('shop endpoints', async () => {
    const { c } = await seeded();
    const shop = (await c.get('/api/shop')).body;
    expect(keys(shop)).toEqual(sorted('items', 'coins', 'coinsPending', 'avatar'));
    expect(shop.items).toHaveLength(16);
    for (const i of shop.items) expect(keys(i)).toEqual(sorted('id', 'slot', 'value', 'price', 'owned'));
    expect(keys(shop.avatar)).toEqual(AVATAR_KEYS);

    expectError(await c.post('/api/shop/buy', { itemId: 'hat:cap' }), 401, 'sign_in_required');
    await c.login('shopper@example.com');
    expectError(await c.post('/api/shop/buy', { itemId: 'hat:nope' }), 404, 'unknown_item');
    expectError(await c.post('/api/shop/buy', { itemId: 'hat:cap' }), 402, 'not_enough_coins');
    expectError(await c.put('/api/me/avatar', { hat: 'crown' }), 403, 'not_owned');
    expectError(await c.put('/api/me/avatar', { hat: 'tophat' }), 400, 'invalid_avatar');
  });

  it('POST /api/shop/buy success shape', async () => {
    at('2026-12-13', '10:00:00.000');
    const { app } = await makeApp();
    const c = new Client(app);
    await c.post('/api/pick', { number: 1 });
    at('2026-12-14', '10:00:00.000');
    await c.login('rich@example.com');
    const r = await c.post('/api/shop/buy', { itemId: 'hat:cap' });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ ok: true, itemId: 'hat:cap', coins: 950 });
    expectError(await c.post('/api/shop/buy', { itemId: 'hat:cap' }), 409, 'already_owned');
  });

  it('banner message and admin errors', async () => {
    at('2026-12-13', '10:00:00.000');
    const { app } = await makeApp();
    const winner = new Client(app);
    const other = new Client(app);
    await winner.post('/api/pick', { number: 2 });
    await other.post('/api/pick', { number: 3 });
    at('2026-12-14', '10:00:00.000');

    expectError(await other.post('/api/banner/message', { message: 'hi' }), 403, 'not_banner_holder');
    expectError(await winner.post('/api/banner/message', { message: 'hi' }), 401, 'sign_in_required');
    await winner.login('winner@example.com');
    expectError(await winner.post('/api/banner/message', { message: 'see www.x.com' }), 400, 'message_invalid');
    expectError(await winner.post('/api/banner/message', { message: 'you are a chutiya' }), 400, 'message_blocked');
    const ok = await winner.post('/api/banner/message', { message: 'lonely and proud' });
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({ ok: true, message: 'lonely and proud' });

    expectError(await winner.post('/api/admin/banner/hide', { roundId: '2026-12-13', what: 'message' }), 401, 'unauthorized');
    expectError(
      await winner.post('/api/admin/banner/hide', { roundId: '2026-12-13', what: 'message' }, { 'x-admin-token': 'wrong' }),
      401,
      'unauthorized',
    );
  });

  it('auth errors', async () => {
    const { app: noDev } = await makeApp({ devAuth: false, googleClientId: '' });
    const c = new Client(noDev);
    expectError(await c.post('/api/auth/dev', { email: 'a@b.c' }), 404, 'not_found');
    expectError(await c.post('/api/auth/google', { credential: 'x' }), 501, 'google_not_configured');
    const { app } = await makeApp();
    expectError(await new Client(app).post('/api/auth/google', { credential: 'bad' }), 401, 'invalid_credential');
  });

  it('misc errors: malformed JSON, unknown route, name errors', async () => {
    const { app, c } = await seeded();
    const r = await app.inject({ method: 'POST', url: '/api/pick', payload: '{"number": ', headers: { 'content-type': 'application/json' } });
    expectError({ status: r.statusCode, body: r.json() }, 400, 'invalid_request');
    expectError(await c.get('/api/nope'), 404, 'not_found');
    expectError(await c.patch('/api/me', { displayName: 'a b' }), 400, 'invalid_name');
    expectError(await c.patch('/api/me', { displayName: 'shithead' }), 400, 'name_blocked');
    const other = new Client(app);
    await other.patch('/api/me', { displayName: 'TakenName' });
    expectError(await c.patch('/api/me', { displayName: 'takenname' }), 409, 'name_taken');
  });

  it('closed phase: pick -> 409 round_closed, openRound is the closing round', async () => {
    const { c } = await seeded('23:05:00.000');
    const s = (await c.get('/api/state')).body;
    expect(s).toMatchObject({ phase: 'closed', defaultView: 'countdown', openRound: { id: '2026-12-14', revealAt: '2026-12-14T17:41:00.000Z' } });
    expectError(await c.post('/api/pick', { number: '5' }), 409, 'round_closed');
  });
});
