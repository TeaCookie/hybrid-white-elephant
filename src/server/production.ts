import { FakeEmailSender } from "@/adapters/fake-email";
import { FakePhotoStorage } from "@/adapters/fake-photo-storage";
import { PostgresPhotoStorage } from "@/adapters/postgres-photo-storage";
import { ResendEmailSender } from "@/adapters/resend-email";
import { createDb } from "@/db/client";
import type { EmailSender } from "@/ports/email";
import type { Deps } from "./deps";
import type { EmailKeys } from "./member-crypto";

function productionEmail(): EmailSender {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  if (!apiKey || !from) throw new Error("RESEND_API_KEY and EMAIL_FROM must be set");
  return new ResendEmailSender(apiKey, from);
}

/** Origin used in emailed links: APP_URL if set, otherwise the Vercel production domain. */
function productionBaseUrl(): string {
  const explicit = process.env.APP_URL ?? process.env.VERCEL_PROJECT_PRODUCTION_URL;
  if (!explicit) throw new Error("APP_URL is not set");
  const origin = explicit.startsWith("http") ? explicit : `https://${explicit}`;
  return origin.replace(/\/+$/, "");
}

function secretKey(name: string): Buffer {
  const value = process.env[name];
  const key = value ? Buffer.from(value, "base64") : null;
  if (!key || key.length !== 32) throw new Error(`${name} must be 32 random bytes, base64-encoded`);
  return key;
}

/** Read on first use, so the health check needs only DATABASE_URL. */
function productionEmailKeys(): EmailKeys {
  return { encryptionKey: secretKey("EMAIL_ENCRYPTION_KEY"), lookupKey: secretKey("EMAIL_LOOKUP_KEY") };
}

/**
 * Browser tests run the real app with E2E_FAKE_ADAPTERS=1, which swaps email and photo storage for the
 * in-memory fakes so nothing leaves the machine. It is refused on Vercel so it can never reach a deployment.
 * E2E_EMAIL_OUTBOX names a file the fake email also writes to, so the tests can follow emailed links.
 */
function useFakeAdapters(): boolean {
  if (process.env.E2E_FAKE_ADAPTERS !== "1") return false;
  if (process.env.VERCEL) throw new Error("E2E_FAKE_ADAPTERS must not be set on Vercel");
  return true;
}

let cached: Deps | undefined;

/** Dependencies for the deployed app. The database connection is created once per server instance. */
export function productionDeps(): Deps {
  if (cached) return cached;
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  // Email and the base URL are read on first use, so the health check needs only DATABASE_URL.
  const { db } = createDb(url);
  const fakes = useFakeAdapters();
  cached = {
    db,
    email: fakes ? new FakeEmailSender({ outboxFile: process.env.E2E_EMAIL_OUTBOX || undefined }) : { send: (message) => productionEmail().send(message) },
    photos: fakes ? new FakePhotoStorage() : new PostgresPhotoStorage(db),
    now: () => new Date(),
    get baseUrl() {
      return productionBaseUrl();
    },
    cronSecret: process.env.CRON_SECRET,
    get emailKeys() {
      return productionEmailKeys();
    },
  };
  return cached;
}
