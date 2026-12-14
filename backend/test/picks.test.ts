import { describe, expect, it } from 'vitest';
import { parsePickNumber } from '../src/game.js';
import { Client, at, makeApp, useClockReset } from './helpers.js';

useClockReset();

describe('parsePickNumber', () => {
  it.each([
    ['7', 7],
    ['007', 7],
    [' 14 ', 14],
    ['\t42\n', 42],
    [7, 7],
    ['999999999', 999999999],
    ['000000000001', 1],
    [999999999, 999999999],
  ])('accepts %j -> %j', (input, expected) => {
    expect(parsePickNumber(input)).toBe(expected);
  });

  it.each([
    ['0'],
    ['000'],
    [0],
    ['-3'],
    [-3],
    ['1.5'],
    [1.5],
    ['1e3'],
    ['1234567890'],
    [1234567890],
    ['abc'],
    ['12a'],
    ['+5'],
    ['1 4'],
    [''],
    ['   '],
    [null],
    [undefined],
    [true],
    [[7]],
    [{}],
    ['١٢'], // non-ASCII digits
    [Number.NaN],
    [Infinity],
  ])('rejects %j', (input) => {
    expect(parsePickNumber(input)).toBeNull();
  });
});

describe('POST /api/pick', () => {
  it('creates a pick (201) and normalises the number', async () => {
    at('2026-12-14', '10:00:00.000');
    const { app } = await makeApp();
    const c = new Client(app);
    const r = await c.post('/api/pick', { number: '007' });
    expect(r.status).toBe(201);
    expect(r.body).toEqual({ roundId: '2026-12-14', number: 7, streak: 1, streakBonus: 0 });
    const s = await c.get('/api/state');
    expect(s.body.myPick).toBe(7);
    expect(s.body.openRound.players).toBe(1);
  });

  it('rejects invalid numbers with 400 invalid_number', async () => {
    at('2026-12-14', '10:00:00.000');
    const { app } = await makeApp();
    const c = new Client(app);
    for (const number of ['0', '-1', '1.5', '1234567890', 'abc', ' ', 3.2, null]) {
      const r = await c.post('/api/pick', { number });
      expect(r.status, String(number)).toBe(400);
      expect(r.body.error).toBe('invalid_number');
      expect(typeof r.body.message).toBe('string');
    }
    expect((await c.post('/api/pick', {})).body.error).toBe('invalid_number');
  });

  it('allows only one pick per round (409 already_picked)', async () => {
    at('2026-12-14', '10:00:00.000');
    const { app } = await makeApp();
    const c = new Client(app);
    expect((await c.post('/api/pick', { number: 5 })).status).toBe(201);
    const r = await c.post('/api/pick', { number: 6 });
    expect(r.status).toBe(409);
    expect(r.body.error).toBe('already_picked');
  });

  it('rejects picks while closed (exactly 23:00:00.000 through 23:10:59.999)', async () => {
    const { app } = await makeApp();
    const c = new Client(app);
    for (const t of ['23:00:00.000', '23:05:00.000', '23:10:59.999']) {
      at('2026-12-14', t);
      const r = await c.post('/api/pick', { number: 3 });
      expect(r.status, t).toBe(409);
      expect(r.body.error).toBe('round_closed');
    }
    at('2026-12-14', '22:59:59.999');
    expect((await c.post('/api/pick', { number: 3 })).body.roundId).toBe('2026-12-14');
  });

  it('after 23:11 picks go to tomorrow', async () => {
    at('2026-12-14', '23:11:00.000');
    const { app } = await makeApp();
    const c = new Client(app);
    const r = await c.post('/api/pick', { number: 3 });
    expect(r.status).toBe(201);
    expect(r.body.roundId).toBe('2026-12-15');
  });

  it('rejects malformed JSON with 400', async () => {
    at('2026-12-14', '10:00:00.000');
    const { app } = await makeApp();
    const res = await app.inject({ method: 'POST', url: '/api/pick', payload: '{nope', headers: { 'content-type': 'application/json' } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('invalid_request');
  });
});
