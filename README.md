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
| Method | Path | Purpose |
|---|---|---|
| POST | `/v1/auth/request-code` | Send a sign-in code (new and existing users) |
| POST | `/v1/auth/verify` | Check the code and start a session |
| POST | `/v1/auth/logout` | End the session |
| GET | `/v1/me` | Current user and profile |
| PUT | `/v1/me/profile` | Create or update the profile |

Request rules in `src/contracts.ts` are copied in `ridexconnect-web`. Change both together.

## Before production
- Add an email provider (the API refuses to send codes in production without one).
- Use a hosted MySQL and a database user that is not `root`.
- The per-address rate limit is in memory: replace it with a shared store on serverless hosting.
- Add the Vercel entry point and set `ALLOWED_ORIGINS` to the app's address.
