# Deploying LowQue

| Part | Where | Cost |
|---|---|---|
| Website (frontend) | GitHub Pages: https://shauryagoyal04.github.io/LowQue/ | Free |
| Game server (backend) | Render free web service (Singapore) | Free |
| Database | Neon Postgres (AWS Singapore) | Free |

You need: the Neon **pooled** connection string, the Google client ID
`604338395028-l80k95jiqsqet4t1vr4g50noqiuhokcf.apps.googleusercontent.com`, and a Render account signed in with GitHub.

Never commit the Neon connection string or paste it anywhere public. It only goes into Render.

---

## 1. Push the code

```bash
cd ~/Developer/Practice/lowque
git add .
git commit -m "Deploy setup: Postgres, tokens, GitHub Pages, Render"
git push
```

The push starts the **Deploy frontend to GitHub Pages** workflow. Its first run will build a site that can't reach a server yet. That's expected; you'll re-run it in step 4.

## 2. Create the server on Render

1. Render dashboard → **New** → **Blueprint**.
2. Pick the `LowQue` repo. Render reads `render.yaml` and shows a service called `lowque-api`.
3. Fill in the values it asks for:

   | Key | Value |
   |---|---|
   | `DATABASE_URL` | your Neon **pooled** connection string (host contains `-pooler`, ends with `?sslmode=require`) |
   | `GOOGLE_CLIENT_ID` | `604338395028-l80k95jiqsqet4t1vr4g50noqiuhokcf.apps.googleusercontent.com` |
   | `CORS_ORIGIN` | `https://shauryagoyal04.github.io` (no `/LowQue`, no trailing slash) |

   `ADMIN_TOKEN` is generated for you. `NODE_ENV`, `NODE_VERSION` and `TRUST_PROXY` are already set.
4. Click **Apply**. The first build takes a few minutes. The database tables are created automatically on first start.
5. Copy the service URL from the top of the service page, e.g. `https://lowque-api.onrender.com` (Render may add a suffix if the name is taken).
6. Open `<service URL>/api/health`. You should see `{"ok":true,"db":true}`.

Do **not** run the seed script against Neon: it fills the database with fake players. The real game starts empty, and the first winner appears after the first 11:11 PM reveal.

## 3. Check Google sign-in settings

In Google Cloud Console → **APIs & Services → Credentials** → your OAuth client:

- **Authorised JavaScript origins** contains `https://shauryagoyal04.github.io` (and `http://localhost:5173` for local testing).
- **OAuth consent screen**: while it is in *Testing*, only the Gmail addresses under **Test users** can sign in. Add yours. Click **Publish app** when you want everyone to be able to sign in.

## 4. Point the website at the server

1. GitHub repo → **Settings → Pages** → Source: **GitHub Actions** (once).
2. **Settings → Secrets and variables → Actions → Variables** tab → **New repository variable**, three times:

   | Name | Value |
   |---|---|
   | `VITE_API_BASE` | your Render service URL, e.g. `https://lowque-api.onrender.com` |
   | `VITE_GOOGLE_CLIENT_ID` | `604338395028-l80k95jiqsqet4t1vr4g50noqiuhokcf.apps.googleusercontent.com` |
   | `VITE_BASE_PATH` | `/LowQue/` |

3. **Actions** tab → **Deploy frontend to GitHub Pages** → **Run workflow**. Wait for the green tick.
4. Open **https://shauryagoyal04.github.io/LowQue/** and play.

The first visit after 15 quiet minutes takes up to a minute while Render wakes the server. The site shows "waking up the server…" and retries on its own.

## 5. After the first deploy

- **Rate-limit check:** in Render → **Logs**, look at the IP address shown for your own requests. If it's your real public IP, `TRUST_PROXY=3` is right. If every request shows the same internal IP, raise it by one; if you can make it show an IP you typed into an `X-Forwarded-For` header, lower it by one. (`backend/README.md` explains this.)
- **Hide a bad banner message:** copy `ADMIN_TOKEN` from Render → Environment, then:

  ```bash
  curl -X POST https://<service URL>/api/admin/banner/hide \
    -H "x-admin-token: <ADMIN_TOKEN>" -H "content-type: application/json" \
    -d '{"roundId":"2026-12-22","what":"message"}'
  ```

  Use `"what":"banner"` to hide the whole banner.
- **Every push to `main`** re-tests and redeploys both the website (GitHub Actions) and the server (Render auto-deploy).

## 6. Adding your own domain later (e.g. lowque.in)

1. **Website:** GitHub repo → Settings → Pages → **Custom domain** → `lowque.in`. At your domain registrar, add the DNS records GitHub shows (A records for the root domain, or a CNAME to `shauryagoyal04.github.io` for `www`). Tick **Enforce HTTPS** once it's available.
2. **Server:** Render service → Settings → **Custom Domains** → add `api.lowque.in`, then add the CNAME record Render shows at your registrar.
3. Update settings:
   - Render `CORS_ORIGIN`: `https://lowque.in,https://www.lowque.in,https://shauryagoyal04.github.io`
   - GitHub variables: `VITE_API_BASE` = `https://api.lowque.in`, `VITE_BASE_PATH` = `/`
   - Google OAuth client: add `https://lowque.in` and `https://www.lowque.in` to Authorised JavaScript origins.
4. Re-run the Pages workflow.

## Troubleshooting

- **Site stuck on "waking up the server…" for more than a minute:** usually `CORS_ORIGIN` on Render doesn't exactly match `https://shauryagoyal04.github.io` (browsers report a CORS block as a network error). Also check `VITE_API_BASE` has no typo and the Render service is live.
- **Google button says the origin isn't allowed:** add the site origin in the OAuth client's Authorised JavaScript origins (changes can take a few minutes).
- **Only you can sign in:** the consent screen is still in Testing; add test users or publish it.

## Limits of the free setup

- Render free: sleeps after 15 minutes without traffic (about 1 minute to wake) and has 750 free hours a month, enough for one always-on service. Upgrade the plan in Render if cold starts start to annoy players; nothing else changes.
- Neon free: small storage, which is plenty for this game. The database pauses when idle and wakes in under a second.
