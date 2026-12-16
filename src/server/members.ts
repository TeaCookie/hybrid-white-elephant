import { randomInt, timingSafeEqual } from "node:crypto";
import { and, asc, count, eq, gt, gte, isNotNull, isNull, lt, sql } from "drizzle-orm";
import { decide, deriveBoard, isGiftChoice } from "@/engine";
import { emailSends, gameEvents, games, memberInvites, memberLoginCodes, members, memberSessions } from "@/db/schema";
import { normaliseEmail } from "./accounts";
import type { Deps } from "./deps";
import { loadHistory, rejection } from "./handlers";
import { leaveSeat } from "./leaving";
import { ownGame } from "./own-game";
import { playerIds } from "./game-roster";
import { isPerson, personIn } from "./seats";
import {
  decryptEmail,
  emailLookupHash,
  encryptEmail,
  loginCodeHash,
  verifyOptOutToken,
  type OptOutKind,
} from "./member-crypto";
import { utcDay } from "./email-policy";
import { mayEmail, sendToMember } from "./member-mail";
import { buildCookie, json, readCookie, readObject, UUID } from "./http";
import { hashToken, newToken } from "./passwords";

const MAX_INVITES_PER_REQUEST = 50;
const INVITE_MS = 14 * 24 * 60 * 60 * 1000;
const SESSION_MS = 90 * 24 * 60 * 60 * 1000;
const CODE_MS = 10 * 60 * 1000;
const MAX_CODE_ATTEMPTS = 5;
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
/** Sign-in codes a member may ask for, so a forwarded link cannot be used to flood their inbox or to guess codes. */
const CODES_PER_HOUR = 3;
const CODES_PER_DAY = 10;

/** Said in every email that carries a link, and on the screens that follow it. */
const DO_NOT_FORWARD = "This link is your personal key to your seat. Please do not forward it to anyone.";
const MAX_DISPLAY_NAME = 40;

export const MEMBER_COOKIE = "hwe_member";

/** "not-sent": the game has invites switched off or today's send budget is used up. Inviting again later sends it. */
export type InviteStatus = "invited" | "resent" | "already-joined" | "emails-stopped" | "not-sent" | "invalid";

/**
 * The host invites players by email. They must confirm they have permission to invite these people.
 * Each address gets one seat; inviting an unclaimed address again sends a fresh link, which replaces the old one.
 */
export async function inviteMembers(deps: Deps, hostId: string, gameId: string, request: Request): Promise<Response> {
  if (!UUID.test(gameId)) return json({ error: "not-found" }, 404);
  const body = await readObject(request);
  if (!body) return json({ error: "invalid-json" }, 400);
  if (body.permissionToInvite !== true) return json({ error: "permission-required" }, 422);
  const emails = body.emails;
  if (!Array.isArray(emails) || emails.length === 0 || emails.length > MAX_INVITES_PER_REQUEST) {
    return json({ error: "invalid-emails" }, 422);
  }

  const [game] = await deps.db
    .select({ id: games.id })
    .from(games)
    .where(and(eq(games.id, gameId), eq(games.hostId, hostId), isNull(games.endedAt)));
  if (!game) return json({ error: "not-found" }, 404);
  const gameName = deriveBoard(await loadHistory(deps.db, gameId)).name ?? "a white elephant exchange";

  const results: { email: string; status: InviteStatus }[] = [];
  const seen = new Set<string>();
  for (const raw of emails) {
    const address = normaliseEmail(raw);
    if (!address) {
      results.push({ email: typeof raw === "string" ? raw : "", status: "invalid" });
      continue;
    }
    if (seen.has(address)) continue;
    seen.add(address);

    const emailHash = emailLookupHash(deps.emailKeys, address);
    const [created] = await deps.db
      .insert(members)
      .values({ gameId, emailCiphertext: encryptEmail(deps.emailKeys, address), emailHash })
      .onConflictDoNothing({ target: [members.gameId, members.emailHash] })
      .returning();
    const [member] = created
      ? [created]
      : await deps.db.select().from(members).where(and(eq(members.gameId, gameId), eq(members.emailHash, emailHash)));
    if (!member) throw new Error("member lookup returned no row");

    // The host already owns this seat through their host account; never send them a second invite.
    if (member.hostId) {
      results.push({ email: address, status: "already-joined" });
      continue;
    }
    if (member.claimedAt) {
      results.push({ email: address, status: "already-joined" });
      continue;
    }
    if (member.emailsStoppedAt) {
      results.push({ email: address, status: "emails-stopped" });
      continue;
    }

    // Checked before the link is replaced, so an email already known to be unable to go leaves any earlier link working.
    if (!(await mayEmail(deps, deps.db, gameId, "invite"))) {
      results.push({ email: address, status: "not-sent" });
      continue;
    }

    const token = newToken();
    await deps.db.transaction(async (tx) => {
      // Only the newest link works.
      await tx.delete(memberInvites).where(and(eq(memberInvites.memberId, member.id), isNull(memberInvites.usedAt)));
      await tx.insert(memberInvites).values({
        memberId: member.id,
        tokenHash: hashToken(token),
        expiresAt: new Date(deps.now().getTime() + INVITE_MS),
      });
    });
    const sent = await sendToMember(
      deps,
      member,
      "invite",
      `You are invited to ${gameName}`,
      `You have been invited to take part in a white elephant gift exchange, "${gameName}".

Open this link and choose Continue to take your seat. You have 14 days to do that:

${deps.baseUrl}/invite?token=${token}

${DO_NOT_FORWARD} To sign in on another device later, open the same link there and we will email you a code.`,
    );
    results.push({ email: address, status: !sent ? "not-sent" : created ? "invited" : "resent" });
  }
  return json({ results });
}

