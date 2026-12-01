import type { TestProject } from "vitest/node";
import { createThrowawayDatabase } from "./throwaway-db";

/**
 * Creates a throwaway database for the HTTP-boundary tests, migrates it, and
 * drops it afterwards. Point TEST_DATABASE_ADMIN_URL at any Postgres you may
 * create databases on; the default matches the CI service and a local dev server.
 */
export default async function setup(project: TestProject) {
  const database = await createThrowawayDatabase();
  project.provide("testDatabaseUrl", database.url);
  return database.drop;
}

declare module "vitest" {
  export interface ProvidedContext {
    testDatabaseUrl: string;
  }
}
