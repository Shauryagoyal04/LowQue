// End-to-end tests: a real Chromium against the real backend (PGlite Postgres in a temp
// directory, DEV_AUTH, seeded data, frozen FAKE_NOW) behind the Vite dev server's /api proxy.
// Sessions are bearer tokens in localStorage (DEPLOY_CONTRACT.md). e2e/prod.spec.ts also
// builds the production bundle and runs it cross-origin under a GitHub-Pages-like base path.
//
//   npm run test:e2e
//
// The backend exposes test-only /api/test/clock and /api/test/reset (E2E_TEST_CONTROL=1),
// which the specs use to move time between phases. Those routes are never registered
// when NODE_ENV=production.
import { defineConfig, devices } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const API_PORT = Number(process.env.E2E_API_PORT || 8788);
const WEB_PORT = Number(process.env.E2E_WEB_PORT || 5174);
// PGlite data directory (seed and server are separate processes, so not pglite://memory).
// Wiped by the backend webServer command (not here: this file is also loaded by every worker).
export const E2E_DB_DIR = process.env.E2E_DB_DIR || path.join(os.tmpdir(), 'lowque-e2e', 'pglite');
const wipeDbDir = `node -e "require('fs').rmSync(${JSON.stringify(E2E_DB_DIR).replace(/"/g, '\\"')}, { recursive: true, force: true })"`;
export const ADMIN_TOKEN = 'e2e-admin-token';

// Use Playwright's own Chromium when it is installed; otherwise fall back to a system Chrome
// (useful where the Playwright browser download is blocked). Override with PW_CHROME_PATH.
function chromePath(): string | undefined {
  if (process.env.PW_CHROME_PATH) return process.env.PW_CHROME_PATH;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { chromium } = require('@playwright/test');
    if (fs.existsSync(chromium.executablePath())) return undefined;
  } catch {
    /* ignore */
  }
  for (const p of ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser']) {
    if (fs.existsSync(p)) return p;
  }
  return undefined;
}

const backendEnv = {
  PORT: String(API_PORT),
  HOST: '127.0.0.1',
  DATABASE_URL: `pglite://${E2E_DB_DIR}`,
  GOOGLE_CLIENT_ID: '',
  ADMIN_TOKEN,
  DEV_AUTH: '1',
  E2E_TEST_CONTROL: '1',
  NODE_ENV: 'test', // turns the POST rate limit off (edge.spec.ts tests it on its own backend)
  CORS_ORIGIN: `http://localhost:${WEB_PORT}`,
  FAKE_NOW: '2026-12-14T10:00:00Z',
};

export default defineConfig({
  testDir: './e2e',
  outputDir: './e2e/test-results',
  fullyParallel: false,
  workers: 1, // all specs share one backend clock
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 7_000 },
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${WEB_PORT}`,
    ...devices['Desktop Chrome'],
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    launchOptions: { executablePath: chromePath() },
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      command: `${wipeDbDir} && npx tsx src/seed.ts && npx tsx src/index.ts`,
      cwd: path.join(__dirname, 'backend'),
      url: `http://127.0.0.1:${API_PORT}/api/health`,
      env: backendEnv,
      reuseExistingServer: false,
      timeout: 60_000,
      stdout: 'ignore',
      stderr: 'pipe',
    },
    {
      command: `npx vite --port ${WEB_PORT} --strictPort --host localhost`,
      cwd: path.join(__dirname, 'frontend'),
      url: `http://localhost:${WEB_PORT}/`,
      env: { API_PROXY_TARGET: `http://127.0.0.1:${API_PORT}`, VITE_GOOGLE_CLIENT_ID: '' },
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
