import { and, eq } from "drizzle-orm";
import { deriveBoard, isGiftChoice, registeredGifts } from "@/engine";
import { members } from "@/db/schema";
import type { Deps } from "./deps";
import { loadHistory } from "./handlers";
import { playerIds } from "./game-roster";
import { UUID } from "./http";
import { personIn } from "./seats";
import { hostTurnAction } from "./turns";

/** A gift number from a path, or null when it is not a whole number. */
function giftNumber(text: string): number | null {
  return /^\d{1,9}$/.test(text) ? Number(text) : null;
}

/**
 * The host says who holds a gift: `{ version, memberId }`, where a null `memberId` means nobody does. The gift stays
 * opened. A gift that was still wrapped counts as opened by this, with its photo to follow.
 */
export function setGiftHolder(deps: Deps, hostId: string, gameId: string, numberText: string, request: Request): Promise<Response> {
  const number = giftNumber(numberText);
  return hostTurnAction(deps, hostId, gameId, request, ({ memberId }) => {
    if (number === null) return "unknown-gift";
    if (memberId !== null && typeof memberId !== "string") return "not-a-player";
    return { type: "SetGiftHolder", giftNumber: number, memberId };
  });
}

/** The host locks or unlocks an opened gift directly: `{ version, locked }`. */
export function setGiftLock(deps: Deps, hostId: string, gameId: string, numberText: string, request: Request): Promise<Response> {
  const number = giftNumber(numberText);
  return hostTurnAction(deps, hostId, gameId, request, ({ locked }) => {
    if (number === null) return "unknown-gift";
    if (typeof locked !== "boolean") return "invalid-lock";
    return { type: "SetGiftLock", giftNumber: number, locked };
  });
}

/**
 * The host says whose turn it is: `{ version, memberId }`. It can be any player, including one who has already had their
 * turn; whoever was up goes next. Refused while a pick waits to be opened: undo it first.
 */
export function setTurn(deps: Deps, hostId: string, gameId: string, request: Request): Promise<Response> {
  return hostTurnAction(deps, hostId, gameId, request, ({ memberId }) =>
    typeof memberId === "string" ? { type: "SetTurn", memberId } : "not-a-player",
  );
}

/**
 * The host adds a player after the draw: `{ version, memberId, position? }`, where `position` is a place in the line still
 * to play (0 is next) and the default is the end. The seat must be a person in this game (named, not left) with a gift
 * in it, because a gift is what makes a player. It gets the next draw position, or its old one if it was removed before.
 */
export function addPlayer(deps: Deps, hostId: string, gameId: string, request: Request): Promise<Response> {
  return hostTurnAction(
    deps,
    hostId,
    gameId,
    request,
    ({ memberId, position }) => {
      if (typeof memberId !== "string") return "unknown-member";
      if (position !== undefined && typeof position !== "number") return "invalid-position";
      return { type: "AddPlayer", memberId, ...(position === undefined ? {} : { position }) };
    },
    async (tx, command) => {
      if (command.type !== "AddPlayer") return null;
      if (!UUID.test(command.memberId)) return "unknown-member";
      const [seat] = await tx.select({ id: members.id }).from(members).where(and(eq(members.id, command.memberId), personIn(gameId)));
      if (!seat) return "unknown-member";
      const history = await loadHistory(tx, gameId);
      // Removed from the game, the host may put them back; otherwise they must already have brought a gift.
      const board = deriveBoard(history);
      const hasGift = board.gifts.some((g) => registeredGifts(history).find((r) => r.number === g.number)?.broughtBy === seat.id);
      return hasGift || board.removedPlayers.includes(seat.id) ? null : "unknown-member";
    },
  );
}

/**
 * The host removes a player: `{ version, gift? }`, where `gift` is what happens to the one they brought, "keep" (the
 * default) or "withdraw". Their draw position stays, whatever they held returns to the pool revealed and held by
 * nobody, and if they were up the turn passes on. Their seat and email stay until the game is purged.
 */
export function removePlayer(deps: Deps, hostId: string, gameId: string, memberId: string, request: Request): Promise<Response> {
  return hostTurnAction(
    deps,
    hostId,
    gameId,
    request,
    ({ gift }) => {
      if (gift !== undefined && !isGiftChoice(gift)) return "invalid-gift-choice";
      return { type: "RemovePlayer", memberId, ...(gift === undefined ? {} : { gift }) };
    },
    async (tx) => {
      // After the draw the log knows who plays. Before it, a player is a person in the game with a gift in it.
      const history = await loadHistory(tx, gameId);
      const board = deriveBoard(history);
      if (board.draw) return null;
      if (!UUID.test(memberId)) return "not-a-player";
      const [seat] = await tx.select({ id: members.id }).from(members).where(and(eq(members.id, memberId), personIn(gameId)));
      return seat && playerIds(board, history).has(seat.id) ? null : "not-a-player";
    },
  );
}
