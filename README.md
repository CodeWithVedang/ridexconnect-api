# ridexconnect-api

Backend for app.ridexconnect.app: Hono, Drizzle and MySQL 8.

## Run locally
1. `npm install`
2. Copy `.env.example` to `.env` and fill in the database login and a random `APP_SECRET`.
3. `npm run db:create` then `npm run db:migrate`
4. `npm run dev` (http://localhost:8787)

Sign-in codes are printed in this terminal until an email provider is added.

`npm test` uses a separate `<database>_test` database and wipes it between tests.

After changing `src/db/schema.ts`, run `npm run db:generate` and `npm run db:migrate`.

## Endpoints
All under `/v1`: `auth`, `me`, `rides`, `communities`, `notifications`, `reports`, `users`, `media`, `admin`. See `src/routes`.

Request rules in `src/contracts.ts` are partly copied in `ridexconnect-web`. Change both together.

Make yourself a moderator after signing in once: `npm run make-admin -- you@example.com`

## Going live for free
Free tiers and their terms change, so check each before relying on it.

| Part | Option | Catch |
|---|---|---|
| App (static) | Cloudflare Pages | Vercel's free plan is for non-commercial use only, which matters for a startup |
| API (Node) | Render free web service | Sleeps when idle, so the first request is slow |
| Database | TiDB Cloud Starter, spending limit 0 | Monthly quota. MySQL-compatible, so run the tests on it first |
| Email | Brevo (no domain needed) or Resend (needs a domain) | Daily sending limits |
| Maps | OpenFreeMap, built in | No uptime guarantee |
| Road routes | openrouteservice key | Daily limit. Without a key, distance is a straight line |

Required settings: `DATABASE_URL`, `APP_SECRET`, `ALLOWED_ORIGINS` (the app's address), `NODE_ENV=production`, `TRUST_PROXY=on`, `MAIL_FROM` and one email key. Run `npm run db:migrate` once, then `npm start`.

The session cookie needs the app and API to look like one site. Without a custom domain, make the app's host forward `/v1/*` to the API and leave `VITE_API_URL` empty.

## Limits to know
- Live location is held in one server's memory: run a single instance, and test on real phones before turning it on.
- The per-address rate limit is also per instance.
- Images go to Cloudinary when the three `CLOUDINARY_*` settings are set, otherwise into the database (1 MB each).