export type CurrentMember = {
  id: string;
  gameId: string;
  /** Null until they have chosen one. Until then they hold a seat but are not yet a person in the game. */
  displayName: string | null;
};

/** The member a request's session cookie belongs to, or null when there is none, it expired, or the seat was removed. */
export async function currentMember(deps: Deps, request: Request): Promise<CurrentMember | null> {
  const token = readCookie(request, MEMBER_COOKIE);
  if (!token) return null;
  const [row] = await deps.db
    .select({ id: members.id, gameId: members.gameId, displayName: members.displayName })
    .from(memberSessions)
    .innerJoin(members, eq(members.id, memberSessions.memberId))
    .where(
      and(
        eq(memberSessions.tokenHash, hashToken(token)),
        gt(memberSessions.expiresAt, deps.now()),
        isNull(members.removedAt),
      ),
    );
  return row ?? null;
}

/** What the invite screen shows before Continue. Reading it changes nothing, so link scanners cannot burn the invite. */
export async function previewInvite(deps: Deps, request: Request): Promise<Response> {
  const token = new URL(request.url).searchParams.get("token") ?? "";
  const [row] = await deps.db
    .select({ gameId: members.gameId, usedAt: memberInvites.usedAt, expiresAt: memberInvites.expiresAt })
    .from(memberInvites)
    .innerJoin(members, eq(members.id, memberInvites.memberId))
    .where(and(eq(memberInvites.tokenHash, hashToken(token)), isNull(members.removedAt)));
  // A claimed link keeps working as a key for new devices (with an emailed code), so it never expires
  // once used. An unclaimed one lapses after its 14 days.
  if (!row || (!row.usedAt && row.expiresAt <= deps.now())) return json({ error: "invalid-token" }, 404);
  // A claimed link names nothing: whoever holds it learns no more than that it is in use.
  if (row.usedAt) return json({ claimed: true });
  const board = deriveBoard(await loadHistory(deps.db, row.gameId));
  return json({ gameName: board.name });
}

