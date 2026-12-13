import { registeredGifts, type Board, type BoardGift, type GameEvent } from "@/engine";

export type GameState = "before-draw" | "in-play" | "finished";

export function gameState(board: Board, endedAt: Date | null): GameState {
  if (endedAt) return "finished";
  return board.draw ? "in-play" : "before-draw";
}

/**
 * Who is taking part, for every screen of the host's that names or counts players. Taking part comes from having a
 * gift registered (spec/decisions/2026-12-08), and anyone already in the draw has turns, so takes part too. Someone who
 * has left or been removed does not, though a gift of theirs may still be in the game.
 */
export function gameRoster<M extends { id: string; removedAt: Date | null }>(board: Board, history: readonly GameEvent[], seats: readonly M[]) {
  const broughtBy = new Map(registeredGifts(history).map((g) => [g.number, g.broughtBy]));
  const present = seats.filter((m) => !m.removedAt && !board.removedPlayers.includes(m.id));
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
