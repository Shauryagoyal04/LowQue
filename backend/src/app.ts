import crypto from 'node:crypto';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import { OAuth2Client } from 'google-auth-library';
import { now, resetNow, setNow } from './clock.js';
import { openDb, type DB } from './db.js';
import { ApiError, err } from './errors.js';
import {
  balance,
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

export const SESSION_COOKIE = 'lq_sid';
const SESSION_MAX_AGE_S = 400 * 24 * 60 * 60;

export interface GoogleIdentity {
  sub: string;
  email: string | null;
}

export interface AppOptions {
  db?: DB;
  databasePath?: string;
  sessionSecret?: string;
  adminToken?: string;
  devAuth?: boolean;
  googleClientId?: string;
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
    sessionId: string;
  }
}

const PLACEHOLDER_SECRETS = new Set(['change-me', 'change-me-to-a-long-random-string', 'dev-insecure-secret-change-me']);

function envBool(v: string | undefined): boolean {
  return v === '1' || v === 'true' || v === 'yes';
}

export async function buildApp(opts: AppOptions = {}): Promise<FastifyInstance & { db: DB }> {
  const db = opts.db ?? openDb(opts.databasePath ?? process.env.DATABASE_PATH ?? './data/lowque.db');
  const isProduction = process.env.NODE_ENV === 'production';
  const sessionSecret = opts.sessionSecret ?? process.env.SESSION_SECRET ?? 'dev-insecure-secret-change-me';
  if (isProduction && (sessionSecret.length < 32 || PLACEHOLDER_SECRETS.has(sessionSecret))) {
    throw new Error('SESSION_SECRET must be set to a random string of at least 32 characters in production.');
  }
  let adminToken = opts.adminToken ?? process.env.ADMIN_TOKEN ?? '';
  // A placeholder admin token in production would be guessable: treat it as "admin disabled".
  if (isProduction && (adminToken.length < 16 || PLACEHOLDER_SECRETS.has(adminToken))) adminToken = '';
  // Dev sign-in lets anyone claim any email, so it can never be on in production.
  const devAuth = !isProduction && (opts.devAuth ?? envBool(process.env.DEV_AUTH));
  const googleClientId = opts.googleClientId ?? process.env.GOOGLE_CLIENT_ID ?? '';
  const corsOrigin = opts.corsOrigin ?? process.env.CORS_ORIGIN ?? 'http://localhost:5173';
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
  // be "true", "false", or a comma-separated list of IPs/CIDRs/presets (loopback, uniquelocal...).
  const app = Fastify({ logger: opts.logger ?? false, trustProxy: parseTrustProxy(opts.trustProxy ?? process.env.TRUST_PROXY) }) as unknown as FastifyInstance & {
    db: DB;
  };
  app.decorate('db', db);

  await app.register(cookie, { secret: sessionSecret });
  await app.register(cors, {
    origin: corsOrigin.split(',').map((s) => s.trim()),
    credentials: true,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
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
    if (!req.url.startsWith('/api/')) return;

    settleDue(db, now());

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

    if (req.url === '/api/health' || req.url.startsWith('/api/admin/') || req.url.startsWith('/api/test/')) return;

    const raw = req.cookies[SESSION_COOKIE];
    if (raw) {
      const un = req.unsignCookie(raw);
      if (un.valid && un.value) {
        const row = db.prepare('SELECT player_id FROM sessions WHERE id = ?').get(un.value) as { player_id: string } | undefined;
        const player = row ? getPlayer(db, row.player_id) : undefined;
        if (player) {
          req.player = player;
          req.sessionId = un.value;
          return;
        }
      }
    }
    newGuestSession(req, reply);
  });

  function newGuestSession(req: FastifyRequest, reply: FastifyReply) {
    const t = now();
    const sid = crypto.randomBytes(32).toString('base64url');
    const player = db.transaction(() => {
      const p = createPlayer(db, t);
      db.prepare('INSERT INTO sessions (id, player_id, created_at) VALUES (?, ?, ?)').run(sid, p.id, t.toISOString());
      return p;
    })();
    req.player = player;
    req.sessionId = sid;
    reply.setCookie(SESSION_COOKIE, sid, {
      signed: true,
      httpOnly: true,
      sameSite: 'lax',
      secure: isProd,
      path: '/',
      maxAge: SESSION_MAX_AGE_S,
    });
  }

  const fresh = (req: FastifyRequest): PlayerRow => getPlayer(db, req.player.id)!;
  const body = (req: FastifyRequest): Record<string, unknown> =>
    req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? (req.body as Record<string, unknown>) : {};

  // ---------------------------------------------------------------- routes

  app.get('/api/health', async () => ({ ok: true }));

  app.get('/api/state', async (req) => stateView(db, fresh(req), now()));

  app.post('/api/pick', async (req, reply) => {
    const result = submitPick(db, req.player.id, body(req).number, now());
    return reply.status(201).send(result);
  });

  app.get('/api/results/latest', async (req) => {
    const t = now();
    const id = latestRoundId(db, t);
    if (!id) throw err(404, 'not_revealed', 'No rounds have been revealed yet.');
    return resultsView(db, id, req.player.id, t);
  });

  app.get<{ Params: { roundId: string } }>('/api/results/:roundId', async (req) =>
    resultsView(db, req.params.roundId, req.player.id, now()),
  );

  app.get('/api/stats', async (req) => statsView(db, req.player.id, now()));

  // ---- me ----
  app.get('/api/me', async (req) => meView(db, fresh(req), now()));

  app.patch('/api/me', async (req) => {
    const c = checkDisplayName(body(req).displayName);
    if (!c.ok) throw err(400, c.code, c.reason);
    setDisplayName(db, req.player.id, c.name);
    return meView(db, fresh(req), now());
  });

  app.put('/api/me/avatar', async (req) => {
    const b = body(req);
    const owned = ownedItemIds(db, req.player.id);
    const current = avatarOf(fresh(req));
    const next = { ...current } as Avatar;
    for (const slot of SLOTS) {
      const v = b[slot];
      if (v === undefined) continue; // missing part keeps current value
      if (typeof v !== 'string' || !findItem(`${slot}:${v}`)) throw err(400, 'invalid_avatar', `Unknown ${slot}.`);
      if (!owned.has(`${slot}:${v}`)) throw err(403, 'not_owned', `You don't own ${slot}:${v}.`);
      next[slot] = v;
    }
    db.prepare('UPDATE players SET avatar_bg = ?, avatar_face = ?, avatar_hat = ?, avatar_eyes = ? WHERE id = ?').run(
      next.bg,
      next.face,
      next.hat,
      next.eyes,
      req.player.id,
    );
    return meView(db, fresh(req), now());
  });

  app.get('/api/me/history', async (req) => historyView(db, req.player.id));

  // ---- shop ----
  app.get('/api/shop', async (req) => {
    const p = fresh(req);
    const owned = ownedItemIds(db, p.id);
    return {
      items: CATALOG.map((i) => ({ id: i.id, slot: i.slot, value: i.value, price: i.price, owned: owned.has(i.id) })),
      coins: balance(db, p.id),
      coinsPending: !p.google_sub,
      avatar: avatarOf(p),
    };
  });

  app.post('/api/shop/buy', async (req) => {
    const p = fresh(req);
    if (!p.google_sub) throw err(401, 'sign_in_required', 'Sign in with Google to spend coins.');
    const itemId = body(req).itemId;
    const item = typeof itemId === 'string' ? findItem(itemId) : undefined;
    if (!item) throw err(404, 'unknown_item', 'No such item.');
    const t = now();
    db.transaction(() => {
      if (ownedItemIds(db, p.id).has(item.id)) throw err(409, 'already_owned', 'You already own that.');
      if (balance(db, p.id) < item.price) throw err(402, 'not_enough_coins', 'Not enough coins.');
      db.prepare("INSERT INTO coin_tx (player_id, amount, reason, round_id, created_at) VALUES (?, ?, 'purchase', NULL, ?)").run(
        p.id,
        -item.price,
        t.toISOString(),
      );
      db.prepare('INSERT INTO owned_items (player_id, item_id, created_at) VALUES (?, ?, ?)').run(p.id, item.id, t.toISOString());
    })();
    return { ok: true, itemId: item.id, coins: balance(db, p.id) };
  });

  // ---- banner ----
  app.post('/api/banner/message', async (req) => {
    const message = setBannerMessage(db, fresh(req), body(req).message, now(), checkBannerMessage);
    return { ok: true, message };
  });

  app.post('/api/admin/banner/hide', async (req) => {
    const token = req.headers['x-admin-token'];
    if (!adminToken || typeof token !== 'string' || !safeEqual(token, adminToken)) {
      throw err(401, 'unauthorized', 'Bad admin token.');
    }
    const b = body(req);
    hideBanner(db, b.roundId, b.what);
    return { ok: true };
  });

  // ---- auth ----
  app.post('/api/auth/google', async (req) => {
    if (!googleClientId) throw err(501, 'google_not_configured', 'Google sign-in is not configured.');
    const credential = body(req).credential;
    if (typeof credential !== 'string' || !credential) throw err(400, 'invalid_request', 'Missing credential.');
    let identity: GoogleIdentity;
    try {
      identity = await verifyGoogle(credential, googleClientId);
    } catch {
      throw err(401, 'invalid_credential', 'Google sign-in failed.');
    }
    signIn(db, req.sessionId, req.player.id, identity.sub, identity.email, now());
    const p = db.prepare('SELECT p.* FROM sessions s JOIN players p ON p.id = s.player_id WHERE s.id = ?').get(req.sessionId) as PlayerRow;
    return { me: meView(db, p, now()) };
  });

  app.post('/api/auth/dev', async (req) => {
    if (!devAuth) throw err(404, 'not_found', 'Dev auth is disabled.');
    const email = body(req).email;
    if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+$/.test(email.trim())) {
      throw err(400, 'invalid_request', 'Expected { email, name }.');
    }
    const e = email.trim().toLowerCase();
    signIn(db, req.sessionId, req.player.id, `dev:${e}`, e, now());
    const p = db.prepare('SELECT p.* FROM sessions s JOIN players p ON p.id = s.player_id WHERE s.id = ?').get(req.sessionId) as PlayerRow;
    return { me: meView(db, p, now()) };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    db.prepare('DELETE FROM sessions WHERE id = ?').run(req.sessionId);
    newGuestSession(req, reply);
    return { me: meView(db, req.player, now()) };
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
      const { wipe } = await import('./db.js');
      hits.clear();
      if (body(req).seed) {
        const { seed } = await import('./seed.js');
        return { ok: true, ...seed(db, now()) };
      }
      wipe(db);
      return { ok: true };
    });
  }

  app.addHook('onClose', async () => {
    if (!opts.db) db.close();
  });

  return app;
}

function parseTrustProxy(v: string | undefined): boolean | string {
  const t = (v ?? '').trim();
  if (t === '') return 'loopback,linklocal,uniquelocal';
  if (t === 'true') return true;
  if (t === 'false') return false;
  return t;
}

function safeEqual(a: string, b: string): boolean {
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}
