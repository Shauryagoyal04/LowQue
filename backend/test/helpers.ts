import { afterEach, beforeEach } from 'vitest';
import { buildApp, type AppOptions } from '../src/app.js';
import { resetNow, setNow } from '../src/clock.js';
import { openDb, type DB } from '../src/db.js';
import { createPlayer, recordPick } from '../src/game.js';
import { ist } from '../src/time.js';

export const ADMIN = 'admin-secret';

export async function makeApp(opts: AppOptions = {}) {
  const db = openDb(':memory:');
  const app = await buildApp({
    db,
    sessionSecret: 'test-secret-test-secret-test-secret',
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

export class Client {
  cookie: string | null = null;
  constructor(private app: App) {}
  async req(method: string, url: string, payload?: unknown, headers: Record<string, string> = {}) {
    const res = await this.app.inject({
      method: method as any,
      url,
      payload: payload as any,
      headers: { ...(this.cookie ? { cookie: this.cookie } : {}), ...headers },
    });
    const c = res.cookies.find((x) => x.name === 'lq_sid');
    if (c) this.cookie = `lq_sid=${c.value}`;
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
export function fakePicks(db: DB, roundId: string, numbers: number[]): string[] {
  const t = ist(roundId, '10:00:00.000');
  return numbers.map((n) => {
    const p = createPlayer(db, t, { googleSub: `fake:${Math.random()}` });
    recordPick(db, p.id, roundId, n, t);
    return p.id;
  });
}

export { openDb };
