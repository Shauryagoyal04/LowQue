# Lowque backend

Fastify 5 + TypeScript (ESM) + Postgres (`pg`). Implements the API in `../SPEC.md`, with the
bearer-token auth of `../DEPLOY_CONTRACT.md`. Production: Render free web service + Neon Postgres.
Local dev and tests: [PGlite](https://pglite.dev) (Postgres compiled to WASM, in-process) — no
database to install.

## Run locally (zero setup)

```bash
npm install                   # from repo root (workspaces)
cp backend/.env.example backend/.env   # optional; defaults work
npm run seed -w backend       # optional: 40 fake players, 14 revealed rounds (wipes data!)
npm run dev -w backend        # http://localhost:8787 (tsx watch)
npm test -w backend           # vitest, each test file on an in-memory PGlite
npm run build -w backend && npm start -w backend
```

With `DATABASE_URL` unset, dev uses PGlite persisted in `backend/data/pglite` (git-ignored; delete
the folder to start over). PGlite is single-process: **stop the dev server before `npm run seed`**
(both open the same data directory).

To use a real Postgres locally instead, set `DATABASE_URL=postgres://...` (e.g. your Neon dev
branch). The schema is created / migrated automatically on startup.

## Deploy (Render + Neon)

1. Neon: create a project, copy the **pooled** connection string
   (`postgresql://...-pooler...neon.tech/neondb?sslmode=require&channel_binding=require`).
2. Render: New → Blueprint → this repo (uses `../render.yaml`). Set `DATABASE_URL`,
   `CORS_ORIGIN` (e.g. `https://shauryagoyal04.github.io`, later add `,https://your.domain`) and
   `GOOGLE_CLIENT_ID` (optional). `ADMIN_TOKEN` is generated; read it in the Render dashboard.
3. Optional demo data: `DATABASE_URL=... NODE_ENV=production npm run seed -w backend -- --force`
   from your machine (**wipes** the database; refuses without `--force` when NODE_ENV=production).

Render free sleeps after ~15 min without traffic (the first request then takes ~1 min). That is
fine: settlement is lazy — every API request first settles any round whose reveal has passed —
and the 30 s timer is only a bonus while awake. The service has an ephemeral disk, so all state
lives in Postgres.

## Env vars

| var | meaning |
|---|---|
| `PORT`, `HOST` | listen address (default `8787`, `0.0.0.0`; Render injects `PORT`) |
| `DATABASE_URL` | `postgres://…` / `postgresql://…` → `pg` Pool; `pglite://<dir>` or `pglite://memory` → PGlite. Unset: production = startup error, `NODE_ENV=test` = in-memory PGlite, otherwise `pglite://./data/pglite` |
| `PG_POOL_MAX` | pg pool size (default 5) |
| `GOOGLE_CLIENT_ID` | empty → `/api/auth/google` returns 501 |
| `ADMIN_TOKEN` | header `x-admin-token` for `/api/admin/banner/hide`; in production a placeholder (`change-me`…) or < 16 chars disables admin |
| `DEV_AUTH=1` | enables `/api/auth/dev` (forced off in production) |
| `CORS_ORIGIN` | comma-separated allow-list of origins; paths/trailing slashes are stripped (`https://x.github.io/LowQue/` → `https://x.github.io`). Default `http://localhost:5173` in dev, nothing in production |
| `FAKE_NOW` | ISO instant; freezes the clock (e.g. `2026-12-14T17:35:00Z` = 23:05 IST, closed phase) |
| `TRUST_PROXY` | which hops may set `X-Forwarded-For` (per-IP rate limit): empty = loopback + private networks, a number = that many hops, `true` = all (spoofable), or a list of IPs/CIDRs |
| `NODE_ENV=production` | `DATABASE_URL` required; verified TLS to Postgres; `DEV_AUTH` off; weak `ADMIN_TOKEN` ignored; no test-control routes |

TLS: `sslmode=require` (Neon) or `NODE_ENV=production` → `ssl: { rejectUnauthorized: true }`;
`sslmode=disable` turns TLS off explicitly.

`TRUST_PROXY` on Render: Render's edge only *appends* to `X-Forwarded-For` (it never strips a
client-supplied value), so trusting everything would let anyone dodge the rate limit. `render.yaml`
sets `3` (the number of hops Render users report in front of a web service). After deploying, check
a request log line: `req.remoteAddress` should be your own public IP. If it shows a Render/Cloudflare
address instead, raise the number by one; if sending `X-Forwarded-For: 1.2.3.4` with curl makes it
show `1.2.3.4`, lower it by one.

