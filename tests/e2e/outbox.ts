import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect } from "@playwright/test";
import { readOutbox } from "../../src/adapters/fake-email";
import type { EmailMessage } from "../../src/ports/email";

/** Where the app's fake email writes every message it "sends" during a browser test run. One file per app port. */
export const outboxFile = join(tmpdir(), `hwe-e2e-outbox-${process.env.E2E_PORT ?? "3100"}.jsonl`);

/** The newest email sent to `to`, waiting briefly for it to arrive. */
export async function lastEmailTo(to: string): Promise<EmailMessage> {
  let found: EmailMessage | undefined;
  await expect
    .poll(() => {
      found = readOutbox(outboxFile).filter((message) => message.to === to).at(-1);
      return found !== undefined;
    }, { message: `no email was sent to ${to}` })
    .toBe(true);
  return found!;
}

/** The first link in an email that goes to `path` on the app, as a path the browser can open (with its query). */
export function linkIn(message: EmailMessage, path: string): string {
  const match = message.text.match(new RegExp(`https?://[^\\s]+${path.replace(/[/]/g, "\\/")}\\?[^\\s]+`));
  expect(match, `the email has no ${path} link`).not.toBeNull();
  const url = new URL(match![0]);
  return `${url.pathname}${url.search}`;
}
