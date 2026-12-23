# Lowque

A free daily game: everyone picks one positive whole number per round, and the **lowest number
picked by exactly one player** wins. Picking closes at 23:00 IST and the results are revealed every
night at 23:11 IST. The winner gets 1,000 coins and the winner banner for a day, the next nine
solo numbers get 100 coins each, and every other solo number gets 10. Coins only buy avatar
items. They can't be bought, cashed out or transferred.

The full product and API contract is in [`SPEC.md`](SPEC.md). Backend details are in
[`backend/README.md`](backend/README.md).

```
lowque/
  backend/    Fastify 5 + TypeScript + Postgres (pg; PGlite locally and in tests) (port 8787), vitest
  frontend/   Vite 6 + React 19 + TypeScript (port 5173, proxies /api -> 8787), vitest
  e2e/        Playwright end-to-end tests (real browser, real backend)
```

## Prerequisites

- Node.js 22 or newer (and npm 10+)
- Nothing else locally: without `DATABASE_URL` the backend uses PGlite (embedded Postgres) in
  `backend/data/pglite`

## Setup

```bash
npm install                                   # installs both workspaces
cp backend/.env.example backend/.env          # then edit ADMIN_TOKEN
cp frontend/.env.example frontend/.env        # leave it all empty locally (dev sign-in, /api proxy)
npm run seed                                  # optional: 40 fake players, 14 revealed rounds
npm run dev                                   # backend on :8787 and frontend on :5173
```

Open http://localhost:5173. With `DEV_AUTH=1` and no Google client ID, "Save with Google" opens a
dev sign-in form where any email signs you in. Use this only for local work.

## Testing

```bash
npm test               # backend + frontend unit tests (vitest)
npm run test:e2e       # Playwright end-to-end tests (starts its own backends, Vite and a prod build)
npm run test:all       # both
npm run build          # type-check + build backend (dist/) and frontend (frontend/dist/)
```

- `backend/test/contract.test.ts` checks the exact JSON keys of every endpoint against SPEC
  section 7, so any drift between the backend and the frontend shows up there first.
- The e2e suite (`playwright.config.ts`, `e2e/*.spec.ts`) starts the backend with a seeded PGlite
  database in a temp directory (`DATABASE_URL=pglite://<dir>`, wiped at each run), `DEV_AUTH=1`,
  `FAKE_NOW` and the test-only clock endpoint on port 8788. It also starts the Vite dev server on
  port 5174, with its `/api` proxy pointed at that backend, as in local dev. Sessions are bearer
  tokens in `localStorage`; specs that call the API directly use `api(page)` from `e2e/helpers.ts`,
  which sends the page's token. The tests use a 390x844 mobile viewport and save a screenshot of
  each screen to `e2e/screenshots/`.
- `e2e/prod.spec.ts` checks the deployed shape: it runs `vite build` with `VITE_BASE_PATH=/LowQue/`
  and `VITE_API_BASE` pointing at its own backend on another origin (no proxy, CORS only), serves
  `dist/` like GitHub Pages (unknown paths get `404.html` with status 404), and covers deep links,
  dev sign-in, token persistence, CORS, and a cold start (backend down when the page loads, started
  ~5 s later: the "waking up the server" copy shows and the page recovers without a reload).
- Browser: Playwright's own Chromium is used when it is installed (`npx playwright install
  chromium`). If it is not installed, the config falls back to a system Chrome at
  `/usr/bin/google-chrome`. To use a different browser, set `PW_CHROME_PATH=/path/to/chrome`.
- Ports can be changed with `E2E_API_PORT` / `E2E_WEB_PORT`.

### Trying different phases by hand (FAKE_NOW)

The backend reads the time from `FAKE_NOW` (an ISO instant) when it is set. IST is UTC+05:30.

| FAKE_NOW (UTC)           | IST            | What you see                                    |
|--------------------------|----------------|-------------------------------------------------|
| `2026-12-14T10:00:00Z`   | 15:30          | pick view (keypad), banner = last night's winner |
| `2026-12-14T17:35:00Z`   | 23:05          | closed: countdown to the 23:11 reveal           |
| `2026-12-14T17:45:00Z`   | 23:15          | results first, then "PICK FOR TOMORROW"         |
| `2026-12-14T18:35:00Z`   | 00:05 (15 Dec) | pick view for the new day                       |

```bash
# in backend/.env (or inline), then reseed so the data lines up with that time:
FAKE_NOW=2026-12-14T17:45:00Z npm run seed
FAKE_NOW=2026-12-14T17:45:00Z npm run dev
```

The frontend countdowns use the server's `now`, so they stay correct with a fake clock.

## Environment variables

Backend (`backend/.env`):

| var | meaning |
|---|---|
| `PORT` | HTTP port (default 8787) |
| `DATABASE_URL` | `postgres://...` (Neon in production, required there), `pglite://<dir>` or `pglite://memory`. Unset = PGlite in `./data/pglite` |
| `GOOGLE_CLIENT_ID` | Google OAuth Web client ID. If it is empty, `/api/auth/google` returns 501 |
| `ADMIN_TOKEN` | value for the `x-admin-token` header on `POST /api/admin/banner/hide` |
| `DEV_AUTH` | `1` enables `POST /api/auth/dev` (fake sign-in). It is always off when `NODE_ENV=production` |
| `CORS_ORIGIN` | allowed browser origins, comma-separated (only matters if the frontend is on a different origin) |
| `FAKE_NOW` | freeze the clock at an ISO instant (testing only) |
| `TRUST_PROXY` | which hops may set `X-Forwarded-For` for the per-IP rate limit. Empty = loopback + private networks |
| `NODE_ENV` | `production` requires `DATABASE_URL`, forces dev sign-in off and checks the admin token; `test` turns the rate limit off |

