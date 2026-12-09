# hybrid-white-elephant

A mobile-first web app for running a white elephant gift exchange across a hybrid team. See [CONTEXT.md](CONTEXT.md) for the glossary and the [specification index](spec/README.md) for task-oriented product and engineering requirements.

## Stack

Next.js (TypeScript) on Vercel, Postgres on Neon, Drizzle for queries and migrations, Vitest for tests.

## Develop

```bash
npm install
export DATABASE_URL=postgres://postgres:postgres@localhost:5432/hwe_dev   # any Postgres you can reach
npm run db:migrate
npm run dev
```

Health check: `GET /api/health` returns `{"status":"ok"}` when the database answers.

## Test

```bash
npm run typecheck
npm run test:engine   # pure engine and fake adapters; no database, fast
npm run test:http     # handlers against a throwaway Postgres database, with fake email and photo storage
npm test              # both
npm run test:e2e      # browser tests against the real app (see below)
```

The HTTP tests create and drop their own database. They connect with `TEST_DATABASE_ADMIN_URL`
(default `postgres://postgres:postgres@localhost:5432/postgres`), which must be allowed to create databases.
CI runs the same commands against a Postgres 16 service container.

### Browser tests

Playwright drives a real browser against the real app at the two phone widths we support (320 and 390 px).
`tests/e2e/serve.ts` builds and starts the app with a throwaway migrated database and the fake email and photo
adapters (`E2E_FAKE_ADAPTERS=1`, refused on Vercel), then drops the database when the run ends. Find controls by
role and accessible name (`getByRole`), and use the helpers in `tests/e2e/checks.ts` for the no-sideways-scroll,
44px tap-target and visible-keyboard-focus rules. `seedGame` in `tests/e2e/seed.ts` gives a test a signed-in host
with a game, players and gifts. "Status never shown by colour alone" has no automatic check: each
screen test should assert the status text or icon by role and name, and reviewers check it by eye.

```bash
npm install
npx playwright install chromium   # once; downloads the browser
npm run test:e2e
```

It needs the same Postgres as the HTTP tests (`TEST_DATABASE_ADMIN_URL`, default `postgres://postgres:postgres@localhost:5432/postgres`).
Useful switches:

- `E2E_BROWSER_CHANNEL=chrome` uses the Chrome you already have instead of the downloaded Chromium.
- `E2E_DEV=1` serves with `next dev` rather than a production build, which starts faster.
- `E2E_SKIP_BUILD=1` reuses an existing `.next` build (CI does this after its Build step).
- `E2E_PORT=3200` moves the app off port 3100.
- `npx playwright test --ui` opens the interactive runner; `npx playwright show-report` opens the last HTML report (CI keeps it when a run fails).

## Architecture seams

- `src/engine`: pure game engine. History, command, actor and time in; events or a rejection out. No I/O.
- `src/server`: request handlers that take their dependencies (database, email, photo storage, clock) as arguments, so tests can pass fakes.
- `src/ports` and `src/adapters`: interfaces for email and photo storage, plus in-memory fakes. The deployed photo adapter keeps gift photos privately in Postgres; the email adapter sends through Resend.
- `src/app`: thin Next.js routes that wire production dependencies into the handlers.

## Deploy

See [docs/deploy.md](docs/deploy.md).
