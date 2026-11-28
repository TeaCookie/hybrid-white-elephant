import { emailSends, type EmailKind } from "@/db/schema";
import type { Deps } from "./deps";
import { describeError } from "./handlers";
import { decryptEmail, optOutToken, type OptOutKind } from "./member-crypto";

/** The part of a member row the mailer needs. */
export type Mailable = { id: string; gameId: string; emailCiphertext: string | null; emailsStoppedAt: Date | null };

export function optOutLink(deps: Deps, kind: OptOutKind, memberId: string): string {
  const token = optOutToken(deps.emailKeys, kind, memberId);
  return `${deps.baseUrl}/optout?member=${memberId}&kind=${kind}&token=${token}`;
}

/**
 * Sends one email to a member. Every email ends with both opt-out links and the privacy notice.
 * Nothing is sent once the member has stopped emails or removed themselves. Returns whether it was sent.
 * A sent email is counted against its game (kind and time only) for the host's "sent today" figure.
 */
export async function sendToMember(
  deps: Deps,
  member: Mailable,
  kind: EmailKind,
  subject: string,
  body: string,
): Promise<boolean> {
  if (member.emailsStoppedAt || !member.emailCiphertext) return false;
  const footer = [
    "--",
    `To stop all emails for this game, open: ${optOutLink(deps, "stop-emails", member.id)}`,
    `To remove me and delete my email now, open: ${optOutLink(deps, "remove-me", member.id)}`,
    `How we handle your email: ${deps.baseUrl}/privacy`,
  ].join("\n");
  await deps.email.send({
    to: decryptEmail(deps.emailKeys, member.emailCiphertext),
    subject,
    text: `${body}\n\n${footer}`,
  });
  try {
    await deps.db.insert(emailSends).values({ gameId: member.gameId, kind, sentAt: deps.now() });
  } catch (error) {
    // The email is already gone; a failed tally must not turn that into an error for the caller.
    console.error("member-mail: could not record a sent email", describeError(error));
  }
  return true;
}
