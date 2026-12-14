# Lowque backend

Fastify 5 + TypeScript (ESM) + better-sqlite3. Implements the API in `../SPEC.md`.

## Run

```bash
cp .env.example .env          # edit SESSION_SECRET / ADMIN_TOKEN
npm install                   # from repo root (workspaces)
npm run seed -w backend       # optional: ~40 fake players, 14 revealed rounds
npm run dev -w backend        # http://localhost:8787 (tsx watch)
npm test -w backend           # vitest
npm run build -w backend && npm start -w backend
```

Env vars (see `.env.example`): `PORT`, `DATABASE_PATH` (`:memory:` works), `SESSION_SECRET`,
`GOOGLE_CLIENT_ID` (empty → `/api/auth/google` returns 501), `ADMIN_TOKEN`, `DEV_AUTH=1`
(enables `/api/auth/dev`), `CORS_ORIGIN` (comma-separated list allowed), `FAKE_NOW` (ISO instant;
freezes the clock, e.g. `FAKE_NOW=2026-12-14T17:35:00Z` = 23:05 IST, the closed phase),
`TRUST_PROXY` (which hops may set `X-Forwarded-For`; empty = loopback + private networks, `true` = all),
`NODE_ENV=production` (secure cookie; `DEV_AUTH` forced off; refuses to start without a real
`SESSION_SECRET` of 32+ chars; a placeholder/short `ADMIN_TOKEN` disables the admin route).

Test-only: with `E2E_TEST_CONTROL=1` **and** `DEV_AUTH=1` (and never under `NODE_ENV=production`)
the server also exposes `POST /api/test/clock { now: ISO | null }` and
`POST /api/test/reset { seed: boolean }`, used by the Playwright suite in `../e2e`.

## Layout

| file | role |
|---|---|
| `src/clock.ts` | `now()` honouring `FAKE_NOW`; test-only `setNow()` / `resetNow()` |
| `src/time.ts` | pure IST round logic (`roundIdAt`, `phaseAt`, `defaultViewAt`, `closesAt`, `revealAt`, …) |
| `src/db.ts` | schema + migrations (`PRAGMA user_version`), `openDb()`, `wipe()` |
| `src/settle.ts` | idempotent settlement (one transaction); runs on every `/api` request and every 30 s |
| `src/game.ts` | domain logic: players, picks/streaks, sign-in merge, banner, results, stats |
| `src/moderation.ts` | word filter, banner-message and display-name validation |
| `src/names.ts` | guest name generator (`CosmicMango42`) |
| `src/shop.ts` | avatar catalogue |
| `src/app.ts` | `buildApp(opts)` → Fastify instance (no listen); used by tests via `app.inject` |
| `src/index.ts` | listens on `PORT`, starts the 30 s settlement timer |
| `src/seed.ts` | wipes and reseeds the DB (deterministic) |

## Notes for API consumers (beyond SPEC.md)

- `GET /api/me`, `PATCH /api/me`, `PUT /api/me/avatar` return the same `me` object as `/api/state`.
- `POST /api/auth/dev|google|logout` return `{ me }` (the session cookie is updated).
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
