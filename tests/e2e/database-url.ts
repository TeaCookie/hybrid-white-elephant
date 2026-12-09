import { tmpdir } from "node:os";
import { join } from "node:path";

/** Where serve.ts leaves the address of its throwaway database, so tests can seed it. One file per app port. */
export const databaseUrlFile = join(tmpdir(), `hwe-e2e-database-${process.env.E2E_PORT ?? "3100"}.url`);
