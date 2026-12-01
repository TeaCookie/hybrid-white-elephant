import { randomBytes } from "node:crypto";
import postgres from "postgres";
import { runMigrations } from "../src/db/migrate";

/** Any Postgres you may create databases on; the default matches the CI service and a local dev server. */
export const adminUrl =
  process.env.TEST_DATABASE_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";

export type ThrowawayDatabase = { url: string; drop: () => Promise<void> };

/** Creates a uniquely named, fully migrated database. `drop` removes it and must be called when done. */
export async function createThrowawayDatabase(prefix = "hwe_test"): Promise<ThrowawayDatabase> {
  const name = `${prefix}_${randomBytes(6).toString("hex")}`;
  const admin = postgres(adminUrl, { max: 1 });
  await admin.unsafe(`CREATE DATABASE ${name}`);

  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  try {
    await runMigrations(url.toString());
  } catch (error) {
    await admin.unsafe(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await admin.end();
    throw error;
  }

  return {
    url: url.toString(),
    drop: async () => {
      await admin.unsafe(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      await admin.end();
    },
  };
}
