# Lowque — build spec (shared contract for backend, frontend, tests)

Lowque is a free daily game: everyone picks one positive whole number per round; the LOWEST number picked by EXACTLY ONE player wins. Results reveal every night at 23:11 IST.

Repo layout (npm workspaces):
```
lowque/
  package.json        # workspaces: ["backend","frontend"], scripts: dev, test, build
  SPEC.md
  README.md
  backend/            # Node 22, TypeScript, Fastify 5, Postgres (pg; PGlite locally/in tests), vitest
  frontend/           # Vite 6, React 19, TypeScript, vitest + @testing-library/react
```
Backend dev port 8787. Frontend dev port 5173 with Vite proxy `/api` -> `http://localhost:8787`.
In production the frontend is static (GitHub Pages, optionally under a base path such as `/LowQue/`) and calls the backend on another origin (`VITE_API_BASE`); see DEPLOY_CONTRACT.md.

## 1. Time and rounds (all in IST = UTC+05:30, no DST)

- A round is identified by `roundId` = IST date string `YYYY-MM-DD` of its reveal day.
- Round D: picking opens at (D-1) 23:11:00 IST, closes at D 23:00:00 IST, reveal at D 23:11:00 IST.
- For an instant t, with IST local time L:
  - L < 23:00:00 → phase `open`, open round = today (L's date). Previous round = yesterday (already revealed).
  - 23:00:00 ≤ L < 23:11:00 → phase `closed`, round today closed, not yet revealed; no picking allowed.
  - L ≥ 23:11:00 → phase `open`, today's round is revealed; open round = tomorrow.
- `defaultView` for the home page:
  - `results` when 23:11:00 ≤ L < 24:00:00 (show last night's results first, button "PICK FOR TOMORROW").
  - `countdown` when phase is `closed`.
  - `pick` otherwise.
- The clock must be injectable: backend reads current time from a `clock` module; env `FAKE_NOW` (ISO string) fixes time; tests can call `setNow(date)`.
- Settlement is idempotent: on any request (and on a 30s interval), every round whose reveal time has passed and is unsettled gets settled inside one DB transaction.

## 2. Picks

- One pick per player per round. Final once submitted (second pick → 409 `already_picked`).
- Input: JSON `{ "number": "<string or number>" }`. Must be digits only after trimming; leading zeros stripped ("007" → 7); value ≥ 1; max 9 digits (≤ 999999999). Otherwise 400 `invalid_number`.
- Picking when phase is `closed` → 409 `round_closed`. Server time decides (exactly 23:00:00.000 IST is closed).

## 3. Settlement and rewards

For round R with picks:
- Count picks per number. Unique numbers = numbers with count 1, sorted ascending.
- Tier 1 (winner) = lowest unique: +1000 coins, becomes banner holder for 24h (until next reveal).
- Tier 2 = next 9 lowest unique: +100 each (only those that exist).
- Tier 3 = every other unique: +10 each.
- Non-unique: nothing. If no unique numbers: no winner, no banner (banner shows "no winner last night"), no tier payouts.
- Store per-pick result: `tier` (1|2|3|null), `coins`, `rank` (1-based among uniques, null otherwise).

Streaks (computed at pick time):
- If player's last picked round is the previous round → streak + 1; else streak = 1. After 365 the next pick resets to 1.
- Displayed current streak is 0 if the player's last pick round is older than the previous round and they haven't picked in the open round.
- Milestone bonus paid at pick time when the new streak hits one of 3,7,15,30,50,100,200,300,365: bonus coins = that number.

Coins:
- Ledger table (`coin_tx`): amount, reason (`win_tier1|win_tier2|win_tier3|streak|purchase|merge`), roundId, createdAt. Balance = sum.
- Coins can never be bought, cashed out or transferred between players.
- Guest players earn coins too, but the API marks them `coinsPending: true` until Google sign-in. Spending requires sign-in.

## 4. Players, guests and auth

- Sessions are bearer tokens (no cookies). Clients send `Authorization: Bearer <token>` on every request. A request without a valid token creates a guest player + session and returns the new token in the response header `X-Session-Token`. Session → player id.
- Tokens are 32 random bytes, base64url; the DB stores only their SHA-256 hash. The frontend keeps the token in `localStorage['lowque.token']` (memory fallback if storage throws).
- `X-Session-Token` is also returned whenever the session changes (sign-in, merge, logout). CORS allows the origins in `CORS_ORIGIN`, allows headers `Authorization, Content-Type`, exposes `X-Session-Token`, no credentials.
- Guest gets a generated display name: Adjective + Noun + 2 digits, e.g. `CosmicMango42`, unique.
- Default avatar: `{ bg: "lime", face: "yellow", hat: "none", eyes: "dot" }`.
- `POST /api/auth/google { credential }`: verify Google ID token (google-auth-library, audience `GOOGLE_CLIENT_ID`). If no client id configured → 501 `google_not_configured`.
- Auth endpoints (`/api/auth/google`, `/api/auth/dev`, `/api/auth/logout`) return `{ me, token }`.
- `POST /api/auth/dev { email, name }`: only when env `DEV_AUTH=1` (never with NODE_ENV=production); simulates Google sign-in with `sub = "dev:" + email`. Used by tests and local dev.
- Sign-in merge (guest G signs in to Google identity S):
  - If no player with google sub S exists: G becomes that account (set googleSub, email). Coins stop being pending.
  - If account A exists: move G's coin_tx and picks into A, except if both picked in the same round → A's pick kept, G's dropped. A.streak = max(A, G), lastPickRound = max. Session now points to A. G deleted. Sign-in keeps the same token (the session is re-pointed, not replaced).
- `POST /api/auth/logout`: new guest session (fresh guest) with a new token, returned in the body and `X-Session-Token`.

## 5. Display name, avatar and shop

- `PATCH /api/me { displayName }`: 3–20 chars, letters/digits/underscore only, must pass word filter, unique case-insensitive. Errors 400 `invalid_name`, 400 `name_blocked`, 409 `name_taken`. Allowed for guests too.
- Avatar parts (all colours from the Lowque palette):
  - bg: lime(free), yellow(free), pale(free), pink(60)
  - face: yellow(free), white(free), lime(free), pink(60)
  - hat: none(free), sprout(free), cap(50), bow(80), crown(300)
  - eyes: dot(free), happy(free), shades(120)
- Item ids are `<slot>:<value>` e.g. `hat:crown`.
- `GET /api/shop` → `{ items: [{id, slot, value, price, owned}], coins, coinsPending, avatar }`.
- `POST /api/shop/buy { itemId }` → requires sign-in (401 `sign_in_required`), 404 `unknown_item`, 409 `already_owned`, 402 `not_enough_coins`. Writes negative coin_tx `purchase`.
- `PUT /api/me/avatar { bg, face, hat, eyes }` → each part must be free or owned (403 `not_owned`), unknown value 400 `invalid_avatar`. Guests may only equip free parts.

## 6. Winner banner and moderation

- `POST /api/banner/message { message }`: only the current banner holder (winner of the latest settled round), only while their banner is live; ≤ 60 chars; no links (http, www., .com/.in/.net/.org etc), no emails, no phone numbers (7+ digits); word filter (English, Hindi, Hinglish basics). Errors: 403 `not_banner_holder`, 400 `message_invalid`, 400 `message_blocked`.
- Guest winner: banner shows their name/avatar; message setting requires sign-in (401).
- `POST /api/admin/banner/hide { roundId, what: "message"|"banner" }` with header `x-admin-token: ADMIN_TOKEN` (401 otherwise). Winner keeps coins.
- Default message when none: `null` (frontend shows nothing or a default line).

## 7. Endpoints (JSON, all under /api)

`GET /api/health` → `{ ok: true, db: true }` (pings the database; 503 `{ ok: false, db: false }` if it does not answer). Creates no session.

`GET /api/state` →
```json
{
  "now": "ISO",
  "phase": "open" | "closed",
  "defaultView": "pick" | "results" | "countdown",
  "openRound": { "id": "2026-12-14", "closesAt": "ISO", "revealAt": "ISO", "players": 2418 },
  "lastRoundId": "2026-12-13" | null,
  "myPick": 14 | null,
  "me": { "id": "...", "displayName": "CosmicMango42", "isGuest": true, "avatar": {...}, "coins": 30, "coinsPending": true, "streak": 4 },
  "banner": { "roundId": "...", "winningNumber": 7, "player": { "displayName": "...", "avatar": {...} }, "message": "first try" | null, "hidden": false } | { "roundId": "...", "noWinner": true } | null
}
```
`POST /api/pick { number }` → `{ roundId, number, streak, streakBonus }` (201)

`GET /api/results/latest` and `GET /api/results/:roundId` (only revealed rounds; else 404 `not_revealed`) →
```json
{
  "roundId": "2026-12-13", "players": 2391,
  "winner": { "number": 7, "displayName": "...", "avatar": {...}, "message": "..." } | null,
  "histogram": [{ "n": 1, "count": 312 }, ... up to n=50 ],
  "over50": 214,
  "paid": [{ "number": 11, "displayName": "...", "avatar": {...}, "tier": 2, "coins": 100 }],   // tier 2 only, ascending
  "uniqueCount": 31,
  "mine": { "number": 14, "count": 7, "tier": null, "coins": 0, "streak": 5 } | null
}
```
`histogram` always has 50 entries (count 0 allowed).

`GET /api/stats` →
```json
{
  "mostCrowded": { "number": 1, "count": 312, "roundId": "..." } | null,   // last revealed round
  "recordLow": { "number": 4, "roundId": "..." } | null,                     // lowest winning number ever
  "luckiest": { "number": 7, "wins": 3 } | null,                            // most wins (tie → lower number)
  "cursed": { "number": 13, "picks": 900 } | null,                          // most-picked number in 1..20 that never won
  "heatmap": [{ "n": 1, "count": 5000 }, ... 100 entries],                  // all-time picks 1..100
  "recentWinners": [{ "roundId": "...", "number": 7 | null }],              // last 14 revealed rounds, oldest first; null = no winner
  "hallOfFame": [{ "roundId": "...", "number": 7, "displayName": "...", "avatar": {...} }],  // last 10 winners newest first
  "me": { "played": 23, "wins": 0, "bestFinish": 2 | null, "bestStreak": 9, "coinsEarned": 240, "uniqueCount": 4, "favouriteRange": "10-20" | null }
}
```
`GET /api/me`, `PATCH /api/me`, `PUT /api/me/avatar`, `GET /api/me/history` → `[{ roundId, number, count, tier, coins }]` newest first.

`GET /api/shop`, `POST /api/shop/buy`, `POST /api/banner/message`, `POST /api/admin/banner/hide`, `POST /api/auth/google`, `POST /api/auth/dev`, `POST /api/auth/logout`.

Error shape: `{ "error": "<code>", "message": "<human text>" }` with the status codes above.

Rate limit: 60 req/min per IP on POST routes (in-memory) → 429 `rate_limited`. Disabled when NODE_ENV=test.

## 8. Env (backend/.env.example)
```
PORT=8787
DATABASE_URL=                # postgres://... (Neon in production), pglite://<dir>, pglite://memory; unset = pglite ./data/pglite (NODE_ENV=test: memory; production: required)
GOOGLE_CLIENT_ID=
ADMIN_TOKEN=change-me
DEV_AUTH=1
CORS_ORIGIN=http://localhost:5173   # comma-separated allowed origins
FAKE_NOW=
TRUST_PROXY=
```
Frontend (frontend/.env.example, baked in at build time): `VITE_GOOGLE_CLIENT_ID=`, `VITE_API_BASE=` (backend origin; empty = same origin / dev proxy), `VITE_BASE_PATH=` (Vite base + router basename, e.g. `/LowQue/`; empty = `/`). The build also writes `dist/404.html` (a copy of index.html) for GitHub Pages deep links.

Seed script `npm run seed -w backend` creates ~14 past revealed rounds with fake players and picks so every screen has data.

## 9. Visual design (frontend)

Font: Bricolage Grotesque (Google Fonts; weights 500–800, width 75–100). Headings/digits: weight 800, `font-stretch: 75%`.
Palette (only these):
- dark green `#0F3D2E` (ink, dark surfaces), mid green `#2F6B52`, muted green text `#5B6B3A`, soft text on dark `#BFD8B8`
- lime `#CFF24A` (main ground), soft lime `#E6F9A8`, yellow `#FFE14A`, pale yellow `#FFF1A8`, white `#FFFFFF`
- ONE accent: pink `#FF5C9A` (darker pink text `#E0367A`)
Chunky style: 2.5px dark-green borders, keycaps with `box-shadow: 0 4px 0 #0F3D2E`, radius 14–18px, highlight pills (yellow background behind a word). No emoji. Wordmark: "LOW" + yellow pill "QUE", e.g. `LOW<span pill>QUE</span>`.

Screens (mobile-first 390px wide, centered column max 440px on desktop):
1. Pick (lime bg): winner banner strip on top (dark green: winner avatar 52px, "<name> won with <n>" with yellow pill number, quote in lime) → header (wordmark left; right: white pill with my avatar 30px + my name + streak "4d" in pink) → "Go low. Stay lonely." (yellow pill on "lonely.") → big display of typed number (digits alternate yellow/white with 3px dark stroke; "?" when empty) → 3x4 keypad (1–9 alternating white/yellow keys, then "clear", "0", backspace icon on soft lime) → LOCK button (pink when a number is typed: "LOCK 14!", else soft lime "PICK A NUMBER"). Footer: "closes in HH:MM:SS" live countdown + "N playing". Confirm is the lock button itself; after lock show Picked view.
2. Picked (same page after picking): "Locked in. No take-backs." → giant number with pink "LOCKED" stamp → dark card "If you win, this is you on the banner:" avatar + name + "(say something)" → buttons "Glow up" (yellow) and "Save with Google" (pink; hidden when signed in) → "Back at 11:11 PM. Pray nobody copies you." Footer "reveal in HH:MM:SS".
3. Results (dark green bg): "the loneliest number was" → giant yellow number with pink offset shadow + winner avatar 104px, name, "+1,000 coins" pill → dot chart 1..20 (one dot ≈ one person, log scaled stacks, max 12 dots; winner yellow bigger dots, unique lime, mine pink, crowd `#5E9A6E`), numbers row underneath, caption "one dot, one person. a tower means a crowd." → tier-2 avatar chips → my avatar + "You said 14. So did six others." (or "You won!" / "Solo! +100") → big "PICK FOR TOMORROW" button (lime) → links "brag" (copies share text) and "nerd stats". No-winner case: "Nobody was lonely last night." 
4. Countdown (23:00–23:11): big countdown to reveal, "Counting the lonely ones..."
5. Stats "Nerd stats" (pale yellow bg): 4 record rows (big number + witty line), "Where everyone goes" dot grid 1–100 sized by popularity, "The last two weeks" number line of winners, "Hall of fame" rows with avatars, dark "you" card with avatar, played/best streak/coins sentence.
6. Glow up (dress-up) page: live big avatar preview, name field, tabs per slot (Background, Face, Hat, Eyes), item tiles with price or "owned"/"free", buy/equip, coin balance; guests see "Sign in to spend coins" banner.

Copy tone: short, playful, lowercase-friendly. Never explain rules in paragraphs; a "how it works" bottom sheet can hold the 3 rules.

Avatar SVG (viewBox 0 0 64 64), colours map: lime #CFF24A, yellow #FFE14A, pale #FFF1A8, pink #FF5C9A, white #FFFFFF:
```
<circle cx=32 cy=32 r=31 fill=BG stroke=#0F3D2E stroke-width=2/>
<path d="M14 42c0-13 8-23 18-23s18 10 18 23v8c0 4-3 6-6 6H20c-3 0-6-2-6-6z" fill=FACE stroke=#0F3D2E stroke-width=2.5/>
eyes dot:   circles (26,37) r3 and (38,37) r3 fill #0F3D2E
eyes happy: path "M22.5 38q3.5-5 7 0M34.5 38q3.5-5 7 0" stroke 2.5 round
eyes shades: path "M19 33h26" stroke 2.5 + rects (20,33,11x7,rx2.5) (33,33,11x7,rx2.5) fill #0F3D2E
cheeks: circles (21,45) (43,45) r2.6 fill #FF5C9A opacity .8
mouth: path "M28 46q4 4 8 0" stroke 2.5 round
hat crown: path "M20 23l3-12 9 7 9-7 3 12z" fill #FFE14A stroke 2.2 + circle (32,18) r2.4 pink
hat cap:   path "M16 26c1-10 8-14 16-14s15 4 16 14z" fill pink stroke 2.2 + path "M44 26h10" stroke 3
hat bow:   path "M44 18l-9-6v12zM44 18l9-6v12z" fill pink stroke 2 + circle (44,18) r2.6 yellow
hat sprout: path "M32 19c0-7 5-11 12-11 0 7-5 11-12 11zM32 19c0-5-3-8-8-8 0 5 3 8 8 8z" fill lime stroke 2
```
