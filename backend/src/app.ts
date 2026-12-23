import crypto from 'node:crypto';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import cors from '@fastify/cors';
import { OAuth2Client } from 'google-auth-library';
import { now, resetNow, setNow } from './clock.js';
import { one, openDb, wipe, type DB } from './db.js';
import { ApiError, err } from './errors.js';
import {
  balance,
  buyItem,
  createPlayer,
  getPlayer,
  hideBanner,
  historyView,
  latestRoundId,
  meView,
  ownedItemIds,
  type PlayerRow,
  resultsView,
  setBannerMessage,
  setDisplayName,
  signIn,
  stateView,
  statsView,
  submitPick,
  avatarOf,
} from './game.js';
import { checkBannerMessage, checkDisplayName } from './moderation.js';
import { settleDue } from './settle.js';
import { CATALOG, findItem, SLOTS, type Avatar } from './shop.js';

/** Response header carrying a new / current session token (see DEPLOY_CONTRACT.md). */
export const SESSION_HEADER = 'X-Session-Token';
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/; // 32 random bytes, base64url

export function newToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

/** Only this hash is stored in the database. */
export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export interface GoogleIdentity {
  sub: string;
  email: string | null;
}

export interface AppOptions {
  /** Use this database (caller owns it: it is not closed with the app). */
  db?: DB;
  /** Otherwise open this one (default env DATABASE_URL; see db.ts resolveDatabaseUrl). */
  databaseUrl?: string;
  adminToken?: string;
  devAuth?: boolean;
  googleClientId?: string;
  /** Comma-separated allow-list of browser origins (default env CORS_ORIGIN). */
  corsOrigin?: string;
  rateLimit?: boolean;
  rateLimitMax?: number;
  logger?: boolean;
  /** Fastify trustProxy setting; default from env TRUST_PROXY, else loopback + private networks. */
  trustProxy?: string;
  /**
   * Test-only control endpoints (POST /api/test/clock, POST /api/test/reset) for the
   * Playwright e2e suite. Default: env E2E_TEST_CONTROL=1 and DEV_AUTH=1, and never when
   * NODE_ENV=production.
   */
  testControl?: boolean;
  /** Override Google ID-token verification (tests). */
  verifyGoogleToken?: (credential: string, clientId: string) => Promise<GoogleIdentity>;
}

declare module 'fastify' {
  interface FastifyRequest {
    player: PlayerRow;
    /** Raw bearer token of the current session (never stored server-side). */
    sessionToken: string;
    sessionHash: string;
  }
}

const PLACEHOLDER_SECRETS = new Set(['change-me', 'change-me-to-a-long-random-string', 'dev-insecure-secret-change-me']);

/** "https://a.github.io/LowQue/, https://lowque.in" → ["https://a.github.io", "https://lowque.in"] */
export function parseCorsOrigins(v: string): string[] {
  const out: string[] = [];
  for (const raw of v.split(',')) {
    const s = raw.trim();
    if (!s) continue;
    let origin = s.replace(/\/+$/, '');
    try {
      origin = new URL(s).origin; // an Origin header never has a path or trailing slash
    } catch {
      /* keep as typed */
    }
    if (!out.includes(origin)) out.push(origin);
  }
  return out;
}

function envBool(v: string | undefined): boolean {
  return v === '1' || v === 'true' || v === 'yes';
}

