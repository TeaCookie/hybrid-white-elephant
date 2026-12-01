import { defineConfig } from "@playwright/test";

const port = process.env.E2E_PORT ?? "3100";

/**
 * Browser tests run against the real app, started by tests/e2e/serve.ts with a throwaway Postgres
 * database and fake email and photo adapters. Every test runs at both phone widths we support.
 *
 * Locally you can reuse an installed Chrome instead of downloading Chromium: E2E_BROWSER_CHANNEL=chrome.
 */
const channel = process.env.E2E_BROWSER_CHANNEL || undefined;

export default defineConfig({
  testDir: "./tests/e2e",
  testMatch: "**/*.spec.ts",
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://localhost:${port}`,
    channel,
    trace: "retain-on-failure",
    hasTouch: true,
  },
  projects: [
    { name: "phone-320", use: { browserName: "chromium", viewport: { width: 320, height: 640 } } },
    { name: "phone-390", use: { browserName: "chromium", viewport: { width: 390, height: 844 } } },
  ],
  webServer: {
    command: "npx tsx tests/e2e/serve.ts",
    url: `http://localhost:${port}/api/health`,
    reuseExistingServer: false,
    timeout: 300_000,
    gracefulShutdown: { signal: "SIGTERM", timeout: 15_000 },
    stdout: "pipe",
    stderr: "pipe",
  },
});
