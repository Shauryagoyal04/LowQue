// The e2e-only control endpoints must be off unless explicitly enabled, and never in production.
import { afterEach, describe, expect, it } from 'vitest';
import { Client, makeApp, useClockReset } from './helpers.js';

useClockReset();

describe('test control endpoints (/api/test/*)', () => {
  const env = { ...process.env };
  afterEach(() => {
    process.env = { ...env };
  });

  it('are not registered by default', async () => {
    delete process.env.E2E_TEST_CONTROL;
    const { app } = await makeApp();
    const r = await new Client(app).post('/api/test/clock', { now: '2026-12-14T10:00:00Z' });
    expect(r.status).toBe(404);
    expect(r.body.error).toBe('not_found');
  });

  it('are never registered when NODE_ENV=production, even if asked for', async () => {
    process.env.NODE_ENV = 'production';
    process.env.E2E_TEST_CONTROL = '1';
    const { app } = await makeApp({ testControl: true });
    const r = await new Client(app).post('/api/test/reset', {});
    expect(r.status).toBe(404);
  });

  it('need DEV_AUTH as well as E2E_TEST_CONTROL', async () => {
    process.env.E2E_TEST_CONTROL = '1';
    const { app } = await makeApp({ devAuth: false });
    expect((await new Client(app).post('/api/test/reset', {})).status).toBe(404);
  });

  it('set the clock and reseed when enabled', async () => {
    const { app } = await makeApp({ testControl: true });
    const c = new Client(app);
    const clock = await c.post('/api/test/clock', { now: '2026-12-14T10:00:00Z' });
    expect(clock.body).toEqual({ now: '2026-12-14T10:00:00.000Z' });
    expect((await c.get('/api/state')).body.now).toBe('2026-12-14T10:00:00.000Z');
    const reset = await c.post('/api/test/reset', { seed: true });
    expect(reset.body).toMatchObject({ ok: true, players: 40 });
    const s = (await new Client(app).get('/api/state')).body;
    expect(s.lastRoundId).toBe('2026-12-13');
    expect(s.openRound.players).toBe(18);
    expect((await c.post('/api/test/clock', { now: 'garbage' })).status).toBe(400);
    expect((await c.post('/api/test/clock', { now: null })).status).toBe(200);
  });
});

describe('rate limit vs. spoofed X-Forwarded-For', () => {
  async function hammer(trustProxy?: string) {
    const { app } = await makeApp({ rateLimit: true, ...(trustProxy ? { trustProxy } : {}) });
    let last = 0;
    for (let i = 0; i < 61; i++) {
      const r = await app.inject({
        method: 'POST',
        url: '/api/auth/logout',
        remoteAddress: '203.0.113.5', // a public client talking to us directly
        headers: { 'x-forwarded-for': `198.51.100.${i}` },
      });
      last = r.statusCode;
    }
    return last;
  }

  it('a direct client cannot dodge the limit with a fake header (default trust: loopback/private only)', async () => {
    expect(await hammer()).toBe(429);
  });

  it('TRUST_PROXY=true trusts every hop (only safe behind a proxy that overwrites the header)', async () => {
    expect(await hammer('true')).toBe(200);
  });
});

describe('production safety switches', () => {
  const env = { ...process.env };
  afterEach(() => {
    process.env = { ...env };
  });

  it('refuses to start with a placeholder or short SESSION_SECRET', async () => {
    process.env.NODE_ENV = 'production';
    await expect(makeApp({ sessionSecret: 'change-me-to-a-long-random-string' })).rejects.toThrow(/SESSION_SECRET/);
    await expect(makeApp({ sessionSecret: 'short' })).rejects.toThrow(/SESSION_SECRET/);
  });

  it('turns dev sign-in off and ignores a placeholder admin token', async () => {
    process.env.NODE_ENV = 'production';
    const { app } = await makeApp({ devAuth: true, adminToken: 'change-me' });
    const c = new Client(app);
    expect((await c.post('/api/auth/dev', { email: 'a@b.c' })).status).toBe(404);
    const r = await c.post('/api/admin/banner/hide', { roundId: '2026-12-13', what: 'banner' }, { 'x-admin-token': 'change-me' });
    expect(r.status).toBe(401);
  });
});