/** Continue: uses up the invite, claims the seat and starts a long-lived session. */
export async function claimInvite(deps: Deps, request: Request): Promise<Response> {
  const body = await readObject(request);
  if (!body) return json({ error: "invalid-json" }, 400);
  const token = typeof body.token === "string" ? body.token : "";
  const now = deps.now();
  const sessionToken = newToken();

  const memberId = await deps.db.transaction(async (tx) => {
    const [invite] = await tx
      .update(memberInvites)
      .set({ usedAt: now })
      .where(
        and(
          eq(memberInvites.tokenHash, hashToken(token)),
          isNull(memberInvites.usedAt),
          gt(memberInvites.expiresAt, now),
        ),
      )
      .returning({ memberId: memberInvites.memberId });
    if (!invite) return null;
    const [member] = await tx
      .update(members)
      .set({ claimedAt: sql`coalesce(${members.claimedAt}, ${now.toISOString()}::timestamptz)` })
      .where(and(eq(members.id, invite.memberId), isNull(members.removedAt)))
      .returning({ id: members.id });
    if (!member) return null;
    await tx.insert(memberSessions).values({
      memberId: member.id,
      tokenHash: hashToken(sessionToken),
      expiresAt: new Date(now.getTime() + SESSION_MS),
    });
    return member.id;
  });
  if (!memberId) return json({ error: "invalid-token" }, 400);
  return signedIn(deps, memberId, sessionToken);
}

/** The response that ends a successful sign-in: the member's session cookie, and whether they still need a name. */
async function signedIn(deps: Deps, memberId: string, sessionToken: string): Promise<Response> {
  const [member] = await deps.db.select({ displayName: members.displayName }).from(members).where(eq(members.id, memberId));
  return json({ memberId, needsDisplayName: member?.displayName == null }, 200, {
    "set-cookie": buildCookie(deps, MEMBER_COOKIE, sessionToken, SESSION_MS / 1000),
  });
}

/** The member a claimed link belongs to, or null for an unknown, unclaimed or removed one. */
async function memberOfClaimedLink(deps: Deps, token: string) {
  const [row] = await deps.db
    .select({
      id: members.id,
      gameId: members.gameId,
      emailCiphertext: members.emailCiphertext,
      emailsStoppedAt: members.emailsStoppedAt,
    })
    .from(memberInvites)
    .innerJoin(members, eq(members.id, memberInvites.memberId))
    .where(and(eq(memberInvites.tokenHash, hashToken(token)), isNotNull(memberInvites.usedAt), isNull(members.removedAt)));
  return row ?? null;
}

/**
 * Asks for a sign-in code for a claimed link on an additional device. The code goes to the member's own address,
 * so holding a forwarded link is not enough to get in. The answer is the same whatever the link is.
 */
export async function requestSignInCode(deps: Deps, request: Request): Promise<Response> {
  const body = await readObject(request);
  const token = typeof body?.token === "string" ? body.token : "";
  const member = await memberOfClaimedLink(deps, token);
  if (member) {
    const now = deps.now();
    const code = randomInt(0, 1_000_000).toString().padStart(6, "0");
    const issued = await deps.db.transaction(async (tx) => {
      // Locking the member's row makes their requests take turns, so the limits below cannot be raced past.
      await tx.select({ id: members.id }).from(members).where(eq(members.id, member.id)).for("update");
      const requestsSince = async (ms: number) => {
        const [row] = await tx
          .select({ n: count() })
          .from(memberLoginCodes)
          .where(and(eq(memberLoginCodes.memberId, member.id), gt(memberLoginCodes.createdAt, new Date(now.getTime() - ms))));
        return row?.n ?? 0;
      };
      if ((await requestsSince(HOUR_MS)) >= CODES_PER_HOUR || (await requestsSince(DAY_MS)) >= CODES_PER_DAY) return false;

      await tx
        .update(memberLoginCodes)
        .set({ closedAt: now })
        .where(and(eq(memberLoginCodes.memberId, member.id), isNull(memberLoginCodes.closedAt)));
      await tx.insert(memberLoginCodes).values({
        memberId: member.id,
        codeHash: loginCodeHash(deps.emailKeys, member.id, code),
        expiresAt: new Date(now.getTime() + CODE_MS),
        createdAt: now,
      });
      return true;
    });
    // Over the limit, nothing is sent and nothing tells the caller so: the answer below is the same.
    if (issued) {
      await sendToMember(
        deps,
        member,
        "sign-in-code",
        "Your sign-in code",
        `Your sign-in code is: ${code}

It expires in 10 minutes. Enter it on the device you want to sign in on. If you did not ask for it, ignore this email: nobody can sign in without it.`,
      );
    }
  }
  return json({ status: "code-requested" });
}

