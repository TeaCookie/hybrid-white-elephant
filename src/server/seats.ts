import { and, eq, isNotNull, isNull } from "drizzle-orm";
import { members } from "@/db/schema";

/**
 * The model, in one place.
 *
 * - An invitation is a seat with no name. It is an email address and a link, not someone in the game: it is never listed
 *   to anyone, drawn, tagged with a gift, appointed a helper or counted. (The host sees pending invitations apart from
 *   the people, by address.)
 * - A person is a seat that has been given a name and has not left or been removed from the game.
 * - A player is a person with a gift in the game, or who is already in the turn order (see `playerIds`).
 * - The host is a person from the moment the game exists, and is never a helper: host powers already include a
 *   helper's.
 * - A helper is a person other than the host, playing or not.
 *
 * Whether a seat is a person lives in the `members` row, so SQL can ask it here. Whether a person is a player or a
 * helper lives in the event log, so those are asked of the board (`playerIds`, `board.helpers`).
 */
export function personIn(gameId: string) {
  return and(eq(members.gameId, gameId), isNull(members.removedAt), isNotNull(members.displayName));
}

/** The same test for a row already in hand, for code that has loaded seats. */
export function isPerson(seat: { removedAt: Date | null; displayName: string | null }): boolean {
  return seat.removedAt === null && seat.displayName !== null;
}
