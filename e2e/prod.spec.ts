// The production-like setup: the real `vite build` with VITE_BASE_PATH=/LowQue/ and
// VITE_API_BASE pointing at a backend on ANOTHER origin (no proxy), served by a tiny static
// server that behaves like GitHub Pages (files under /LowQue/, unknown paths get 404.html with
// status 404). The backend allows that origin via CORS_ORIGIN. This is how the site runs on
// https://<user>.github.io/LowQue/ against the Render API.
import { expect, test, type ConsoleMessage, type Page, type Request } from '@playwright/test';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { tapNumber, tokenOf } from './helpers';

test.describe.configure({ mode: 'serial' });

const BASE = '/LowQue/';
const ROOT = path.join(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lowque-prod-'));
const DIST = path.join(tmp, 'dist');
const offset = Math.floor(Math.random() * 40);
const API_PORT = 8820 + offset;
const WEB_PORT = 5220 + offset;
// Deliberately different hosts as well as ports: localhost (site) vs 127.0.0.1 (API).
const API_ORIGIN = `http://127.0.0.1:${API_PORT}`;
const WEB_ORIGIN = `http://localhost:${WEB_PORT}`;

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

/** GitHub-Pages-like static server for DIST mounted at BASE. */
function startStatic(): Promise<http.Server> {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', WEB_ORIGIN);
    let p = decodeURIComponent(url.pathname);
    if (p === BASE.replace(/\/$/, '')) {
      res.writeHead(301, { location: BASE });
      return res.end();
    }
    if (p.startsWith(BASE)) {
      let rel = p.slice(BASE.length);
      if (rel === '' || rel.endsWith('/')) rel += 'index.html';
      const file = path.join(DIST, rel);
      if (file.startsWith(DIST + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile()) {
        res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
        return fs.createReadStream(file).pipe(res);
      }
      p = '';
    }
    // Unknown path: Pages serves the site's 404.html (our SPA shell) with status 404.
    res.writeHead(404, { 'content-type': TYPES['.html'] });
    fs.createReadStream(path.join(DIST, '404.html')).pipe(res);
  });
  return new Promise((resolve) => server.listen(WEB_PORT, 'localhost', () => resolve(server)));
}

let backend: ChildProcess | null = null;
const dbDir = path.join(tmp, 'pglite');

