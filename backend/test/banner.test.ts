import { describe, expect, it } from 'vitest';
import { ADMIN, Client, at, makeApp, useClockReset } from './helpers.js';

useClockReset();

/** Winner (signed in) picks 3, loser picks 5 twice-crowded... returns clients after reveal. */
async function setup(winnerSignedIn = true) {
  const { app, db } = await makeApp();
  const winner = new Client(app);
  const other = new Client(app);
  const other2 = new Client(app);
  at('2026-12-14', '10:00:00.000');
  if (winnerSignedIn) await winner.login('w@x.com');
  await winner.post('/api/pick', { number: 3 });
  await other.post('/api/pick', { number: 1 });
  await other2.post('/api/pick', { number: 1 });
  at('2026-12-14', '23:20:00.000');
  return { app, db, winner, other };
}

describe('banner', () => {
  it('state.banner shows the winner after reveal', async () => {
    const { winner } = await setup();
    const s = (await winner.get('/api/state')).body;
    expect(s.lastRoundId).toBe('2026-12-14');
    expect(s.banner).toMatchObject({
      roundId: '2026-12-14',
      winningNumber: 3,
      player: { displayName: (await winner.me()).displayName },
      message: null,
      hidden: false,
    });
    expect(s.banner.player.avatar).toEqual({ bg: 'lime', face: 'yellow', hat: 'none', eyes: 'dot' });
  });

  it('only the holder can set a message', async () => {
    const { winner, other } = await setup();
    const r = await other.post('/api/banner/message', { message: 'hi' });
    expect(r.status).toBe(403);
    expect(r.body.error).toBe('not_banner_holder');
    const ok = await winner.post('/api/banner/message', { message: '  first try  ' });
    expect(ok.status).toBe(200);
    expect(ok.body.message).toBe('first try');
    expect((await other.get('/api/state')).body.banner.message).toBe('first try');
    expect((await other.get('/api/results/latest')).body.winner.message).toBe('first try');
  });

  it('banner expires at the next reveal', async () => {
    const { winner } = await setup();
    at('2026-12-15', '23:11:00.000');
    const r = await winner.post('/api/banner/message', { message: 'late' });
    expect(r.status).toBe(403);
    const s = (await winner.get('/api/state')).body;
    expect(s.banner).toEqual({ roundId: '2026-12-15', noWinner: true });
  });

  it('guest winner needs sign-in (401)', async () => {
    const { winner } = await setup(false);
    const r = await winner.post('/api/banner/message', { message: 'hello' });
    expect(r.status).toBe(401);
    expect(r.body.error).toBe('sign_in_required');
  });

  it('validates the message', async () => {
    const { winner } = await setup();
    const cases: [unknown, string][] = [
      ['x'.repeat(61), 'message_invalid'],
      ['', 'message_invalid'],
      ['see https://spam.example', 'message_invalid'],
      ['www.spam', 'message_invalid'],
      ['lowque.com', 'message_invalid'],
      ['me@mail.com', 'message_invalid'],
      ['ring 9876543210', 'message_invalid'],
      ['you chutiya', 'message_blocked'],
      ['shit happens', 'message_blocked'],
    ];
    for (const [message, code] of cases) {
      const r = await winner.post('/api/banner/message', { message });
      expect(r.status, String(message)).toBe(400);
      expect(r.body.error, String(message)).toBe(code);
    }
  });

  it('no winner round shows noWinner banner', async () => {
    const { app } = await makeApp();
    const a = new Client(app);
    const b = new Client(app);
    at('2026-12-14', '10:00:00.000');
    await a.post('/api/pick', { number: 2 });
    await b.post('/api/pick', { number: 2 });
    at('2026-12-15', '01:00:00.000');
    const s = (await a.get('/api/state')).body;
    expect(s.banner).toEqual({ roundId: '2026-12-14', noWinner: true });
    expect((await a.post('/api/banner/message', { message: 'x' })).status).toBe(403);
  });

  it('banner is null with no history', async () => {
    at('2026-12-14', '10:00:00.000');
    const { app } = await makeApp();
    const s = (await new Client(app).get('/api/state')).body;
    expect(s.banner).toBeNull();
    expect(s.lastRoundId).toBeNull();
  });
});

describe('admin hide', () => {
  it('requires the admin token', async () => {
    const { other } = await setup();
    const r = await other.post('/api/admin/banner/hide', { roundId: '2026-12-14', what: 'message' });
    expect(r.status).toBe(401);
    const r2 = await other.post('/api/admin/banner/hide', { roundId: '2026-12-14', what: 'message' }, { 'x-admin-token': 'wrong' });
    expect(r2.status).toBe(401);
  });

  it('hides a message; winner keeps coins and cannot re-set', async () => {
    const { winner, other } = await setup();
    await winner.post('/api/banner/message', { message: 'hello all' });
    const r = await other.post('/api/admin/banner/hide', { roundId: '2026-12-14', what: 'message' }, { 'x-admin-token': ADMIN });
    expect(r.status).toBe(200);
    const s = (await other.get('/api/state')).body;
    expect(s.banner.message).toBeNull();
    expect(s.banner.hidden).toBe(false);
    expect((await winner.me()).coins).toBe(1000);
    expect((await winner.post('/api/banner/message', { message: 'again' })).body.error).toBe('message_blocked');
  });

  it('hides the whole banner', async () => {
    const { winner, other } = await setup();
    await winner.post('/api/banner/message', { message: 'hello all' });
    await other.post('/api/admin/banner/hide', { roundId: '2026-12-14', what: 'banner' }, { 'x-admin-token': ADMIN });
    const s = (await other.get('/api/state')).body;
    expect(s.banner.hidden).toBe(true);
    expect(s.banner.message).toBeNull();
    expect((await winner.me()).coins).toBe(1000);
    expect((await winner.post('/api/banner/message', { message: 'x' })).status).toBe(403);
    expect((await other.get('/api/stats')).body.hallOfFame).toEqual([]);
  });

  it('validates input', async () => {
    const { other } = await setup();
    const h = { 'x-admin-token': ADMIN };
    expect((await other.post('/api/admin/banner/hide', { roundId: '2026-12-14', what: 'all' }, h)).status).toBe(400);
    expect((await other.post('/api/admin/banner/hide', { roundId: '2020-01-01', what: 'banner' }, h)).status).toBe(404);
  });
});