/** Signs a member in on an additional device with the code from their email, using the claimed link they hold. */
export async function verifySignInCode(deps: Deps, request: Request): Promise<Response> {
  const body = await readObject(request);
  const token = typeof body?.token === "string" ? body.token : "";
  const code = typeof body?.code === "string" ? body.code : "";
  const member = await memberOfClaimedLink(deps, token);
  if (!member) return json({ error: "invalid-code" }, 400);

  const now = deps.now();
  const sessionToken = newToken();
  const accepted = await deps.db.transaction(async (tx) => {
    // Every guess uses up one attempt on the member's open code, whether or not it is right. Doing it as one
    // UPDATE means guesses made at the same moment cannot add up to more than the allowed attempts.
    const [attempt] = await tx
      .update(memberLoginCodes)
      .set({ attempts: sql`${memberLoginCodes.attempts} + 1` })
      .where(
        and(
          eq(memberLoginCodes.memberId, member.id),
          isNull(memberLoginCodes.closedAt),
          gt(memberLoginCodes.expiresAt, now),
          lt(memberLoginCodes.attempts, MAX_CODE_ATTEMPTS),
        ),
      )
      .returning({ id: memberLoginCodes.id, codeHash: memberLoginCodes.codeHash });
    if (!attempt || !sameHash(attempt.codeHash, loginCodeHash(deps.emailKeys, member.id, code))) return false;

    // Closing it only if nobody else just did keeps a code to a single sign-in.
    const used = await tx
      .update(memberLoginCodes)
      .set({ closedAt: now })
      .where(and(eq(memberLoginCodes.id, attempt.id), isNull(memberLoginCodes.closedAt)))
      .returning({ id: memberLoginCodes.id });
    if (used.length === 0) return false;
    await tx.insert(memberSessions).values({
      memberId: member.id,
      tokenHash: hashToken(sessionToken),
      expiresAt: new Date(now.getTime() + SESSION_MS),
    });
    return true;
  });
  if (!accepted) return json({ error: "invalid-code" }, 400);
  return signedIn(deps, member.id, sessionToken);
}

function sameHash(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * The host replaces a player's link: the old one stops working, every device signed in with it is signed out, and any
 * code already emailed is void. The player gets a new link by email and takes their seat again from it. The host never
 * sees the link. The old link dies even when no email can go (the player stopped emails, this type is off, or the
 * budget is used up), which the answer says; inviting the address again sends a link later.
 */
export async function rotateLink(deps: Deps, hostId: string, gameId: string, memberId: string): Promise<Response> {
  if (!UUID.test(gameId) || !UUID.test(memberId)) return json({ error: "not-found" }, 404);
  const now = deps.now();
  const token = newToken();

  const member = await deps.db.transaction(async (tx) => {
    const [game] = await tx
      .select({ id: games.id })
      .from(games)
      .where(and(eq(games.id, gameId), eq(games.hostId, hostId), isNull(games.endedAt)));
    if (!game) return null;
    const [row] = await tx
      .select()
      .from(members)
      .where(and(eq(members.id, memberId), eq(members.gameId, gameId), isNull(members.removedAt)))
      .for("update");
    if (!row) return null;

    await tx.delete(memberSessions).where(eq(memberSessions.memberId, memberId));
    await tx.delete(memberInvites).where(eq(memberInvites.memberId, memberId));
    await tx
      .update(memberLoginCodes)
      .set({ closedAt: now })
      .where(and(eq(memberLoginCodes.memberId, memberId), isNull(memberLoginCodes.closedAt)));
    // The new link is unclaimed: the first device to continue from it takes the seat, as with an invite.
    await tx.update(members).set({ claimedAt: null }).where(eq(members.id, memberId));
    await tx.insert(memberInvites).values({
      memberId,
      tokenHash: hashToken(token),
      expiresAt: new Date(now.getTime() + INVITE_MS),
    });
    return row;
  });
  if (!member) return json({ error: "not-found" }, 404);

  const gameName = deriveBoard(await loadHistory(deps.db, gameId)).name ?? "a white elephant exchange";
  const emailed = await sendToMember(
    deps,
    member,
    "new-link",
    `Your new link for ${gameName}`,
    `The host has replaced your personal link for "${gameName}". The old link, and any device signed in with it, no longer works.

Open this new link and choose Continue to take your seat again:

${deps.baseUrl}/invite?token=${token}

${DO_NOT_FORWARD}`,
  );
  return json({ status: "rotated", emailed });
}

/** Tidies a display name: trimmed, inner whitespace collapsed. Null when it is empty, too long or has control characters. */
function cleanDisplayName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  // Checked before whitespace is collapsed, so a newline or tab is refused rather than quietly turned into a space.
  if (/\p{C}/u.test(trimmed)) return null;
  const name = trimmed.replace(/\s+/g, " ");
  if (name === "" || [...name].length > MAX_DISPLAY_NAME) return null;
  return name;
}