Frontend (`frontend/.env`):

| var | meaning |
|---|---|
| `VITE_GOOGLE_CLIENT_ID` | the same Google OAuth Web client ID. If it is empty, the dev sign-in form is shown |
| `VITE_API_BASE` | backend origin, e.g. `https://lowque-api.onrender.com`. Empty = same origin (local dev: the Vite server proxies `/api` to `:8787`) |
| `VITE_BASE_PATH` | path the site is served under: `/` locally and on a custom domain, `/LowQue/` for `https://<user>.github.io/LowQue/`. Empty = `/` |

All `VITE_*` values are baked into the bundle at build time (they are public, so never put a
secret in one).

- **Locally** they come from `frontend/.env` (or the shell). Leave `VITE_API_BASE` and
  `VITE_BASE_PATH` empty and `npm run dev` just works through the proxy.
- **On Render** the `lowque` static site in `render.yaml` builds on every push to `main` and
  sets them in the Blueprint (`VITE_API_BASE`, `VITE_GOOGLE_CLIENT_ID`, `VITE_BASE_PATH=/`).
  Change them in the static site's *Environment* tab if needed (a change triggers a rebuild).
  When you attach a custom domain, add the new origin to the backend's `CORS_ORIGIN` and to the
  Google client's authorised JavaScript origins. The app also still works under a sub-path
  (e.g. GitHub Pages at `/LowQue/`) by setting `VITE_BASE_PATH`.

How the frontend talks to the backend:

- **Auth is a bearer token, not a cookie.** The token lives in `localStorage['lowque.token']`
  (memory if storage is blocked) and goes out as `Authorization: Bearer ...` on every request; any
  `X-Session-Token` response header replaces it. Until the first response hands back a session,
  calls are sent one at a time so a fresh visitor never gets two guest accounts.
- **Cold starts.** The free backend sleeps when idle. If a request is still pending after 3 s the
  loading box says "waking up the server... free hosting, big dreams", and network errors and
  502/503/504 responses are retried with backoff for up to 90 s before the error box shows.
- **Deep links** work on Pages because the build copies `dist/index.html` to `dist/404.html`,
  and `public/.nojekyll` stops Jekyll from touching the output.

## Keys you need for production

1. **Google OAuth client ID** (`GOOGLE_CLIENT_ID` and `VITE_GOOGLE_CLIENT_ID`, same value):
   1. Go to https://console.cloud.google.com/, then create or select a project.
   2. Open *APIs & Services > OAuth consent screen* (in the newer console this is
      *Google Auth Platform > Branding / Audience*). Choose **External**, then enter the app name
      (Lowque), a support email and a developer contact email. The default scopes
      (`openid`, `email`, `profile`) are all the app needs. Publish the app, or add test users
      while it is in testing.
   3. Open *APIs & Services > Credentials > Create credentials > OAuth client ID* (or
      *Google Auth Platform > Clients > Create client*) and choose **Web application**.
   4. Under **Authorised JavaScript origins**, add `http://localhost:5173` and your production
      origin, for example `https://lowque.example.com`. Google Identity Services ID tokens do not
      need redirect URIs.
   5. Copy the client ID (`1234-abc.apps.googleusercontent.com`) into both env files. The backend
      checks each ID token's signature and audience against it. No client secret is needed.
2. **`DATABASE_URL`**: a Postgres connection string (Neon free tier; see `backend/README.md`).
3. **`ADMIN_TOKEN`**: another long random string. Moderators hide a banner or message with:
   ```bash
   curl -X POST https://lowque.example.com/api/admin/banner/hide \
     -H 'content-type: application/json' -H "x-admin-token: $ADMIN_TOKEN" \
     -d '{"roundId":"2026-12-14","what":"message"}'   # or "banner"
   ```

## Deployment notes

- **Hosting.** Frontend on a Render static site and backend on a Render web service (both in
  `render.yaml`), database on Neon Postgres. See `DEPLOY.md` for the step-by-step guide. See `DEPLOY_CONTRACT.md` and `backend/README.md`.
  The backend must list the site's origin in `CORS_ORIGIN`; sessions are bearer tokens, so no
  cookies or same-site setup are involved. The rate limiter is in memory: run one backend process,
  and set `TRUST_PROXY` (Render: `3`) so the per-IP limit sees real client IPs.
- Build and run:
  ```bash
  npm ci && npm run build
  NODE_ENV=production npm start -w backend   # runs backend/dist/index.js in backend/, reading backend/.env
  ```
  Don't set `DEV_AUTH`, `FAKE_NOW` or `E2E_TEST_CONTROL` in production. Dev auth and the test
  routes are refused under `NODE_ENV=production` anyway.
- Settlement runs on every API request and every 30 s, and it is idempotent, so a restart around
  23:11 IST is safe.
- Add the production origin to the Google client's authorised JavaScript origins, or the Google
  button will not load.
# LowQue
