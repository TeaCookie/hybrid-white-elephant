import { asc, eq } from "drizzle-orm";
import { deriveBoard, registeredGifts, type Board, type BoardGift } from "@/engine";
import { games, members } from "@/db/schema";
import type { Deps } from "./deps";
import { giftView, openedPhotoUrl, personFrom } from "./gifts";
import { loadHistory } from "./handlers";
import { json, UUID } from "./http";
import { ownGame } from "./own-game";

export type GameState = "before-draw" | "in-play" | "finished";

export function gameState(board: Board, endedAt: Date | null): GameState {
  if (endedAt) return "finished";
  return board.draw ? "in-play" : "before-draw";
}

/**
 * Taking part comes from having a gift registered (spec/decisions/2026-12-08), so these count the members who brought
 * one of the gifts still in the game, once each, and those gifts.
 */
export function gameCounts(board: Board, history: Parameters<typeof registeredGifts>[0]) {
  const inGame = new Set(board.gifts.map((g) => g.number));
  const brought = registeredGifts(history).filter((g) => inGame.has(g.number));
  return { players: new Set(brought.map((g) => g.broughtBy)).size, gifts: inGame.size };
}

export type HomeGift = {
  number: number;
  label: string;
  altText: string;
  photoUrl: string;
  opened: boolean;
  locked: boolean;
  holder: { memberId: string; displayName: string | null } | null;
};
export type HomeMember = { memberId: string; displayName: string | null; you: boolean; joined: boolean };

export type HostGameHome = {
  name: string;
  state: GameState;
  /** Members with a gift in the game, each with what they brought. */
  players: (HomeMember & { gifts: HomeGift[] })[];
  /** Members with no gift yet, so not taking part. */
  waiting: HomeMember[];
  /** Gifts still in the game whose bringer has left it. */
  left: HomeGift[];
};

/** A game as its own host sees it on the game's home screen: every member, and who brought which gift. */
export async function hostGameHome(deps: Deps, hostId: string, gameId: string): Promise<Response> {
  if (!UUID.test(gameId)) return json({ error: "not-found" }, 404);
  const [game] = await deps.db.select({ endedAt: games.endedAt }).from(games).where(ownGame(hostId, gameId));
  if (!game) return json({ error: "not-found" }, 404);

  const history = await loadHistory(deps.db, gameId);
  const board = deriveBoard(history);
  const everyone = await deps.db
    .select({
      id: members.id,
      displayName: members.displayName,
      hostId: members.hostId,
      claimedAt: members.claimedAt,
      removedAt: members.removedAt,
    })
    .from(members)
    .where(eq(members.gameId, gameId))
    .orderBy(asc(members.createdAt), asc(members.id));

  const person = personFrom(new Map(everyone.map((m) => [m.id, m.displayName])));
  const registered = new Map(registeredGifts(history).map((g) => [g.number, g]));
  const view = (gift: BoardGift): HomeGift => {
    const { number, label, altText, photoUrl } = giftView(deps, gameId, gift);
    const expires = Number(new URL(photoUrl, "http://app").searchParams.get("exp"));
    return {
      number,
      label,
      altText,
      // Once it has been opened, the photo of what was inside is the more useful one.
      photoUrl: openedPhotoUrl(deps, gameId, gift, expires) ?? photoUrl,
      opened: gift.opened,
      locked: gift.locked,
      holder: gift.holder ? person(gift.holder) : null,
    };
  };
  const broughtBy = (memberId: string) => board.gifts.filter((g) => registered.get(g.number)?.broughtBy === memberId);

  const present = everyone
    .filter((m) => !m.removedAt)
    .map((m) => ({
      memberId: m.id,
      displayName: m.displayName,
      you: m.hostId !== null,
      // The host's own seat is never claimed by link: the host is already here.
      joined: m.hostId !== null || m.claimedAt !== null,
      gifts: broughtBy(m.id).map(view),
    }));
  const presentIds = new Set(present.map((m) => m.memberId));

  const home: HostGameHome = {
    name: board.name ?? "",
    state: gameState(board, game.endedAt),
    players: present.filter((m) => m.gifts.length > 0),
    waiting: present.filter((m) => m.gifts.length === 0).map(({ gifts: _, ...member }) => member),
    left: board.gifts.filter((g) => !presentIds.has(registered.get(g.number)?.broughtBy ?? "")).map(view),
  };
  return json(home);
}