function isUniqueViolation(error: unknown): boolean {
  for (let e: unknown = error; e instanceof Error; e = (e as { cause?: unknown }).cause) {
    if ((e as { code?: unknown }).code === "23505") return true;
  }
  return false;
}

/**
 * Saves a member's display name. Names lock at the draw, because the turn list shows them; a member who has none yet
 * is not in that list, so may still choose one. The game's row is locked while this checks, so a name cannot change
 * in the middle of the draw. The seat is re-read under that lock: someone who left while this request was on its way
 * has had their name deleted, and putting a name back on their removed seat would undo that.
 */
async function changeDisplayName(deps: Deps, gameId: string, memberId: string, displayName: string): Promise<"changed" | "locked" | "gone"> {
  return deps.db.transaction(async (tx) => {
    await tx.select({ id: games.id }).from(games).where(eq(games.id, gameId)).for("update");
    const [member] = await tx
      .select({ displayName: members.displayName, removedAt: members.removedAt })
      .from(members)
      .where(eq(members.id, memberId));
    if (!member || member.removedAt !== null) return "gone";
    if (member.displayName != null && deriveBoard(await loadHistory(tx, gameId)).draw) return "locked";
    await tx
      .update(members)
      .set({ displayName, displayNameKey: displayName.normalize("NFKC").toLowerCase() })
      .where(and(eq(members.id, memberId), isNull(members.removedAt)));
    return "changed";
  });
}

/** Chooses the signed-in member's display name. Names are unique within a game, ignoring case, and lock at the draw once chosen. */
export async function setDisplayName(deps: Deps, request: Request): Promise<Response> {
  const member = await currentMember(deps, request);
  if (!member) return json({ error: "not-signed-in" }, 401);
  const body = await readObject(request);
  if (!body) return json({ error: "invalid-json" }, 400);
  const displayName = cleanDisplayName(body.displayName);
  if (!displayName) return json({ error: "invalid-display-name" }, 422);

  try {
    const outcome = await changeDisplayName(deps, member.gameId, member.id, displayName);
    if (outcome === "locked") return json({ error: "names-locked" }, 409);
    if (outcome === "gone") return json({ error: "not-found" }, 404);
  } catch (error) {
    if (isUniqueViolation(error)) return json({ error: "display-name-taken" }, 409);
    throw error;
  }
  return json({ displayName });
}

/**
 * The host renames any person in their game, to fix a name that is unclear. The same rules apply as for a player's own
 * choice. It cannot name an invitation: someone is in the game only once they have entered a name themselves.
 */
export async function renameMember(
  deps: Deps,
  hostId: string,
  gameId: string,
  memberId: string,
  request: Request,
): Promise<Response> {
  if (!UUID.test(gameId) || !UUID.test(memberId)) return json({ error: "not-found" }, 404);
  const body = await readObject(request);
  if (!body) return json({ error: "invalid-json" }, 400);
  const displayName = cleanDisplayName(body.displayName);

  const [member] = await deps.db
    .select({ id: members.id })
    .from(members)
    .innerJoin(games, eq(games.id, members.gameId))
    .where(and(eq(members.id, memberId), eq(games.hostId, hostId), personIn(gameId)));
  if (!member) return json({ error: "not-found" }, 404);
  if (!displayName) return json({ error: "invalid-display-name" }, 422);

  try {
    const outcome = await changeDisplayName(deps, gameId, memberId, displayName);
    if (outcome === "locked") return json({ error: "names-locked" }, 409);
    if (outcome === "gone") return json({ error: "not-found" }, 404);
  } catch (error) {
    if (isUniqueViolation(error)) return json({ error: "display-name-taken" }, 409);
    throw error;
  }
  return json({ displayName });
}

