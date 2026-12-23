import crypto from 'node:crypto';
import { afterAll, afterEach, beforeEach } from 'vitest';
import pg from 'pg';
import { buildApp, type AppOptions } from '../src/app.js';
import { resetNow, setNow } from '../src/clock.js';
import { migrate, openPg, openPglite, wipe, type DB } from '../src/db.js';
import { createPlayer, recordPick } from '../src/game.js';
import { ist } from '../src/time.js';

export const ADMIN = 'admin-secret';

// ---------------------------------------------------------------- database

// One database per test file (creating a PGlite instance takes ~2s), wiped before every use.
// With TEST_DATABASE_URL=postgres://... the suite runs against a real Postgres through the `pg`
// adapter instead, each test file in its own throw-away schema (files run in parallel).
let base: { db: DB; cleanup: () => Promise<void> } | null = null;

async function openBase(): Promise<{ db: DB; cleanup: () => Promise<void> }> {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    const db = await openPglite('memory');
    await migrate(db);
    return { db, cleanup: () => db.close() };
  }
  const schema = `lq_test_${process.pid}_${crypto.randomBytes(4).toString('hex')}`;
  const admin = new pg.Client({ connectionString: url });
  await admin.connect();
  await admin.query(`CREATE SCHEMA ${schema}`);
  await admin.end();
  const db = openPg(url, { schema, max: 10 });
  await migrate(db);
  return {
    db,
    cleanup: async () => {
      await db.close();
      const c = new pg.Client({ connectionString: url });
      await c.connect();
      await c.query(`DROP SCHEMA ${schema} CASCADE`);
      await c.end();
    },
  };
}

/** A migrated, empty database (shared within the test file; `close()` is a no-op). */
export async function freshDb(): Promise<DB> {
  base ??= await openBase();
  await wipe(base.db);
  return { ...base.db, close: async () => {} };
}

afterAll(async () => {
  await base?.cleanup();
  base = null;
});

/** Test shorthand: SQL with `?` placeholders; COUNT(*) comes back as a JS number. */
function toPg(sql: string): string {
  let i = 0;
  return sql.replace(/\?/g, () => `$${++i}`).replace(/COUNT\(\*\)(?!::)/gi, 'COUNT(*)::int');
}
export async function get(db: DB, sql: string, ...params: unknown[]): Promise<any> {
  return (await db.query(toPg(sql), params)).rows[0];
}
export async function rows(db: DB, sql: string, ...params: unknown[]): Promise<any[]> {
  return (await db.query(toPg(sql), params)).rows;
}
export async function run(db: DB, sql: string, ...params: unknown[]): Promise<number> {
  return (await db.query(toPg(sql), params)).rowCount;
}

// ---------------------------------------------------------------- app + client

export async function makeApp(opts: AppOptions = {}) {
  const db = opts.db ?? (await freshDb());
  const app = await buildApp({
    db,
    adminToken: ADMIN,
    devAuth: true,
    googleClientId: 'test-client-id',
    rateLimit: false,
    verifyGoogleToken: async (credential) => {
      if (!credential.startsWith('good:')) throw new Error('bad token');
      const sub = credential.slice(5);
      return { sub, email: `${sub}@gmail.com` };
    },
    ...opts,
  });
  return { app, db };
}

export type App = Awaited<ReturnType<typeof makeApp>>['app'];

/** A browser tab: keeps the bearer token the server hands out (X-Session-Token), like the frontend. */
export class Client {
  token: string | null = null;
  constructor(private app: App) {}
  async req(method: string, url: string, payload?: unknown, headers: Record<string, string> = {}) {
    const res = await this.app.inject({
      method: method as any,
      url,
      payload: payload as any,
      headers: { ...(this.token ? { authorization: `Bearer ${this.token}` } : {}), ...headers },
    });
    const t = res.headers['x-session-token'];
    if (typeof t === 'string') this.token = t;
    let body: any = null;
    try {
      body = res.json();
    } catch {
      body = res.body;
    }
    return { status: res.statusCode, body, res };
  }
  get = (url: string) => this.req('GET', url);
  post = (url: string, payload: unknown = {}, headers?: Record<string, string>) => this.req('POST', url, payload, headers);
  put = (url: string, payload: unknown) => this.req('PUT', url, payload);
  patch = (url: string, payload: unknown) => this.req('PATCH', url, payload);
  async me() {
    return (await this.get('/api/me')).body;
  }
  async login(email: string) {
    return this.post('/api/auth/dev', { email, name: email });
  }
}

/** Freeze the clock at an IST wall-clock time. */
export function at(date: string, time = '12:00:00.000') {
  setNow(ist(date, time));
}

export function useClockReset() {
  beforeEach(() => resetNow());
  afterEach(() => resetNow());
}

/** Insert `numbers` as picks by fresh fake players into `roundId`. Returns the player ids. */
export async function fakePicks(db: DB, roundId: string, numbers: number[]): Promise<string[]> {
  const t = ist(roundId, '10:00:00.000');
  const ids: string[] = [];
  for (const n of numbers) {
    const p = await createPlayer(db, t, { googleSub: `fake:${Math.random()}` });
    await recordPick(db, p.id, roundId, n, t);
    ids.push(p.id);
  }
  return ids;
}
