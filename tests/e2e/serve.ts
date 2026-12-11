import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { rmSync, writeFileSync } from "node:fs";
import { createThrowawayDatabase } from "../throwaway-db";
import { databaseUrlFile } from "./database-url";
import { outboxFile } from "./outbox";

/**
 * Starts the real app for the browser tests: a throwaway migrated database, fake email and photo
 * adapters, and fresh secrets. Playwright runs this as its web server and stops it when the run ends,
 * which drops the database.
 *
 * E2E_PORT picks the port (default 3100). E2E_DEV=1 serves with `next dev` instead of a production build.
 * E2E_SKIP_BUILD=1 reuses an existing `.next` build (CI builds once, earlier in the job).
 */
const port = process.env.E2E_PORT ?? "3100";
const dev = process.env.E2E_DEV === "1";

const database = await createThrowawayDatabase("hwe_e2e");
writeFileSync(databaseUrlFile, database.url, { mode: 0o600 });
rmSync(outboxFile, { force: true });

const env = {
  ...process.env,
  DATABASE_URL: database.url,
  E2E_FAKE_ADAPTERS: "1",
  E2E_EMAIL_OUTBOX: outboxFile,
  APP_URL: `http://localhost:${port}`,
  EMAIL_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
  EMAIL_LOOKUP_KEY: randomBytes(32).toString("base64"),
  NEXT_TELEMETRY_DISABLED: "1",
};

function run(args: string[]) {
  // Run next directly (not through npx) so stopping this process stops the server too.
  return spawn(process.execPath, ["node_modules/next/dist/bin/next", ...args], { env, stdio: "inherit" });
}

if (!dev && process.env.E2E_SKIP_BUILD !== "1") {
  const build = run(["build"]);
  const code = await new Promise<number | null>((resolve) => build.on("exit", resolve));
  if (code !== 0) {
    await database.drop();
    process.exit(code ?? 1);
  }
}

const server = run([dev ? "dev" : "start", "--port", port]);

let stopping = false;
async function stop(code: number) {
  if (stopping) return;
  stopping = true;
  server.kill("SIGTERM");
  rmSync(databaseUrlFile, { force: true });
  rmSync(outboxFile, { force: true });
  await database.drop();
  process.exit(code);
}

server.on("exit", (code) => void stop(code ?? 0));
process.on("SIGTERM", () => void stop(0));
process.on("SIGINT", () => void stop(0));
