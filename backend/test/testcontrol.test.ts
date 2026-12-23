// The e2e-only control endpoints must be off unless explicitly enabled, and never in production.
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { pgConfig, resolveDatabaseUrl } from '../src/db.js';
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

  it('refuses to start without DATABASE_URL (no silent local database in production)', async () => {
    process.env.NODE_ENV = 'production';
    delete process.env.DATABASE_URL;
    await expect(buildApp({})).rejects.toThrow(/DATABASE_URL/);
    expect(() => resolveDatabaseUrl(undefined)).toThrow(/DATABASE_URL/);
    process.env.NODE_ENV = 'development';
    expect(resolveDatabaseUrl(undefined)).toBe('pglite://./data/pglite');
    process.env.NODE_ENV = 'test';
    expect(resolveDatabaseUrl(undefined)).toBe('pglite://memory');
    expect(resolveDatabaseUrl('postgres://u:p@h/db')).toBe('postgres://u:p@h/db');
  });

  it('uses verified TLS for Neon-style URLs and in production', async () => {
    const neon = 'postgresql://u:p@ep-x-pooler.eu-central-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require';
    const c = pgConfig(neon);
    expect(c.ssl).toEqual({ rejectUnauthorized: true });
    expect(c.connectionString).not.toContain('sslmode');
    expect(pgConfig('postgres://u:p@localhost/db').ssl).toBeUndefined();
    process.env.NODE_ENV = 'production';
    expect(pgConfig('postgres://u:p@db.internal/db').ssl).toEqual({ rejectUnauthorized: true });
    expect(pgConfig('postgres://u:p@db.internal/db?sslmode=disable').ssl).toBeUndefined();
  });

  it('production CORS defaults to no allowed origins', async () => {
    process.env.NODE_ENV = 'production';
    delete process.env.CORS_ORIGIN;
    const { app } = await makeApp({ corsOrigin: undefined, testControl: true, devAuth: true });
    const r = await app.inject({ method: 'GET', url: '/api/state', headers: { origin: 'http://localhost:5173' } });
    expect(r.headers['access-control-allow-origin']).toBeUndefined();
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
