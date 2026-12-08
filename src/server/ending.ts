import { eq } from "drizzle-orm";
import { deriveBoard, openedGiftPhotos, registeredGifts } from "@/engine";
import { games } from "@/db/schema";
import type { Deps } from "./deps";
import { displayNames } from "./draw";
import { stablePhotoExpiry } from "./gift-photos";
import { accessTo, giftView, openedPhotoView } from "./gifts";
import { loadHistory } from "./handlers";
import { json } from "./http";
import { openingAction } from "./picks";
import { hostTurnAction } from "./turns";

/**
 * Once the regular turns are over, the host or a helper opens a gift nobody holds and photographs it, so it is part of
 * the reveal. The form carries the game version they were looking at and the photo.
 */
export async function openUnclaimedGift(deps: Deps, request: Request, gameId: string, numberText: string): Promise<Response> {
  if (!/^\d{1,9}$/.test(numberText)) return json({ error: "not-found" }, 404);
  const giftNumber = Number(numberText);
  // A missing photo is refused before this is called; the engine refuses an empty key all the same.
  return openingAction(deps, request, gameId, (photoKey) => ({ type: "OpenUnclaimedGift", giftNumber, photoKey: photoKey ?? "" }));
}

/** The host ends the game: `{ version }`. The game stops counting toward their limit and the reveal opens. */
export function endGame(deps: Deps, hostId: string, gameId: string, request: Request): Promise<Response> {
  return hostTurnAction(deps, hostId, gameId, request, () => ({ type: "EndGame" }), undefined, (tx) =>
    tx.update(games).set({ endedAt: deps.now() }).where(eq(games.id, gameId)),
  );
}

/**
 * The reveal, for the host and every member once the game has ended: each held gift with who has it and who brought it,
 * and the gifts nobody claimed with who brought them. Before the end it says nothing. Withdrawn gifts are not listed.
 */
export async function getReveal(deps: Deps, request: Request, gameId: string): Promise<Response> {
  const access = await accessTo(deps, request, gameId, false);
  if (access instanceof Response) return access;

  const history = await loadHistory(deps.db, gameId);
  const board = deriveBoard(history);
  if (!board.ended) return json({ error: "game-not-ended" }, 409);

  const names = await displayNames(deps.db, gameId);
  const person = (memberId: string) => ({ memberId, displayName: names.get(memberId) ?? null });
  const broughtBy = new Map(registeredGifts(history).map((gift) => [gift.number, gift.broughtBy]));
  const photographed = openedGiftPhotos(history);
  const expires = stablePhotoExpiry(deps.now().getTime());
  const view = (gift: (typeof board.gifts)[number]) => ({
    ...giftView(deps, gameId, gift, expires),
    opened: gift.opened,
    openedPhotoUrl: gift.opened && !gift.photoToFollow && photographed.has(gift.number) ? openedPhotoView(deps, gameId, gift.number, expires) : null,
    broughtBy: person(broughtBy.get(gift.number)!),
  });

  return json(
    {
      id: gameId,
      name: board.name,
      gifts: board.gifts.flatMap((gift) => (gift.holder ? [{ ...view(gift), holder: person(gift.holder) }] : [])),
      unclaimed: board.gifts.filter((gift) => !gift.holder).map(view),
    },
    200,
    { "cache-control": "no-store" },
  );
}