/**
 * How many emails were sent to this game's members today, for the host to stay clear of the daily sending limit.
 * "Today" is the current UTC day, because that is the day the email provider's limit runs on. It counts this game only.
 */
export async function emailsSentToday(deps: Deps, hostId: string, gameId: string): Promise<Response> {
  if (!UUID.test(gameId)) return json({ error: "not-found" }, 404);
  const [game] = await deps.db
    .select({ id: games.id })
    .from(games)
    .where(ownGame(hostId, gameId));
  if (!game) return json({ error: "not-found" }, 404);

  const { date, start, end } = utcDay(deps.now());
  const [row] = await deps.db
    .select({ n: count() })
    .from(emailSends)
    .where(
      and(eq(emailSends.gameId, gameId), gte(emailSends.sentAt, start), lt(emailSends.sentAt, end)),
    );
  return json({ date, sent: row?.n ?? 0 });
}

/**
 * The signed-in member's own view: the game board and who else is in the game, by display name only. Never an email.
 * Someone who has not chosen a name yet is not in the game, so they are told to choose one and shown nothing else, and
 * they never appear in anyone else's list.
 */
export async function getMe(deps: Deps, request: Request): Promise<Response> {
  const me = await currentMember(deps, request);
  if (!me) return json({ error: "not-signed-in" }, 401);
  if (me.displayName === null) return json({ memberId: me.id, displayName: null, needsDisplayName: true });

  const history = await loadHistory(deps.db, me.gameId);
  const board = deriveBoard(history);
  const players = playerIds(board, history);
  const roster = await deps.db
    .select({ id: members.id, displayName: members.displayName, host: isNotNull(members.hostId) })
    .from(members)
    .where(personIn(me.gameId))
    .orderBy(asc(members.createdAt), asc(members.id));
  return json({
    memberId: me.id,
    displayName: me.displayName,
    player: players.has(me.id),
    helper: board.helpers.includes(me.id),
    game: { id: me.gameId, board },
    members: roster.map((m) => ({ ...m, player: players.has(m.id), helper: board.helpers.includes(m.id) })),
  });
}

const OPT_OUT_KINDS: readonly OptOutKind[] = ["stop-emails", "remove-me"];

/**
 * Both opt-out links in every email end here, after the member confirms on the page the link opens
 * (the link itself changes nothing, so mail scanners cannot trigger it). The token is derived from the member's id,
 * so a link from any email, old or new, works. "Remove me" takes them out of the game as well; the gift they brought
 * stays unless the request says `gift: "withdraw"`.
 */
export async function optOut(deps: Deps, request: Request): Promise<Response> {
  const body = await readObject(request);
  if (!body) return json({ error: "invalid-json" }, 400);
  const memberId = typeof body.member === "string" ? body.member : "";
  const kind = OPT_OUT_KINDS.find((k) => k === body.kind);
  const token = typeof body.token === "string" ? body.token : "";
  if (!UUID.test(memberId) || !kind || !verifyOptOutToken(deps.emailKeys, kind, memberId, token)) {
    return json({ error: "invalid-link" }, 400);
  }

  let found: boolean;
  if (kind === "stop-emails") {
    const now = deps.now().toISOString();
    const rows = await deps.db
      .update(members)
      .set({ emailsStoppedAt: sql`coalesce(${members.emailsStoppedAt}, ${now}::timestamptz)` })
      .where(eq(members.id, memberId))
      .returning({ id: members.id });
    found = rows.length > 0;
  } else {
    const gift = body.gift ?? "keep";
    if (!isGiftChoice(gift)) return json({ error: "invalid-gift-choice" }, 422);
    found = await leaveSeat(deps, memberId, gift);
  }
  if (!found) return json({ error: "invalid-link" }, 400);
  return json({ status: kind === "stop-emails" ? "emails-stopped" : "removed" });
}

