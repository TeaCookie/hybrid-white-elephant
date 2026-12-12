import { and, eq, isNull } from "drizzle-orm";
import { decide, deriveBoard, isGiftChoice, type GiftChoice } from "@/engine";
import { games, memberInvites, memberLoginCodes, members, memberSessions } from "@/db/schema";
import { runClock } from "./clock";
import type { Deps } from "./deps";
import { displayNames } from "./draw";
import { giftsInPlay, giftView } from "./gifts";
import { appendEvents, loadHistory } from "./handlers";
import { json, readObject } from "./http";
import { currentMember } from "./members";
import { sendTurnEmails } from "./turn-emails";

/**
 * Takes a seat out of its game at its owner's request: the game records that they left and what happens to the gift
 * they brought, and their email, name, sessions and links are deleted in the same transaction. An ended game's log is
 * left alone, but the data still goes. Safe to repeat. Returns false when there is no such seat.
 *
 * No game version is asked for: a request to have one's data deleted is never refused because the game has moved on.
 */
export async function leaveSeat(deps: Deps, memberId: string, gift: GiftChoice): Promise<boolean> {
  const [seat] = await deps.db.select({ gameId: members.gameId, hostId: members.hostId }).from(members).where(eq(members.id, memberId));
  // The host cannot remove the host seat while retaining ownership of the game.
  if (!seat || seat.hostId !== null) return false;
  const { gameId } = seat;
  const now = deps.now();

  await deps.db.transaction(async (tx) => {
    const [active] = await tx
      .select({ id: games.id })
      .from(games)
      .where(and(eq(games.id, gameId), isNull(games.endedAt)))
      .for("update");
    if (active) {
      const history = await runClock(tx, gameId, now);
      const board = deriveBoard(history);
      const decision = decide({
        history,
        command: { type: "LeaveGame", gift },
        version: board.version,
        actor: { memberId, role: board.helpers.includes(memberId) ? "helper" : "player" },
        now,
      });
      if (decision.ok) await appendEvents(tx, gameId, history, decision.events);
      else if (decision.reason !== "already-left") throw new Error(`leaving was refused: ${decision.reason}`);
    }

    const [row] = await tx.select({ removedAt: members.removedAt }).from(members).where(eq(members.id, memberId)).for("update");
    await tx
      .update(members)
      .set({ emailCiphertext: null, emailHash: null, displayName: null, displayNameKey: null, removedAt: row?.removedAt ?? now })
      .where(eq(members.id, memberId));
    await tx.delete(memberSessions).where(eq(memberSessions.memberId, memberId));
    await tx.delete(memberInvites).where(eq(memberInvites.memberId, memberId));
    await tx.delete(memberLoginCodes).where(eq(memberLoginCodes.memberId, memberId));
  });

  // The turn may have passed to someone, who is owed their email.
  await sendTurnEmails(deps, gameId);
  return true;
}

/** The signed-in member leaves their game: `{ gift: "keep" | "withdraw" }`. */
export async function leaveMyGame(deps: Deps, request: Request): Promise<Response> {
  const me = await currentMember(deps, request);
  if (!me) return json({ error: "not-signed-in" }, 401);
  const body = await readObject(request);
  if (!body) return json({ error: "invalid-json" }, 400);
  if (!isGiftChoice(body.gift)) return json({ error: "invalid-gift-choice" }, 422);
  await leaveSeat(deps, me.id, body.gift);
  return json({ status: "removed" });
}

/**
 * What the signed-in member would be deciding about on leaving: the gifts they brought that are still in the game,
 * whether each has been opened and who holds it. Only ever their own gifts.
 */
export async function getMyLeaving(deps: Deps, request: Request): Promise<Response> {
  const me = await currentMember(deps, request);
  if (!me) return json({ error: "not-signed-in" }, 401);
  const history = await loadHistory(deps.db, me.gameId);
  const board = deriveBoard(history);
  const names = await displayNames(deps.db, me.gameId);
  const gifts = giftsInPlay(history)
    .filter((gift) => gift.broughtBy === me.id)
    .map((gift) => {
      const current = board.gifts.find((g) => g.number === gift.number)!;
      const holder = current.holder ? { memberId: current.holder, displayName: names.get(current.holder) ?? null } : null;
      return { ...giftView(deps, me.gameId, gift), opened: current.opened, holder };
    });
  return json({ gifts }, 200, { "cache-control": "no-store" });
}