export async function buildApp(opts: AppOptions = {}): Promise<FastifyInstance & { db: DB }> {
  const isProduction = process.env.NODE_ENV === 'production';
  const db = opts.db ?? (await openDb(opts.databaseUrl));
  let adminToken = opts.adminToken ?? process.env.ADMIN_TOKEN ?? '';
  // A placeholder admin token in production would be guessable: treat it as "admin disabled".
  if (isProduction && (adminToken.length < 16 || PLACEHOLDER_SECRETS.has(adminToken))) adminToken = '';
  // Dev sign-in lets anyone claim any email, so it can never be on in production.
  const devAuth = !isProduction && (opts.devAuth ?? envBool(process.env.DEV_AUTH));
  const googleClientId = opts.googleClientId ?? process.env.GOOGLE_CLIENT_ID ?? '';
  const corsOrigins = parseCorsOrigins(opts.corsOrigin ?? process.env.CORS_ORIGIN ?? (isProduction ? '' : 'http://localhost:5173'));
  const rateLimitOn = opts.rateLimit ?? process.env.NODE_ENV !== 'test';
  const rateLimitMax = opts.rateLimitMax ?? 60;
  const isProd = isProduction;
  const testControl = !isProd && (opts.testControl ?? (envBool(process.env.E2E_TEST_CONTROL) && devAuth));

  const googleClient = new OAuth2Client();
  const verifyGoogle =
    opts.verifyGoogleToken ??
    (async (credential: string, clientId: string): Promise<GoogleIdentity> => {
      const ticket = await googleClient.verifyIdToken({ idToken: credential, audience: clientId });
      const payload = ticket.getPayload();
      if (!payload?.sub) throw new Error('no sub');
      return { sub: payload.sub, email: payload.email ?? null };
    });

  // Which hops may set X-Forwarded-For (used for the per-IP rate limit). Trusting every hop would
  // let any client dodge the limit with a fake header, so by default only loopback and private
  // networks (a reverse proxy on the same host / platform network) are trusted. TRUST_PROXY can
  // be "true", "false", a hop count (e.g. "3": trust the 3 nearest hops — what Render needs, see
  // README), or a comma-separated list of IPs/CIDRs/presets (loopback, uniquelocal...).
  const trustProxy = parseTrustProxy(opts.trustProxy ?? process.env.TRUST_PROXY) as any;
  const app = Fastify({ logger: opts.logger ?? false, trustProxy }) as unknown as FastifyInstance & {
    db: DB;
  };
  app.decorate('db', db);

  if (isProduction && corsOrigins.length === 0) {
    app.log.warn('CORS_ORIGIN is empty: browsers on other origins (e.g. GitHub Pages) cannot call this API.');
  }
  // Bearer tokens, no cookies: credentials stay off. Unlisted origins get no CORS headers at all.
  await app.register(cors, {
    // A function (not the array) so that unlisted origins get no CORS headers whatsoever.
    origin: (origin: string | undefined, cb: (e: Error | null, o: string | false) => void) =>
      cb(null, origin && corsOrigins.includes(origin) ? origin : false),
    credentials: false,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Authorization', 'Content-Type'],
    exposedHeaders: [SESSION_HEADER],
    maxAge: 600,
  });

  // Tolerate empty JSON bodies (e.g. POST /api/auth/logout with content-type json).
  app.removeContentTypeParser('application/json');
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => {
    const text = typeof body === 'string' ? body : body.toString('utf8');
    if (text.trim() === '') return done(null, {});
    try {
      done(null, JSON.parse(text));
    } catch {
      done(err(400, 'invalid_request', 'Malformed JSON.'), undefined);
    }
  });

  app.setErrorHandler((e: any, _req, reply) => {
    if (e instanceof ApiError) {
      return reply.status(e.status).send({ error: e.code, message: e.message });
    }
    const status = typeof e?.statusCode === 'number' && e.statusCode >= 400 && e.statusCode < 500 ? e.statusCode : 500;
    if (status === 500) app.log.error(e);
    const code = status === 413 ? 'payload_too_large' : status === 415 ? 'unsupported_media_type' : status === 500 ? 'internal' : 'invalid_request';
    return reply.status(status).send({ error: code, message: status === 500 ? 'Something broke.' : String(e?.message ?? code) });
  });

  app.setNotFoundHandler((_req, reply) => {
    reply.status(404).send({ error: 'not_found', message: 'No such endpoint.' });
  });

  // ---- rate limiting: 60 POSTs / minute / IP ----
  const hits = new Map<string, number[]>();
  if (rateLimitOn) {
    const sweep = setInterval(() => {
      const cutoff = Date.now() - 60_000;
      for (const [ip, ts] of hits) {
        const kept = ts.filter((t) => t > cutoff);
        if (kept.length) hits.set(ip, kept);
        else hits.delete(ip);
      }
    }, 60_000);
    sweep.unref();
    app.addHook('onClose', async () => clearInterval(sweep));
  }

  // ---- per-request: settle, rate limit, session ----
  app.addHook('onRequest', async (req: FastifyRequest, reply: FastifyReply) => {
    if (!req.url.startsWith('/api/') || req.method === 'OPTIONS') return;
    if (req.url === '/api/health' || req.url.startsWith('/api/health?')) return; // fast, no session, no settlement

    await settleDue(db, now());

    if (rateLimitOn && req.method === 'POST') {
      const t = Date.now();
      const list = (hits.get(req.ip) ?? []).filter((x) => x > t - 60_000);
      if (list.length >= rateLimitMax) {
        hits.set(req.ip, list);
        throw err(429, 'rate_limited', 'Slow down a little.');
      }
      list.push(t);
      hits.set(req.ip, list);
    }

    if (req.url.startsWith('/api/admin/') || req.url.startsWith('/api/test/')) return;

    // Authorization: Bearer <token>. Missing / malformed / unknown → brand-new guest session.
    const m = /^Bearer\s+(\S+)\s*$/i.exec(req.headers.authorization ?? '');
    const token = m?.[1];
    if (token && TOKEN_RE.test(token)) {
      const hash = hashToken(token);
      const player = await one<PlayerRow>(
        db,
        'SELECT p.* FROM sessions s JOIN players p ON p.id = s.player_id WHERE s.token_hash = $1',
        [hash],
      );
      if (player) {
        req.player = player;
        req.sessionToken = token;
        req.sessionHash = hash;
        return;
      }
    }
    await newGuestSession(req, reply);
  });

  async function newGuestSession(req: FastifyRequest, reply: FastifyReply) {
    const t = now();
    const token = newToken();
    const hash = hashToken(token);
    const player = await db.tx(async (q) => {
      const p = await createPlayer(q, t);
      await q.query('INSERT INTO sessions (token_hash, player_id, created_at) VALUES ($1, $2, $3)', [hash, p.id, t.toISOString()]);
      return p;
    });
    req.player = player;
    req.sessionToken = token;
    req.sessionHash = hash;
    reply.header(SESSION_HEADER, token);
  }

  const fresh = async (req: FastifyRequest): Promise<PlayerRow> => (await getPlayer(db, req.player.id))!;
  const body = (req: FastifyRequest): Record<string, unknown> =>
    req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? (req.body as Record<string, unknown>) : {};

  // ---------------------------------------------------------------- routes

  // Render health check: quick, creates no session, and proves the database answers.
  app.get('/api/health', async (req, reply) => {
    try {
      await db.query('SELECT 1');
      return { ok: true, db: true };
    } catch (e) {
      req.log.error(e, 'health: database ping failed');
      return reply.status(503).send({ ok: false, db: false });
    }
  });

  app.get('/api/state', async (req) => stateView(db, await fresh(req), now()));

  app.post('/api/pick', async (req, reply) => {
    const result = await submitPick(db, req.player.id, body(req).number, now());
    return reply.status(201).send(result);
  });

  app.get('/api/results/latest', async (req) => {
    const t = now();
    const id = await latestRoundId(db, t);
    if (!id) throw err(404, 'not_revealed', 'No rounds have been revealed yet.');
    return resultsView(db, id, req.player.id, t);
  });

  app.get<{ Params: { roundId: string } }>('/api/results/:roundId', async (req) =>
    resultsView(db, req.params.roundId, req.player.id, now()),
  );

  app.get('/api/stats', async (req) => statsView(db, req.player.id, now()));

  // ---- me ----
  app.get('/api/me', async (req) => meView(db, await fresh(req), now()));

  app.patch('/api/me', async (req) => {
    const c = checkDisplayName(body(req).displayName);
    if (!c.ok) throw err(400, c.code, c.reason);
    await setDisplayName(db, req.player.id, c.name);
    return meView(db, await fresh(req), now());
  });

  app.put('/api/me/avatar', async (req) => {
    const b = body(req);
    const owned = await ownedItemIds(db, req.player.id);
    const current = avatarOf(await fresh(req));
    const next = { ...current } as Avatar;
    for (const slot of SLOTS) {
      const v = b[slot];
      if (v === undefined) continue; // missing part keeps current value
      if (typeof v !== 'string' || !findItem(`${slot}:${v}`)) throw err(400, 'invalid_avatar', `Unknown ${slot}.`);
      if (!owned.has(`${slot}:${v}`)) throw err(403, 'not_owned', `You don't own ${slot}:${v}.`);
      next[slot] = v;
    }
    await db.query('UPDATE players SET avatar_bg = $1, avatar_face = $2, avatar_hat = $3, avatar_eyes = $4 WHERE id = $5', [
      next.bg,
      next.face,
      next.hat,
      next.eyes,
      req.player.id,
    ]);
    return meView(db, await fresh(req), now());
  });

  app.get('/api/me/history', async (req) => historyView(db, req.player.id));

  // ---- shop ----
  app.get('/api/shop', async (req) => {
    const p = await fresh(req);
    const owned = await ownedItemIds(db, p.id);
    return {
      items: CATALOG.map((i) => ({ id: i.id, slot: i.slot, value: i.value, price: i.price, owned: owned.has(i.id) })),
      coins: await balance(db, p.id),
      coinsPending: !p.google_sub,
      avatar: avatarOf(p),
    };
  });

  app.post('/api/shop/buy', async (req) => {
    const p = await fresh(req);
    if (!p.google_sub) throw err(401, 'sign_in_required', 'Sign in with Google to spend coins.');
    const itemId = body(req).itemId;
    const item = typeof itemId === 'string' ? findItem(itemId) : undefined;
    if (!item) throw err(404, 'unknown_item', 'No such item.');
    const coins = await buyItem(db, p.id, item, now());
    return { ok: true, itemId: item.id, coins };
  });

  // ---- banner ----
  app.post('/api/banner/message', async (req) => {
    const message = await setBannerMessage(db, await fresh(req), body(req).message, now(), checkBannerMessage);
    return { ok: true, message };
  });

  app.post('/api/admin/banner/hide', async (req) => {
    const token = req.headers['x-admin-token'];
    if (!adminToken || typeof token !== 'string' || !safeEqual(token, adminToken)) {
      throw err(401, 'unauthorized', 'Bad admin token.');
    }
    const b = body(req);
    await hideBanner(db, b.roundId, b.what);
    return { ok: true };
  });

  // ---- auth ----
  // Sign-in keeps the same token (the session now points at the account), so requests already in
  // flight with that token stay valid. The token is echoed in the body and X-Session-Token anyway.
  const signedInReply = async (req: FastifyRequest, reply: FastifyReply) => {
    const p = (await one<PlayerRow>(
      db,
      'SELECT p.* FROM sessions s JOIN players p ON p.id = s.player_id WHERE s.token_hash = $1',
      [req.sessionHash],
    ))!;
    reply.header(SESSION_HEADER, req.sessionToken);
    return { me: await meView(db, p, now()), token: req.sessionToken };
  };

  app.post('/api/auth/google', async (req, reply) => {
    if (!googleClientId) throw err(501, 'google_not_configured', 'Google sign-in is not configured.');
    const credential = body(req).credential;
    if (typeof credential !== 'string' || !credential) throw err(400, 'invalid_request', 'Missing credential.');
    let identity: GoogleIdentity;
    try {
      identity = await verifyGoogle(credential, googleClientId);
    } catch {
      throw err(401, 'invalid_credential', 'Google sign-in failed.');
    }
    await signIn(db, req.sessionHash, req.player.id, identity.sub, identity.email, now());
    return signedInReply(req, reply);
  });

  app.post('/api/auth/dev', async (req, reply) => {
    if (!devAuth) throw err(404, 'not_found', 'Dev auth is disabled.');
    const email = body(req).email;
    if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+$/.test(email.trim())) {
      throw err(400, 'invalid_request', 'Expected { email, name }.');
    }
    const e = email.trim().toLowerCase();
    await signIn(db, req.sessionHash, req.player.id, `dev:${e}`, e, now());
    return signedInReply(req, reply);
  });

  app.post('/api/auth/logout', async (req, reply) => {
    await db.query('DELETE FROM sessions WHERE token_hash = $1', [req.sessionHash]);
    await newGuestSession(req, reply);
    return { me: await meView(db, req.player, now()), token: req.sessionToken };
  });

  // ---- test-only control endpoints (e2e). Never registered in production. ----
  if (testControl) {
    app.post('/api/test/clock', async (req) => {
      const v = body(req).now;
      if (v === null || v === undefined || v === '') resetNow();
      else if (typeof v === 'string' && !Number.isNaN(Date.parse(v))) setNow(v);
      else throw err(400, 'invalid_request', 'Expected { now: ISO string | null }.');
      return { now: now().toISOString() };
    });
    app.post('/api/test/reset', async (req) => {
      hits.clear();
      if (body(req).seed) {
        const { seed } = await import('./seed.js');
        return { ok: true, ...(await seed(db, now())) };
      }
      await wipe(db);
      return { ok: true };
    });
  }

  app.addHook('onClose', async () => {
    if (!opts.db) await db.close();
  });

  return app;
}

function parseTrustProxy(v: string | undefined): boolean | string | number {
  const t = (v ?? '').trim();
  if (t === '') return 'loopback,linklocal,uniquelocal';
  if (t === 'true') return true;
  if (t === 'false') return false;
  if (/^\d+$/.test(t)) return Number(t); // number of proxy hops in front of the app
  return t;
}

function safeEqual(a: string, b: string): boolean {
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}
