import { describe, expect, it } from 'vitest';
import { Client, at, makeApp, rows, useClockReset } from './helpers.js';

useClockReset();

async function richAccount() {
  const { app, db } = await makeApp();
  const c = new Client(app);
  at('2026-12-13', '10:00:00.000');
  await c.login('rich@x.com');
  await c.post('/api/pick', { number: 1 }); // sole player -> +1000 at reveal
  at('2026-12-14', '10:00:00.000');
  return { app, db, c };
}

describe('shop', () => {
  it('lists the catalog', async () => {
    const { app } = await makeApp();
    const r = await new Client(app).get('/api/shop');
    expect(r.status).toBe(200);
    expect(r.body.items).toHaveLength(16);
    expect(r.body.items).toContainEqual({ id: 'hat:crown', slot: 'hat', value: 'crown', price: 300, owned: false });
    expect(r.body.items).toContainEqual({ id: 'bg:lime', slot: 'bg', value: 'lime', price: 0, owned: true });
    expect(r.body).toMatchObject({ coins: 0, coinsPending: true, avatar: { bg: 'lime', face: 'yellow', hat: 'none', eyes: 'dot' } });
  });

  it('guests cannot buy (401 sign_in_required)', async () => {
    const { app } = await makeApp();
    const r = await new Client(app).post('/api/shop/buy', { itemId: 'hat:cap' });
    expect(r.status).toBe(401);
    expect(r.body.error).toBe('sign_in_required');
  });

  it('not enough coins -> 402', async () => {
    const { app } = await makeApp();
    const c = new Client(app);
    await c.login('poor@x.com');
    const r = await c.post('/api/shop/buy', { itemId: 'hat:cap' });
    expect(r.status).toBe(402);
    expect(r.body.error).toBe('not_enough_coins');
  });

  it('unknown item -> 404', async () => {
    const { c } = await richAccount();
    for (const itemId of ['hat:tophat', 'nope', 42, undefined]) {
      const r = await c.post('/api/shop/buy', { itemId });
      expect(r.status).toBe(404);
      expect(r.body.error).toBe('unknown_item');
    }
  });

  it('buys, deducts coins, then already_owned', async () => {
    const { c, db } = await richAccount();
    const r = await c.post('/api/shop/buy', { itemId: 'hat:crown' });
    expect(r.status).toBe(200);
    expect(r.body.coins).toBe(700);
    const tx = (await rows(db, "SELECT amount FROM coin_tx WHERE reason = 'purchase'"));
    expect(tx).toEqual([{ amount: -300 }]);
    const again = await c.post('/api/shop/buy', { itemId: 'hat:crown' });
    expect(again.status).toBe(409);
    expect(again.body.error).toBe('already_owned');
    // free items count as owned
    expect((await c.post('/api/shop/buy', { itemId: 'hat:sprout' })).body.error).toBe('already_owned');
    const shop = (await c.get('/api/shop')).body;
    expect(shop.items.find((i: any) => i.id === 'hat:crown').owned).toBe(true);
    expect(shop.coins).toBe(700);
  });
});

describe('avatar', () => {
  it('equips free parts (guests too)', async () => {
    const { app } = await makeApp();
    const c = new Client(app);
    const r = await c.put('/api/me/avatar', { bg: 'pale', face: 'white', hat: 'sprout', eyes: 'happy' });
    expect(r.status).toBe(200);
    expect(r.body.avatar).toEqual({ bg: 'pale', face: 'white', hat: 'sprout', eyes: 'happy' });
    expect((await c.get('/api/state')).body.me.avatar.hat).toBe('sprout');
  });

  it('403 not_owned for paid parts not owned (guest)', async () => {
    const { app } = await makeApp();
    const r = await new Client(app).put('/api/me/avatar', { bg: 'lime', face: 'yellow', hat: 'crown', eyes: 'dot' });
    expect(r.status).toBe(403);
    expect(r.body.error).toBe('not_owned');
  });

  it('400 invalid_avatar for unknown values', async () => {
    const { app } = await makeApp();
    const c = new Client(app);
    for (const body of [{ hat: 'tophat' }, { bg: 'blue' }, { eyes: 7 }]) {
      const r = await c.put('/api/me/avatar', { bg: 'lime', face: 'yellow', hat: 'none', eyes: 'dot', ...body });
      expect(r.status).toBe(400);
      expect(r.body.error).toBe('invalid_avatar');
    }
  });

  it('equips owned items after buying', async () => {
    const { c } = await richAccount();
    expect((await c.put('/api/me/avatar', { bg: 'lime', face: 'yellow', hat: 'crown', eyes: 'dot' })).status).toBe(403);
    await c.post('/api/shop/buy', { itemId: 'hat:crown' });
    const r = await c.put('/api/me/avatar', { bg: 'lime', face: 'yellow', hat: 'crown', eyes: 'dot' });
    expect(r.status).toBe(200);
    expect(r.body.avatar.hat).toBe('crown');
  });
});

describe('display name', () => {
  it('updates name (guests allowed)', async () => {
    const { app } = await makeApp();
    const c = new Client(app);
    const r = await c.patch('/api/me', { displayName: 'Lonely_7' });
    expect(r.status).toBe(200);
    expect(r.body.displayName).toBe('Lonely_7');
    // case change of own name allowed
    expect((await c.patch('/api/me', { displayName: 'LONELY_7' })).status).toBe(200);
  });

  it('rejects invalid, blocked and taken names', async () => {
    const { app } = await makeApp();
    const a = new Client(app);
    const b = new Client(app);
    await a.patch('/api/me', { displayName: 'TakenName' });
    const cases: [unknown, number, string][] = [
      ['ab', 400, 'invalid_name'],
      ['x'.repeat(21), 400, 'invalid_name'],
      ['bad name', 400, 'invalid_name'],
      ['dash-name', 400, 'invalid_name'],
      [123, 400, 'invalid_name'],
      [undefined, 400, 'invalid_name'],
      ['FuckFace', 400, 'name_blocked'],
      ['bhenchod', 400, 'name_blocked'],
      ['takenname', 409, 'name_taken'],
    ];
    for (const [displayName, status, code] of cases) {
      const r = await b.patch('/api/me', { displayName });
      expect(r.status, String(displayName)).toBe(status);
      expect(r.body.error, String(displayName)).toBe(code);
    }
  });
});
