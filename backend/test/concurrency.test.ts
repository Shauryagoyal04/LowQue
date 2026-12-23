// Races that must stay correct now that requests interleave on a real database:
// settlement, double picks and purchases. Under PGlite queries are serialised by its single
// connection; under TEST_DATABASE_URL (real Postgres via `pg`) these exercise the row / advisory locks.
import { describe, expect, it } from 'vitest';
import { balance, createPlayer } from '../src/game.js';
import { settleDue } from '../src/settle.js';
import { ist } from '../src/time.js';
import { Client, at, fakePicks, freshDb, get, makeApp, rows, useClockReset } from './helpers.js';

useClockReset();

const R = '2026-12-14';
const AFTER = ist(R, '23:11:00.000');

describe('concurrency', () => {
  it('concurrent settlement of the same round pays exactly once', async () => {
    const db = await freshDb();
    const ids = await fakePicks(db, R, [1, 2, 2, 3, 40]);
    const results = await Promise.all(Array.from({ length: 8 }, () => settleDue(db, AFTER)));
    expect(results.flat().map((r) => r.roundId)).toEqual([R]); // settled by exactly one caller
    expect(await balance(db, ids[0])).toBe(1000);
    expect(await balance(db, ids[3])).toBe(100);
    expect(await balance(db, ids[4])).toBe(100);
    expect((await get(db, 'SELECT COUNT(*) c FROM coin_tx')).c).toBe(3);
    expect((await get(db, 'SELECT COUNT(*) c FROM rounds')).c).toBe(1);
  });

  it('concurrent API requests right after reveal settle once', async () => {
    const { app, db } = await makeApp();
    at(R, '10:00:00.000');
    const winner = new Client(app);
    await winner.post('/api/pick', { number: 5 });
    at(R, '23:12:00.000');
    const clients = Array.from({ length: 6 }, () => new Client(app));
    const res = await Promise.all([...clients.map((c) => c.get('/api/state')), winner.get('/api/state')]);
    for (const r of res) expect(r.status).toBe(200);
    expect(res.at(-1)!.body.me.coins).toBe(1000);
    expect((await get(db, "SELECT COUNT(*) c FROM coin_tx WHERE reason = 'win_tier1'")).c).toBe(1);
  });

  it('concurrent double pick: one 201, one 409 already_picked', async () => {
    const { app, db } = await makeApp();
    at(R, '10:00:00.000');
    const c = new Client(app);
    await c.me(); // get a token first, like the frontend's first-request gate
    const res = await Promise.all([c.post('/api/pick', { number: 7 }), c.post('/api/pick', { number: 8 })]);
    expect(res.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(res.find((r) => r.status === 409)!.body.error).toBe('already_picked');
    expect((await get(db, 'SELECT COUNT(*) c FROM picks')).c).toBe(1);
    const s = (await c.get('/api/state')).body;
    expect(s.me.streak).toBe(1);
    expect(s.openRound.players).toBe(1);
  });

  it('many concurrent picks by the same player still store one pick', async () => {
    const { app, db } = await makeApp();
    at(R, '10:00:00.000');
    const c = new Client(app);
    await c.me();
    const res = await Promise.all(Array.from({ length: 10 }, (_, i) => c.post('/api/pick', { number: i + 1 })));
    expect(res.filter((r) => r.status === 201)).toHaveLength(1);
    expect(res.filter((r) => r.status === 409)).toHaveLength(9);
    expect((await get(db, 'SELECT COUNT(*) c FROM picks')).c).toBe(1);
  });

  it('concurrent purchases of the same items charge once per item', async () => {
    const { app, db } = await makeApp();
    const c = new Client(app);
    at('2026-12-13', '10:00:00.000');
    await c.login('spender@x.com');
    await c.post('/api/pick', { number: 1 }); // sole player -> +1000 at reveal
    at(R, '10:00:00.000');
    expect((await c.me()).coins).toBe(1000);
    // Duplicates raced against each other: each item may be charged at most once.
    const items = ['hat:crown', 'hat:crown', 'hat:crown', 'eyes:shades', 'hat:bow', 'bg:pink', 'face:pink', 'hat:cap', 'eyes:shades'];
    const res = await Promise.all(items.map((itemId) => c.post('/api/shop/buy', { itemId })));
    for (const r of res) expect([200, 402, 409]).toContain(r.status);
    const bought = await rows(db, "SELECT amount FROM coin_tx WHERE reason = 'purchase'");
    const owned = await rows(db, 'SELECT item_id FROM owned_items');
    expect(bought).toHaveLength(owned.length); // one charge per owned item, never two for the same item
    expect(new Set(owned.map((o) => o.item_id)).size).toBe(owned.length);
    const me = await c.me();
    expect(me.coins).toBeGreaterThanOrEqual(0);
    expect(me.coins).toBe(1000 + bought.reduce((s, b) => s + b.amount, 0));
    expect(res.filter((r) => r.status === 200)).toHaveLength(owned.length);
  });

  it('concurrent purchases cannot overspend (items worth more than the balance)', async () => {
    const { app, db } = await makeApp();
    const c = new Client(app);
    at('2026-12-13', '10:00:00.000');
    await c.login('tight@x.com');
    await c.post('/api/pick', { number: 1 });
    at(R, '10:00:00.000');
    // Leave 350 coins, then race crown (300) + shades (120) + bow (80) + pink bg (60) = 560.
    const me = (await c.me()).id;
    await db.query("INSERT INTO coin_tx (player_id, amount, reason, round_id, created_at) VALUES ($1, -650, 'purchase', NULL, now())", [me]);
    expect(await balance(db, me)).toBe(350);
    const res = await Promise.all(['hat:crown', 'eyes:shades', 'hat:bow', 'bg:pink'].map((itemId) => c.post('/api/shop/buy', { itemId })));
    const ok = res.filter((r) => r.status === 200).length;
    expect(ok).toBeGreaterThan(0);
    expect(await balance(db, me)).toBeGreaterThanOrEqual(0);
    expect(res.filter((r) => r.status === 402).length).toBe(4 - ok);
  });

  it('two guests claiming the same new Google account at once end up merged', async () => {
    const { app, db } = await makeApp();
    const a = new Client(app);
    const b = new Client(app);
    await a.me();
    await b.me();
    const [ra, rb] = await Promise.all([a.login('race@x.com'), b.login('race@x.com')]);
    expect(ra.status).toBe(200);
    expect(rb.status).toBe(200);
    expect(ra.body.me.id).toBe(rb.body.me.id);
    expect((await get(db, "SELECT COUNT(*) c FROM players WHERE google_sub = 'dev:race@x.com'")).c).toBe(1);
  });

  it('creating many guests at once never collides on names', async () => {
    const db = await freshDb();
    const t = new Date();
    const ps = await Promise.all(Array.from({ length: 30 }, () => createPlayer(db, t)));
    expect(new Set(ps.map((p) => p.display_name_lc)).size).toBe(30);
  });
});
