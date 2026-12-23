// Edge behaviours against the real backend over HTTP (through the Vite proxy unless noted).
import { expect, request as pwRequest, test } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { scenario } from './helpers';

test.beforeEach(async ({ request }) => {
  await scenario(request, '2026-12-14T10:00:00Z');
});

test('malformed JSON, wrong types and SQL-ish input are rejected cleanly', async ({ request }) => {
  const raw = await request.post('/api/pick', { headers: { 'content-type': 'application/json' }, data: Buffer.from('{"number": ') });
  expect(raw.status()).toBe(400);
  expect(await raw.json()).toMatchObject({ error: 'invalid_request' });

  for (const number of ['1; DROP TABLE picks', "1' OR '1'='1", '-5', '1.5', '1e3', '0', '0000', '1234567890', '', ' ', null, true, [1], { n: 1 }]) {
    const r = await request.post('/api/pick', { data: { number } });
    expect(r.status(), JSON.stringify(number)).toBe(400);
    expect((await r.json()).error).toBe('invalid_number');
  }
  // padding and leading zeros are normalised
  const ok = await request.post('/api/pick', { data: { number: ' 0007 ' } });
  expect(ok.status()).toBe(201);
  expect((await ok.json()).number).toBe(7);

  const bannerSql = await request.post('/api/banner/message', { data: { message: "'; DROP TABLE players; --" } });
  expect(bannerSql.status()).toBe(403); // not the holder; nothing executed
  const stats = await request.get('/api/stats');
  expect(stats.status()).toBe(200);
  expect((await request.get('/api/state')).status()).toBe(200);

  const huge = await request.post('/api/pick', { data: { number: '9'.repeat(100_000) } });
  expect([400, 413]).toContain(huge.status());

  const unknownItem = await request.post('/api/shop/buy', { data: { itemId: "hat:crown' --" } });
  expect(unknownItem.status()).toBe(401); // guest: sign in first

  const results = await request.get("/api/results/2026-12-13'%20OR%201=1");
  expect(results.status()).toBe(404);
});

test('dev auth rejects bad emails; logout always yields a fresh guest', async ({ request }) => {
  for (const email of ['', 'nope', 'a b@c', 42]) {
    const r = await request.post('/api/auth/dev', { data: { email } });
    expect(r.status(), String(email)).toBe(400);
  }
  const a = (await (await request.post('/api/auth/logout')).json()).me;
  const b = (await (await request.post('/api/auth/logout')).json()).me;
  expect(a.isGuest && b.isGuest).toBe(true);
  expect(a.id).not.toBe(b.id);
});

test.describe('rate limit (own backend with NODE_ENV=development)', () => {
  let proc: ChildProcess;
  const port = 8790 + Math.floor(Math.random() * 9);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lowque-rl-'));

  test.beforeAll(async () => {
    // node --import tsx: a single process we can reliably stop (npx would leave tsx orphaned).
    proc = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
      cwd: path.join(__dirname, '..', 'backend'),
      env: {
        ...process.env,
        NODE_ENV: 'development',
        PORT: String(port),
        HOST: '127.0.0.1',
        DATABASE_URL: `pglite://${path.join(dir, 'pglite')}`,
        DEV_AUTH: '0',
        E2E_TEST_CONTROL: '0',
        GOOGLE_CLIENT_ID: '',
        FAKE_NOW: '2026-12-14T10:00:00Z',
      },
      stdio: 'ignore',
    });
    for (let i = 0; i < 100; i++) {
      try {
        const r = await fetch(`http://127.0.0.1:${port}/api/health`);
        if (r.ok) return;
      } catch {
        /* not up yet */
      }
      await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error('rate-limit backend did not start');
  });

  test.afterAll(async () => {
    proc?.kill('SIGTERM');
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test('60 POSTs per minute per IP, then 429 rate_limited; GETs unaffected; no test/dev routes', async () => {
    const ctx = await pwRequest.newContext({ baseURL: `http://127.0.0.1:${port}` });
    // dev auth and the e2e control routes are off on this server (these 3 POSTs count too)
    const dev = await ctx.post('/api/auth/dev', { data: { email: 'a@b.c' } });
    expect(dev.status()).toBe(404);
    expect((await dev.json()).error).toBe('not_found');
    expect((await ctx.post('/api/test/clock', { data: { now: null } })).status()).toBe(404);
    expect((await ctx.post('/api/auth/google', { data: { credential: 'x' } })).status()).toBe(501);

    const statuses: number[] = [];
    for (let i = 0; i < 58; i++) statuses.push((await ctx.post('/api/auth/logout')).status());
    expect(statuses.slice(0, 57).every((s) => s === 200)).toBe(true);
    expect(statuses[57]).toBe(429);
    const limited = await ctx.post('/api/pick', { data: { number: '3' } });
    expect(limited.status()).toBe(429);
    expect(await limited.json()).toMatchObject({ error: 'rate_limited' });
    expect((await ctx.get('/api/state')).status()).toBe(200);
    await ctx.dispose();
  });
});
