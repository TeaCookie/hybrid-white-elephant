import { appendFileSync, existsSync, readFileSync } from "node:fs";
import type { EmailMessage, EmailSender } from "@/ports/email";

/**
 * In-memory EmailSender for tests: records messages instead of sending them.
 *
 * Browser tests run the app in another process, so they cannot see `sent`. Given an `outboxFile`, each message is also
 * appended there as one line of JSON, which the test reads with `readOutbox`.
 */
export class FakeEmailSender implements EmailSender {
  sent: EmailMessage[] = [];
  private readonly outboxFile?: string;

  constructor(options: { outboxFile?: string } = {}) {
    this.outboxFile = options.outboxFile;
  }

  async send(message: EmailMessage): Promise<void> {
    this.sent.push(message);
    if (this.outboxFile) appendFileSync(this.outboxFile, `${JSON.stringify(message)}\n`, { mode: 0o600 });
  }

  reset(): void {
    this.sent = [];
  }
}

/** Every message a FakeEmailSender has appended to `outboxFile`, oldest first. None when the file does not exist yet. */
export function readOutbox(outboxFile: string): EmailMessage[] {
  if (!existsSync(outboxFile)) return [];
  return readFileSync(outboxFile, "utf8")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as EmailMessage);
}
