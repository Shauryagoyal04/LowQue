# Deploying LowQue

| Part | Where | Cost |
|---|---|---|
| Website (frontend) | Render static site: https://lowque.onrender.com | Free, never sleeps |
| Game server (backend) | Render web service: https://lowque-api.onrender.com (Singapore) | Free, sleeps after 15 idle minutes |
| Database | Neon Postgres (AWS Singapore) | Free |

Both Render services are defined in `render.yaml` (a Render Blueprint). Every push to `main` redeploys them.

Never commit the Neon connection string or paste it anywhere public. It only goes into Render.

---

## 1. Create (or update) the Blueprint

- **First time:** Render → **New** → **Blueprint** → pick the `LowQue` repo.
- **Already created the API from the Blueprint:** push the latest code, then open the Blueprint in Render (**Blueprints** in the left menu) and click **Manual sync** if it doesn't sync by itself. Render adds the new `lowque` static site.

Values to fill in on the API service (`lowque-api`) when asked:

| Key | Value |
|---|---|
| `DATABASE_URL` | your Neon **pooled** connection string (host contains `-pooler`, ends with `?sslmode=require…`) |
| `GOOGLE_CLIENT_ID` | `604338395028-l80k95jiqsqet4t1vr4g50noqiuhokcf.apps.googleusercontent.com` |
| `CORS_ORIGIN` | `https://lowque.onrender.com` |

The static site (`lowque`) needs nothing: its values are in `render.yaml`.

**If Render gives a service a different URL** (e.g. `lowque-xyz1.onrender.com` because the name was taken):
- different website URL → use it in the API's `CORS_ORIGIN` and in Google's authorised origins;
- different API URL → change `VITE_API_BASE` in the static site's **Environment** tab (saving rebuilds it).

## 2. Check it

1. `https://lowque-api.onrender.com/api/health` → `{"ok":true,"db":true}`.
2. Open **https://lowque.onrender.com** and play. The first visit after 15 quiet minutes takes up to a minute while the server wakes; the page shows "waking up the server…" and retries by itself.

Do **not** run the seed script against Neon: it fills the database with fake players. The real game starts empty, and the first winner appears after the first 11:11 PM reveal.

## 3. Google sign-in

Google Cloud Console → **APIs & Services → Credentials** → your OAuth client:

- **Authorised JavaScript origins**: `https://lowque.onrender.com` (and `http://localhost:5173` for local testing).
- **OAuth consent screen**: while it is in *Testing*, only the Gmail addresses under **Test users** can sign in. Click **Publish app** when everyone should be able to.

## 4. Optional: keep the server awake

Free web services sleep after 15 minutes without traffic. To skip the one-minute wake-up, create a free monitor at **cron-job.org** or **UptimeRobot** that opens `https://lowque-api.onrender.com/api/health` every 10 minutes. One always-on service fits in Render's 750 free hours a month.

## 5. After the first deploy

- **Rate-limit check:** in Render → `lowque-api` → **Logs**, look at the IP address shown for your own requests. If it's your real public IP, `TRUST_PROXY=3` is right. If every request shows the same internal IP, raise it by one; if you can make it show an IP you typed into an `X-Forwarded-For` header, lower it by one. (`backend/README.md` explains this.)
- **Hide a bad banner message:** copy `ADMIN_TOKEN` from Render → `lowque-api` → Environment, then:

  ```bash
  curl -X POST https://lowque-api.onrender.com/api/admin/banner/hide \
    -H "x-admin-token: <ADMIN_TOKEN>" -H "content-type: application/json" \
    -d '{"roundId":"2026-12-22","what":"message"}'
  ```

  Use `"what":"banner"` to hide the whole banner.
- **Turn off GitHub Pages** if you set it up earlier: repo → Settings → Pages → Source: **None**, or just leave it unused.

## 6. Adding your own domain later (e.g. lowque.in)

1. **Website:** Render → `lowque` static site → Settings → **Custom Domains** → add `lowque.in` (and `www.lowque.in`). Add the DNS records Render shows at your registrar.
2. **Server:** Render → `lowque-api` → Settings → **Custom Domains** → add `api.lowque.in`, and add its CNAME record.
3. Update settings:
   - `lowque-api` `CORS_ORIGIN`: `https://lowque.in,https://www.lowque.in,https://lowque.onrender.com`
   - `lowque` static site `VITE_API_BASE`: `https://api.lowque.in`
   - Google OAuth client: add `https://lowque.in` and `https://www.lowque.in`.

## Troubleshooting

- **Site stuck on "waking up the server…" for more than a minute:** usually `CORS_ORIGIN` on `lowque-api` doesn't exactly match the website's URL (browsers report a CORS block as a network error). Also check `VITE_API_BASE` on the static site and that `lowque-api` is live.
- **Google button says the origin isn't allowed:** add the website URL to the OAuth client's Authorised JavaScript origins (changes can take a few minutes).
- **Only you can sign in:** the consent screen is still in Testing; add test users or publish it.
- **`/stats` or `/glow-up` shows "Not Found" when opened directly:** the static site's rewrite rule (`/*` → `/index.html`) is missing; it comes from `render.yaml`, or add it under the site's **Redirects/Rewrites**.

## Limits of the free setup

- Render free web service: sleeps after 15 idle minutes (about 1 minute to wake), 750 free hours a month. Upgrade `lowque-api` to a paid instance if cold starts bother players; nothing else changes.
- Render static site: free, served from a CDN, doesn't sleep.
- Neon free: small storage, which is plenty for this game. The database pauses when idle and wakes in under a second.
