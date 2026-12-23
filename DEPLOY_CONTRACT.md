# Deploy refactor contract (backend <-> frontend)

Target hosting: frontend on GitHub Pages (static), backend on Render free web service, database on Neon Postgres.

## Auth: bearer session tokens (replaces the lq_sid cookie)
- Every API request may send `Authorization: Bearer <token>`.
- If the header is missing or the token is invalid/unknown, the backend creates a guest player + session (as before) and returns the new token in the response header `X-Session-Token`.
- The backend ALSO returns `X-Session-Token` whenever the session changes (sign-in via /api/auth/google or /api/auth/dev, merge, logout). Those endpoints additionally include `"token": "<token>"` in their JSON body next to `me`.
- CORS: allow origins listed in `CORS_ORIGIN` (comma-separated, e.g. `https://shauryagoyal04.github.io,https://lowque.in`), allow headers `Authorization, Content-Type`, expose header `X-Session-Token`. No credentials/cookies.
- Tokens: 32 random bytes, base64url. Store only a SHA-256 hash in the DB.
- Cookie support is removed (frontend never sends cookies).
- /api/health creates no session.

## Frontend
- `VITE_API_BASE` (e.g. `https://lowque-api.onrender.com`), default `''` (same origin; the Vite dev proxy still works).
- Token kept in `localStorage['lowque.token']` (fall back to memory if storage throws). Sent on every request. After every response, if `X-Session-Token` is present, store it.
- Concurrency: the first request of a page load must finish (and store the token) before parallel requests fire (keep the existing gate that prevents double guest creation).
- `VITE_BASE_PATH` sets Vite `base` and the router basename (e.g. `/LowQue/` for https://shauryagoyal04.github.io/LowQue/, `/` once a custom domain is attached).
- GitHub Pages SPA routing: copy dist/index.html to dist/404.html at build.
