import { deriveBoard } from "@/engine";
import type { Deps } from "./deps";
import { displayNames, drawPositions } from "./draw";
import { stablePhotoExpiry } from "./gift-photos";
import { accessTo, giftView } from "./gifts";
import { loadHistory } from "./handlers";
import { json } from "./http";

/**
 * The read-only dashboard for one game, as every member (and the host) sees it: who is up now, the turn list in draw
 * order, the seed, and every gift with its photo, label, alt text, whether it is opened, who holds it and whether it
 * is locked. Screens poll this every 15 to 30 seconds, so it is never cached and its photo links stay the same
 * between polls. It never carries who brought a gift, where a photo is stored or anyone's email address.
 *
 * Nothing can be picked, held or stolen yet, so every gift is unopened, unheld and unlocked; the turn flow that
 * adds picks and steals fills in those three facts.
 */
export async function getDashboard(deps: Deps, request: Request, gameId: string): Promise<Response> {
  const access = await accessTo(deps, request, gameId, false);
  if (access instanceof Response) return access;

  const board = deriveBoard(await loadHistory(deps.db, gameId));
  const names = await displayNames(deps.db, gameId);
  const turnHolder = board.turnHolder;
  const expires = stablePhotoExpiry(deps.now().getTime());

  return json(
    {
      id: gameId,
      name: board.name,
      version: board.version,
      drawn: board.draw !== null,
      seed: board.draw?.seed ?? null,
      upNow: turnHolder ? { memberId: turnHolder, displayName: names.get(turnHolder) ?? null } : null,
      turnList: drawPositions(board.draw?.order ?? [], names).map((entry) => ({ ...entry, upNow: entry.memberId === turnHolder })),
      gifts: board.gifts.map((gift) => ({
        ...giftView(deps, gameId, gift, expires),
        opened: false,
        holder: null,
        locked: false,
      })),
    },
    200,
    { "cache-control": "no-store" },
  );
}
