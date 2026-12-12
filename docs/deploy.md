# Deploying

Target: Vercel (free plan) with Neon Postgres (free plan).

## One-time setup

1. Create a Neon project and copy its pooled connection string.
2. Import this repository into Vercel (framework preset: Next.js, defaults are fine).
3. In Vercel project settings, add the environment variable `DATABASE_URL` set to the Neon connection string, for Production and Preview.
4. Add the host-account settings, also for Production and Preview:
   - `APP_URL`: the public origin used in emailed links, e.g. `https://<your-app>.vercel.app` (falls back to Vercel's production domain if unset).
   - `RESEND_API_KEY` and `EMAIL_FROM`: a Resend API key and a verified sender such as `Hybrid White Elephant <hello@yourdomain>`.
   - `EMAIL_ENCRYPTION_KEY` and `EMAIL_LOOKUP_KEY`: two different secrets protecting players' email addresses (one encrypts them, the other makes the lookup hash and opt-out links). Each is 32 random bytes, base64-encoded: `openssl rand -base64 32`. Keep them out of logs and backups; losing the encryption key makes stored addresses unreadable, and changing the lookup key breaks existing opt-out links and duplicate-invite detection.
   - `CRON_SECRET`: a long random string (`openssl rand -hex 32`). Vercel sends it when it runs the daily job; without it the job refuses to run.
5. Apply migrations to the Neon database from your machine:

   ```bash
   DATABASE_URL='<neon connection string>' npm run db:migrate
   ```

6. Deploy. Check `https://<your-app>.vercel.app/api/health`: it should return `{"status":"ok"}`.

## Daily job

`vercel.json` runs `GET /api/cron/daily` once a day at 14:00 UTC (on the free plan, any time up to 15:00). It records reminders, pushes overdue turns, sends any turn email still owed and purges games that ended at least 7 days ago, leaving the host only each game's name and end date. A purge cannot be undone. It only runs on the production deployment.

**Set the hour for your office.** One daily run cannot suit every timezone. The job may record a reminder up to two hours before a game's reminder time, so with the default 08:00 reminder and 09:00 to 17:00 day, a run starting at 14:00 UTC lands like this:

| Office clocks | Job runs (local) | Reminder in a game nobody is looking at |
| --- | --- | --- |
| UTC-8, UTC-7 | 06:00 to 08:00 | before the work day |
| UTC-6 to UTC-4 | 08:00 to 11:00 | possibly after work starts, still before the deadline |
| UTC to UTC+1 | 14:00 to 16:00 | in the afternoon |
| UTC+2 and east | 16:00 onwards | may be missed: the turn can be pushed without one |

New games default to the UTC timezone, so set each game's timezone. For an office outside UTC-8 to UTC-7, change the schedule in `vercel.json` so the job runs shortly before the reminder time there. Dashboard polls also apply the clock, so a game people are looking at is reminded on time.

## Email budget

At most 100 emails a day (UTC) are assumed available. Sign-in codes are never held back; "it's your turn" stops at 80 sent and everything else at 60. Host account emails (verification, password reset) are not counted. The limits are in `src/server/email-policy.ts`. The host turns each type of email on or off per game with `PUT /api/games/<id>/email-flags`.

## Gift photos

Photos are resized to about 1600 px on the phone and stored privately in the `gift_photos` table (they are deleted with their game). They are served only through signed links that last 15 minutes and only to signed-in members of that game. No extra service or setting is needed; the links are signed with `EMAIL_LOOKUP_KEY`, so changing that key also invalidates links already handed out (the page fetches fresh ones). If photos ever outgrow the database, implement `PhotoStorage` for object storage and swap it in `src/server/production.ts`.

## Each schema change

Run `npm run db:generate` to create a migration, commit it, then run `npm run db:migrate` against Neon before (or as) the new code goes live.