async function startBackend() {
  // node --import tsx: a single process we can reliably stop.
  backend = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
    cwd: path.join(ROOT, 'backend'),
    env: {
      ...process.env,
      NODE_ENV: 'test', // rate limit off; dev auth + test control allowed (never in production)
      PORT: String(API_PORT),
      HOST: '127.0.0.1',
      DATABASE_URL: `pglite://${dbDir}`,
      CORS_ORIGIN: WEB_ORIGIN,
      DEV_AUTH: '1',
      E2E_TEST_CONTROL: '1',
      GOOGLE_CLIENT_ID: '',
      FAKE_NOW: '2026-12-14T10:00:00Z',
    },
    stdio: 'ignore',
  });
  for (let i = 0; i < 150; i++) {
    try {
      const r = await fetch(`${API_ORIGIN}/api/health`);
      if (r.ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('prod e2e backend did not start');
}

async function stopBackend() {
  const p = backend;
  backend = null;
  if (!p || p.exitCode !== null) return;
  await new Promise<void>((resolve) => {
    p.once('exit', () => resolve());
    p.kill('SIGTERM');
    setTimeout(() => {
      p.kill('SIGKILL');
      resolve();
    }, 5000);
  });
}

async function resetBackend() {
  for (const [route, data] of [
    ['/api/test/clock', { now: '2026-12-14T10:00:00Z' }],
    ['/api/test/reset', { seed: true }],
  ] as const) {
    const r = await fetch(`${API_ORIGIN}${route}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) });
    expect(r.status, await r.text()).toBe(200);
  }
}

/** Collect console errors and failed/blocked requests (CORS failures show up as both). */
function watch(page: Page) {
  const problems: string[] = [];
  // Only our two origins count: third-party fonts may be unreachable from the test sandbox.
  const ours = (u: string) => u.startsWith(WEB_ORIGIN) || u.startsWith(API_ORIGIN);
  page.on('console', (m: ConsoleMessage) => {
    if (m.type() !== 'error') return;
    // GitHub Pages answers a deep link with 404.html *and status 404*; Chrome logs that for the
    // document itself. That is the expected SPA fallback, not a bug.
    const loc = m.location().url;
    if (/status of 404/.test(m.text()) && loc.startsWith(WEB_ORIGIN) && !loc.includes('/assets/')) return;
    if (loc && !ours(loc)) return;
    problems.push(`console: ${m.text()} (${loc})`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('requestfailed', (r) => {
    // ERR_ABORTED = cancelled by our own next page.goto/reload while in flight. A CORS refusal is
    // net::ERR_FAILED plus a "blocked by CORS policy" console error, both of which still count.
    if (!ours(r.url()) || r.failure()?.errorText === 'net::ERR_ABORTED') return;
    problems.push(`requestfailed: ${r.method()} ${r.url()} ${r.failure()?.errorText}`);
  });
  return problems;
}

let site: http.Server;

test.beforeAll(async () => {
  test.setTimeout(180_000);
  execFileSync(process.execPath, [path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js'), 'build', '--outDir', DIST, '--emptyOutDir'], {
    cwd: path.join(ROOT, 'frontend'),
    env: { ...process.env, VITE_BASE_PATH: BASE, VITE_API_BASE: API_ORIGIN, VITE_GOOGLE_CLIENT_ID: '' },
    stdio: 'pipe',
  });
  expect(fs.existsSync(path.join(DIST, '404.html'))).toBe(true);
  expect(fs.readFileSync(path.join(DIST, '404.html'), 'utf8')).toBe(fs.readFileSync(path.join(DIST, 'index.html'), 'utf8'));
  site = await startStatic();
});

test.afterAll(async () => {
  await stopBackend();
  await new Promise((r) => site?.close(r));
  fs.rmSync(tmp, { recursive: true, force: true });
});

test.describe('production build on a GitHub-Pages-like host, API cross-origin', () => {
  test.beforeAll(async () => {
    await startBackend();
    await resetBackend();
  });
  test.afterAll(stopBackend);

  test('home, pick, deep links via 404.html, dev sign-in, token across reloads, CORS', async ({ page }) => {
    const problems = watch(page);
    const apiRequests: Request[] = [];
    page.on('request', (r) => {
      if (r.url().includes('/api/')) apiRequests.push(r);
    });

    // Home loads; assets come from /LowQue/assets/.
    const home = await page.goto(`${WEB_ORIGIN}${BASE}`);
    expect(home?.status()).toBe(200);
    await expect(page.getByRole('group', { name: 'number keypad' })).toBeVisible();
    await expect(page.locator('.me-chip')).toBeVisible();
    const scripts = await page.locator('script[src]').evaluateAll((els) => els.map((e) => (e as HTMLScriptElement).getAttribute('src')));
    expect(scripts.length).toBeGreaterThan(0);
    for (const s of scripts) expect(s).toMatch(/^\/LowQue\/assets\//);

    // Every API call goes straight to the backend origin (no same-origin /api, no proxy).
    expect(apiRequests.length).toBeGreaterThan(0);
    for (const r of apiRequests) {
      expect(r.url().startsWith(`${API_ORIGIN}/api/`), r.url()).toBe(true);
      expect((await r.allHeaders())['origin'], r.url()).toBe(WEB_ORIGIN);
    }
    const token = await tokenOf(page);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    // The backend answers with CORS headers for this origin and exposes X-Session-Token.
    const cors = await fetch(`${API_ORIGIN}/api/me`, { headers: { origin: WEB_ORIGIN, authorization: `Bearer ${token}` } });
    expect(cors.headers.get('access-control-allow-origin')).toBe(WEB_ORIGIN);
    expect(cors.headers.get('access-control-allow-credentials')).toBeNull();
    const pre = await fetch(`${API_ORIGIN}/api/pick`, {
      method: 'OPTIONS',
      headers: { origin: WEB_ORIGIN, 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization,content-type' },
    });
    expect(pre.status).toBeLessThan(300);
    expect(pre.headers.get('access-control-allow-origin')).toBe(WEB_ORIGIN);
    expect(pre.headers.get('access-control-allow-headers')?.toLowerCase()).toContain('authorization');
    const other = await fetch(`${API_ORIGIN}/api/health`, { headers: { origin: 'https://evil.example' } });
    expect(other.headers.get('access-control-allow-origin')).toBeNull();

    // Pick (a cross-origin POST with Authorization: preflighted).
    await tapNumber(page, '27');
    const [pickReq] = await Promise.all([
      page.waitForRequest((r) => r.url() === `${API_ORIGIN}/api/pick` && r.method() === 'POST'),
      page.getByRole('button', { name: 'LOCK 27!' }).click(),
    ]);
    expect((await pickReq.allHeaders())['authorization']).toBe(`Bearer ${token}`);
    await expect(page.getByText('No take-backs.')).toBeVisible();
    await expect(page.getByLabel('your number: 27, locked')).toBeVisible();
    const myName = (await page.locator('.me-chip__name').textContent())!.trim();

    // Reload: same token, same player, pick remembered.
    await page.reload();
    await expect(page.getByLabel('your number: 27, locked')).toBeVisible();
    expect(await tokenOf(page)).toBe(token);
    await expect(page.locator('.me-chip__name')).toHaveText(myName);

    // In-app links keep the base path (me chip -> /LowQue/glow-up).
    await page.goto(`${WEB_ORIGIN}${BASE}`);
    await page.locator('.me-chip').click();
    await expect(page).toHaveURL(new RegExp(`${BASE}glow-up$`));

    // Deep link straight to /LowQue/stats: not a file, so the host serves 404.html (the SPA).
    const stats = await page.goto(`${WEB_ORIGIN}${BASE}stats`);
    expect(stats?.status()).toBe(404);
    await expect(page.getByRole('heading', { name: 'Nerd stats' })).toBeVisible();
    await expect(page.locator('.you-card__name')).toHaveText(myName);
    expect(await tokenOf(page)).toBe(token);

    // Deep link to an old round's results.
    await page.goto(`${WEB_ORIGIN}${BASE}results/2026-12-13`);
    await expect(page.getByText(/^13 Dec · \d+ played/)).toBeVisible();

    // Unknown route inside the app: the app's own not-found page; its link goes home under BASE.
    await page.goto(`${WEB_ORIGIN}${BASE}definitely/not/here`);
    await expect(page.getByText('This page is too lonely. Even for us.')).toBeVisible();
    await page.getByRole('link', { name: 'back to picking' }).click();
    // React Router renders the home link under basename '/LowQue' as /LowQue (no slash).
    await expect(page).toHaveURL(new RegExp(`^${WEB_ORIGIN}/LowQue/?$`));
    await expect(page.getByLabel('your number: 27, locked')).toBeVisible();
    // Reloading that URL still works (Pages redirects /LowQue to /LowQue/).
    await page.reload();
    await expect(page.getByLabel('your number: 27, locked')).toBeVisible();

    // Deep link to /LowQue/glow-up and dev sign-in (cross-origin POST /api/auth/dev).
    await page.goto(`${WEB_ORIGIN}${BASE}glow-up`);
    await page.getByRole('button', { name: 'sign in', exact: true }).click();
    const form = page.getByRole('form', { name: 'Dev sign in' });
    await form.getByLabel('email').fill('prod@e2e.test');
    await form.getByRole('button', { name: 'Dev sign in' }).click();
    await expect(form).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'sign out' })).toBeVisible();
    expect(await tokenOf(page)).toBe(token); // sign-in keeps the token

    // Signed in survives a reload of the deep link.
    await page.reload();
    await expect(page.getByRole('button', { name: 'sign out' })).toBeVisible();
    expect(await tokenOf(page)).toBe(token);

    // Sign out: a new guest token arrives through the exposed X-Session-Token header.
    await page.getByRole('button', { name: 'sign out' }).click();
    await expect(page.getByRole('button', { name: 'sign in', exact: true })).toBeVisible();
    const guestToken = await tokenOf(page);
    expect(guestToken).toBeTruthy();
    expect(guestToken).not.toBe(token);

    // Share text links to this site (origin + base path).
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: WEB_ORIGIN });
    await page.goto(`${WEB_ORIGIN}${BASE}results/2026-12-13`);
    await page.getByRole('button', { name: 'brag' }).click();
    await expect(page.getByText('copied. go flex.')).toBeVisible();
    const text = await page.evaluate(() => navigator.clipboard.readText());
    expect(text).toMatch(new RegExp(`^Lowque 13 Dec: .* ${WEB_ORIGIN}${BASE}$`));

    // Nothing went cross-origin-wrong: no CORS errors, no failed requests, no page errors.
    for (const r of apiRequests) expect(r.url().startsWith(`${API_ORIGIN}/api/`), r.url()).toBe(true);
    expect(apiRequests.length).toBeGreaterThan(10);
    expect(problems).toEqual([]);
  });
});

test.describe('cold start: backend asleep when the page loads', () => {
  test.afterAll(stopBackend);

  test('shows the waking-up copy, then recovers without a reload', async ({ page }) => {
    test.setTimeout(90_000);
    await stopBackend(); // nothing listening on API_PORT
    await page.goto(`${WEB_ORIGIN}${BASE}`);
    // A marker on this document: it disappears if anything reloads the page.
    await page.evaluate(() => ((window as unknown as { __coldStart: number }).__coldStart = 1));
    const status = page.getByRole('status').filter({ hasText: 'waking up the server...' });
    await expect(status).toBeVisible({ timeout: 6_000 }); // shown after ~3 s of waiting
    await expect(status).toContainText('this can take up to a minute');
    await expect(page.getByRole('alert')).toHaveCount(0); // not an error box
    await page.screenshot({ path: path.join(__dirname, 'screenshots', '24-waking-up.png'), fullPage: true });

    // The "host" boots ~5 s after the visitor arrived (start time included).
    await page.waitForTimeout(Math.max(0, 5_000 - 3_000));
    await startBackend();

    await expect(page.getByRole('group', { name: 'number keypad' })).toBeVisible({ timeout: 45_000 });
    await expect(page.locator('.me-chip')).toBeVisible();
    await expect(status).toHaveCount(0);
    await expect(page.getByRole('alert')).toHaveCount(0);
    expect(await tokenOf(page)).toMatch(/^[A-Za-z0-9_-]{43}$/);
    // Recovered in place, no reload.
    expect(await page.evaluate(() => (window as unknown as { __coldStart?: number }).__coldStart)).toBe(1);
  });
});