/** Every seat in the game with its email address. The host is the only one who can ask for this. */
export async function listMembers(deps: Deps, hostId: string, gameId: string): Promise<Response> {
  if (!UUID.test(gameId)) return json({ error: "not-found" }, 404);
  const [game] = await deps.db
    .select({ id: games.id })
    .from(games)
    .where(ownGame(hostId, gameId));
  if (!game) return json({ error: "not-found" }, 404);

  const history = await loadHistory(deps.db, gameId);
  const board = deriveBoard(history);
  const players = playerIds(board, history);
  const rows = await deps.db
    .select()
    .from(members)
    .where(and(eq(members.gameId, gameId), isNull(members.removedAt)))
    .orderBy(asc(members.createdAt), asc(members.id));
  const email = (m: (typeof rows)[number]) => (m.emailCiphertext ? decryptEmail(deps.emailKeys, m.emailCiphertext) : null);
  const people = rows.filter(isPerson);
  return json({
    // People in the game. Only they can be made helpers, tagged with a gift or drawn.
    members: people.map((m) => ({
      id: m.id,
      host: m.hostId !== null,
      email: email(m),
      displayName: m.displayName,
      player: players.has(m.id),
      helper: board.helpers.includes(m.id),
      emailsStopped: m.emailsStoppedAt !== null,
      // Removed by the host. The seat and its address stay until the purge.
      outOfGame: board.removedPlayers.includes(m.id),
    })),
    // Invitations nobody has answered with a name yet. They are addresses, not people: there is no name to show, and
    // nothing in the game can refer to them.
    invitations: rows
      .filter((m) => !isPerson(m))
      .map((m) => ({ id: m.id, email: email(m), opened: m.claimedAt !== null, emailsStopped: m.emailsStoppedAt !== null })),
  });
}

/**
 * The host appoints a helper: any member of the game, playing or not, at any point in the game.
 * The host sends the game version they were looking at, as with every change to a game.
 */
export async function appointHelper(deps: Deps, hostId: string, gameId: string, request: Request): Promise<Response> {
  if (!UUID.test(gameId)) return json({ error: "not-found" }, 404);
  const body = await readObject(request);
  if (!body) return json({ error: "invalid-json" }, 400);
  const version = body.version;
  if (typeof version !== "number" || !Number.isInteger(version) || version < 0) {
    return json({ error: "invalid-version" }, 400);
  }
  const memberId = typeof body.memberId === "string" ? body.memberId : "";

  const outcome = await deps.db.transaction(async (tx) => {
    // Locking the game's row makes changes to one game take turns, so each sees the last one's events.
    const [game] = await tx
      .select({ id: games.id })
      .from(games)
      .where(ownGame(hostId, gameId))
      .for("update");
    if (!game) return { kind: "not-found" } as const;
    if (!UUID.test(memberId)) return { kind: "unknown-member" } as const;
    const [member] = await tx
      .select({ id: members.id, hostId: members.hostId })
      .from(members)
      .where(and(eq(members.id, memberId), personIn(gameId)));
    // Only a person can help: an invitation that has not been given a name is not in the game yet.
    if (!member) return { kind: "unknown-member" } as const;
    if (member.hostId !== null) return { kind: "host-cannot-be-helper" } as const;

    const [hostSeat] = await tx.select({ id: members.id }).from(members).where(and(eq(members.gameId, gameId), eq(members.hostId, hostId)));
    const history = await loadHistory(tx, gameId);
    // A player the host has removed from the game is no longer in it, so cannot be appointed either.
    if (deriveBoard(history).removedPlayers.includes(memberId)) return { kind: "unknown-member" } as const;
    const decision = decide({
      history,
      command: { type: "AppointHelper", memberId },
      version,
      actor: { memberId: hostId, role: "host", ...(hostSeat ? { hostMemberId: hostSeat.id } : {}) },
      now: deps.now(),
    });
    if (!decision.ok) return { kind: "rejected", decision } as const;
    await tx.insert(gameEvents).values(
      decision.events.map((event, index) => ({
        gameId,
        seq: history.length + index + 1,
        type: event.type,
        payload: event,
      })),
    );
    return { kind: "saved", board: deriveBoard([...history, ...decision.events]) } as const;
  });

  switch (outcome.kind) {
    case "not-found":
      return json({ error: "not-found" }, 404);
    case "unknown-member":
      return json({ error: "unknown-member" }, 422);
    case "host-cannot-be-helper":
      return json({ error: "host-cannot-be-helper" }, 422);
    case "rejected":
      return rejection(outcome.decision);
    case "saved":
      return json({ id: gameId, board: outcome.board });
  }
}