Test-only: with `E2E_TEST_CONTROL=1` **and** `DEV_AUTH=1` (and never under `NODE_ENV=production`)
the server also exposes `POST /api/test/clock { now: ISO | null }` and
`POST /api/test/reset { seed: boolean }`, used by the Playwright suite in `../e2e`.

Tests against a real Postgres: `TEST_DATABASE_URL=postgres://user@host:5432/db npm test -w backend`
(each test file gets its own throw-away schema).

## Sessions (bearer tokens)

- Send `Authorization: Bearer <token>` on every request.
- No / malformed / unknown token → a new guest player + session; the token comes back in the
  `X-Session-Token` response header (CORS-exposed). Store it and send it from then on.
- Tokens are 32 random bytes (base64url, 43 chars); only their SHA-256 is stored (`sessions.token_hash`).
- `POST /api/auth/google|dev` → `{ me, token }` + `X-Session-Token`. Sign-in keeps the **same**
  token (the session now points at the account, also after a merge), so requests already in
  flight stay valid. `POST /api/auth/logout` deletes the session and returns a **new** guest token.
- `GET /api/health` → `{ ok: true, db: true }` (503 `{ ok: false, db: false }` when the DB is
  down); it creates no session and does no settlement.

## Layout

| file | role |
|---|---|
| `src/clock.ts` | `now()` honouring `FAKE_NOW`; test-only `setNow()` / `resetNow()` |
| `src/time.ts` | pure IST round logic (`roundIdAt`, `phaseAt`, `defaultViewAt`, `closesAt`, `revealAt`, …) |
| `src/db.ts` | `Q`/`DB` interface (`query`, `exec`, `tx`), `pg` and PGlite adapters, schema migrations (`schema_migrations`), `openDb()`, `wipe()` |
| `src/settle.ts` | idempotent settlement (one transaction + `pg_advisory_xact_lock`); runs on every `/api` request and every 30 s |
| `src/game.ts` | domain logic: players, picks/streaks, sign-in merge, purchases, banner, results, stats |
| `src/moderation.ts` | word filter, banner-message and display-name validation |
| `src/names.ts` | guest name generator (`CosmicMango42`) |
| `src/shop.ts` | avatar catalogue |
| `src/app.ts` | `buildApp(opts)` → Fastify instance (no listen); used by tests via `app.inject` |
| `src/index.ts` | listens on `PORT`, 30 s settlement timer, graceful shutdown (closes the pool) |
| `src/seed.ts` | wipes and reseeds the DB (deterministic) |

## Concurrency

- Settlement: one transaction holding a transaction-scoped advisory lock; `rounds.id` is the
  primary key, so a round can never be paid twice. A cheap lock-free check runs first on each request.
- Picks: the player row is locked (`FOR NO KEY UPDATE`) and `UNIQUE (player_id, round_id)` is the
  backstop → concurrent double picks give one 201 and one 409 `already_picked`.
- Purchases: player row locked for the check-then-spend; `owned_items` primary key stops double buys.
- Sign-in / merge: takes the settlement lock too, so a merge never races a payout.

## Notes for API consumers (beyond SPEC.md)

- `GET /api/me`, `PATCH /api/me`, `PUT /api/me/avatar` return the same `me` object as `/api/state`.
- `POST /api/auth/dev|google|logout` return `{ me, token }` (see Sessions).
- `POST /api/shop/buy` → `{ ok: true, itemId, coins }`. `POST /api/banner/message` → `{ ok: true, message }`.
- `PUT /api/me/avatar` accepts partial bodies (missing slots keep their current value).
- During the closed phase (23:00–23:11 IST) `openRound` is the round awaiting reveal, so
  `openRound.revealAt` is the countdown target and `myPick` is your pick in it.
- `banner.hidden: true` means an admin hid the banner (the frontend should not show it);
  `message` is `null` whenever the message or banner is hidden.
- Banner message errors: length/empty/links/emails/phone numbers → `message_invalid`;
  word filter → `message_blocked` (also returned if an admin already removed the message).
  A guest winner gets `401 sign_in_required`; anyone else `403 not_banner_holder`.
- `/api/me/history` and `/api/stats` only include revealed rounds (nothing about the open round leaks).
- `favouriteRange` buckets: `"1-10"` (1–9), `"10-20"`, `"20-30"`, … , `"100+"`.
- Other error codes: `400 invalid_request` (malformed JSON / missing fields), `401 unauthorized`
  (admin token), `401 invalid_credential` (Google token), `404 not_found`, `429 rate_limited`.
- Once any round has been settled, every revealed day gets a round row even with zero picks, so
  the banner shows `{ noWinner: true }` after a quiet day rather than stale data.
- Merge conflict in an already-settled round: the guest's pick stays in the round anonymously
  (`displayName: "someone"`) so published counts don't change, and its rewards are dropped.
