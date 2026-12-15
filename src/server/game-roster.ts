import { registeredGifts, type Board, type BoardGift, type GameEvent } from "@/engine";
import { isPerson } from "./seats";

export type GameState = "before-draw" | "in-play" | "finished";

export function gameState(board: Board, endedAt: Date | null): GameState {
  if (endedAt) return "finished";
  return board.draw ? "in-play" : "before-draw";
}

/**
 * Who plays: everyone with a gift of theirs still in the game, and anyone already in the turn order, who has turns and
 * so takes part. A player is never stored; this is the one definition of it. Callers pair it with `personIn`, so a seat
 * that is only an invitation never counts.
 */
export function playerIds(board: Board, history: readonly GameEvent[]): Set<string> {
  const broughtBy = new Map(registeredGifts(history).map((g) => [g.number, g.broughtBy]));
  const ids = new Set<string>(board.draw?.order ?? []);
  for (const gift of board.gifts) {
    const bringer = broughtBy.get(gift.number);
    if (bringer) ids.add(bringer);
  }
  for (const id of board.removedPlayers) ids.delete(id);
  return ids;
}

/**
 * Who is taking part, for every screen of the host's that names or counts players. Taking part comes from having a
 * gift registered (spec/decisions/2026-12-08), and anyone already in the draw has turns, so takes part too. Someone who
 * has left or been removed does not, though a gift of theirs may still be in the game.
 */
export function gameRoster<M extends { id: string; removedAt: Date | null; displayName: string | null }>(board: Board, history: readonly GameEvent[], seats: readonly M[]) {
  const broughtBy = new Map(registeredGifts(history).map((g) => [g.number, g.broughtBy]));
  // An invitation that has not been given a name is not someone in the game, so it is never in a roster.
  const present = seats.filter((m) => isPerson(m) && !board.removedPlayers.includes(m.id));
  const everyone = present.map((member) => ({ member, gifts: board.gifts.filter((g) => broughtBy.get(g.number) === member.id) }));
  const playing = ({ member, gifts }: { member: M; gifts: BoardGift[] }) => gifts.length > 0 || (board.draw?.order.includes(member.id) ?? false);
  const presentIds = new Set(present.map((m) => m.id));
  return {
    players: everyone.filter(playing),
    withoutGift: everyone.filter((entry) => !playing(entry)).map((entry) => entry.member),
    /** Gifts still in the game whose bringer is no longer playing. */
    otherGifts: board.gifts.filter((g) => !presentIds.has(broughtBy.get(g.number) ?? "")),
  };
}
