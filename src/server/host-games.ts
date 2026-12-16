import { asc, eq } from "drizzle-orm";
import { deriveBoard, type BoardGift } from "@/engine";
import { games, members } from "@/db/schema";
import type { Deps } from "./deps";
import { stablePhotoExpiry } from "./gift-photos";
import { gameRoster, gameState, type GameState } from "./game-roster";
import { giftView, openedPhotoUrl, personFrom } from "./gifts";
import { loadHistory } from "./handlers";
import { json, UUID } from "./http";
import { ownGame } from "./own-game";

export type HomeGift = {
  number: number;
  label: string;
  altText: string;
  photoUrl: string;
  opened: boolean;
  locked: boolean;
  holder: { memberId: string; displayName: string | null } | null;
};
/** A person in the game. Always named: an invitation without a name is not a member and is not listed here. */
export type HomeMember = {
  memberId: string;
  displayName: string;
  you: boolean;
  /** Appointed by the host to do the physical work. A helper may or may not be a player; the host never is one. */
  helper: boolean;
};

export type HostGameHome = {
  name: string;
  state: GameState;
  /** Those taking part, each with what they brought. */
  players: (HomeMember & { gifts: HomeGift[] })[];
  /** People in the game who are not playing, for want of a gift. */
  withoutGift: HomeMember[];
  /** Gifts still in the game whose bringer is no longer playing. */
  otherGifts: HomeGift[];
};

/** A game as its own host sees it on the game's home screen: who is playing, and who brought which gift. */
export async function hostGameHome(deps: Deps, hostId: string, gameId: string): Promise<Response> {
  if (!UUID.test(gameId)) return json({ error: "not-found" }, 404);
  const [game] = await deps.db.select({ endedAt: games.endedAt }).from(games).where(ownGame(hostId, gameId));
  if (!game) return json({ error: "not-found" }, 404);

  const history = await loadHistory(deps.db, gameId);
  const board = deriveBoard(history);
  const seats = await deps.db
    .select({
      id: members.id,
      displayName: members.displayName,
      hostId: members.hostId,
      removedAt: members.removedAt,
    })
    .from(members)
    .where(eq(members.gameId, gameId))
    .orderBy(asc(members.createdAt), asc(members.id));

  const person = personFrom(new Map(seats.map((m) => [m.id, m.displayName])));
  const expires = stablePhotoExpiry(deps.now().getTime());
  const view = (gift: BoardGift): HomeGift => {
    const { number, label, altText, photoUrl } = giftView(deps, gameId, gift, expires);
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
  const member = (seat: (typeof seats)[number]): HomeMember => ({
    memberId: seat.id,
    // The roster only holds people in the game, who all have a name.
    displayName: seat.displayName ?? "",
    you: seat.hostId !== null,
    helper: board.helpers.includes(seat.id),
  });

  const roster = gameRoster(board, history, seats);
  const home: HostGameHome = {
    name: board.name ?? "",
    state: gameState(board, game.endedAt),
    players: roster.players.map((entry) => ({ ...member(entry.member), gifts: entry.gifts.map(view) })),
    withoutGift: roster.withoutGift.map(member),
    otherGifts: roster.otherGifts.map(view),
  };
  return json(home);
}
