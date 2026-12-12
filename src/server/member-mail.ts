import { and, count, eq, gte, isNull, lt, sql } from "drizzle-orm";
import { emailSends, games, hosts, type EmailKind } from "@/db/schema";
import type { Db } from "@/db/client";
import type { Deps } from "./deps";
import { emailEnabled, sendCeiling, utcDay } from "./email-policy";
import { describeError } from "./handlers";
import { decryptEmail, optOutToken, type OptOutKind } from "./member-crypto";

/** The part of a member row the mailer needs. */
export type Mailable = { id: string; gameId: string; emailCiphertext: string | null; emailsStoppedAt: Date | null; hostId?: string | null };

export function optOutLink(deps: Deps, kind: OptOutKind, memberId: string): string {
  const token = optOutToken(deps.emailKeys, kind, memberId);
  return `${deps.baseUrl}/optout?member=${memberId}&kind=${kind}&token=${token}`;
}

type Reader = Pick<Db, "select">;

/** Any fixed number: the advisory lock that makes budgeted sends take turns claiming their place in today's tally. */
const BUDGET_LOCK = 7_140_014;

/** Whether the game's flags and today's budget allow one more email of this kind. */
export async function mayEmail(deps: Deps, db: Reader, gameId: string, kind: EmailKind): Promise<boolean> {
  const [game] = await db
    .select({ flags: games.emailFlags })
    .from(games)
    .where(and(eq(games.id, gameId), isNull(games.purgedAt)));
  if (!game || !emailEnabled(game.flags, kind)) return false;
  const ceiling = sendCeiling(kind);
  if (ceiling === Infinity) return true;
  const { start, end } = utcDay(deps.now());
  // Counted across every game: they share the provider's allowance.
  const [row] = await db
    .select({ n: count() })
    .from(emailSends)
    .where(and(gte(emailSends.sentAt, start), lt(emailSends.sentAt, end)));
  return (row?.n ?? 0) < ceiling;
}

/**
 * Takes a place in today's tally before sending, so sends made at the same moment cannot overrun the budget and a
 * one-off email cannot be claimed twice. Returns the row's id, or null when this email must not be sent.
 */
function claimSend(deps: Deps, gameId: string, kind: EmailKind, dedupeKey: string | null): Promise<number | null> {
  return deps.db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${BUDGET_LOCK})`);
    // Waits out a purge of this game, so the check below sees it and no row is added after the purge has deleted them.
    await tx.select({ id: games.id }).from(games).where(eq(games.id, gameId)).for("key share");
    if (!(await mayEmail(deps, tx, gameId, kind))) return null;
    const [row] = await tx
      .insert(emailSends)
      .values({ gameId, kind, dedupeKey, sentAt: deps.now() })
      .onConflictDoNothing({ target: [emailSends.gameId, emailSends.dedupeKey] })
      .returning({ id: emailSends.id });
    return row?.id ?? null;
  });
}

/**
 * Sends one email to a member. Every email ends with the applicable opt-out links and the privacy notice.
 * Nothing is sent once the member has stopped emails or removed themselves, when the game has this type switched off,
 * or when the daily budget has no room for it. An email with a `dedupeKey` is sent at most once; if the provider
 * refuses it, the claim is dropped so a later check can try again. Returns whether it was sent.
 * A sent email is counted against its game (kind and time only) for the budget and the host's "sent today" figure.
 */
export async function sendToMember(
  deps: Deps,
  member: Mailable,
  kind: EmailKind,
  subject: string,
  body: string,
  { dedupeKey = null }: { dedupeKey?: string | null } = {},
): Promise<boolean> {
  if (member.emailsStoppedAt || !member.emailCiphertext) return false;
  const footer = [
    "--",
    `To stop all emails for this game, open: ${optOutLink(deps, "stop-emails", member.id)}`,
    ...(member.hostId ? [] : [`To remove me and delete my email now, open: ${optOutLink(deps, "remove-me", member.id)}`]),
    `How we handle your email: ${deps.baseUrl}/privacy`,
  ].join("\n");

  let claim: number | null = null;
  try {
    claim = await claimSend(deps, member.gameId, kind, dedupeKey);
    if (claim === null) return false;
  } catch (error) {
    // A sign-in code is never held up by the tally. Anything else waits until it can be counted.
    if (kind !== "sign-in-code") throw error;
    console.error("member-mail: could not record a sign-in code", describeError(error));
  }
  try {
    await deps.email.send({
      to: decryptEmail(deps.emailKeys, member.emailCiphertext),
      subject,
      text: `${body}\n\n${footer}`,
    });
  } catch (error) {
    if (claim !== null) await deps.db.delete(emailSends).where(eq(emailSends.id, claim));
    throw error;
  }
  return true;
}

/**
 * Sends one email to the game's host at their account address, under the same flags, budget and once-only rules as a
 * member's. The host's address is read here and never logged. Returns whether it was sent.
 */
export async function sendToHost(
  deps: Deps,
  gameId: string,
  kind: EmailKind,
  subject: string,
  body: string,
  { dedupeKey = null }: { dedupeKey?: string | null } = {},
): Promise<boolean> {
  const [host] = await deps.db
    .select({ email: hosts.email })
    .from(games)
    .innerJoin(hosts, eq(hosts.id, games.hostId))
    .where(eq(games.id, gameId));
  if (!host) return false;
  const claim = await claimSend(deps, gameId, kind, dedupeKey);
  if (claim === null) return false;
  try {
    await deps.email.send({
      to: host.email,
      subject,
      text: `${body}\n\n--\nYou get this because you host this game. Turn this type of email off under the game's email settings.\nHow we handle your email: ${deps.baseUrl}/privacy`,
    });
  } catch (error) {
    await deps.db.delete(emailSends).where(eq(emailSends.id, claim));
    throw error;
  }
  return true;
}
