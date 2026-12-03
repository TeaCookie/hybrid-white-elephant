import { deriveBoard, stealBlock, STEAL_REJECTION_MESSAGES, type Board, type BoardGift } from "@/engine";
import type { Deps } from "./deps";
import { displayNames, drawPositions } from "./draw";
import { stablePhotoExpiry } from "./gift-photos";
import { accessTo, giftView, openedPhotoView } from "./gifts";
import { loadHistory } from "./handlers";
import { json } from "./http";

/**
 * Whether the player who is up could steal this gift now, and if not, why, in plain language. Null when there is nothing
 * to steal: the gift is unopened or already theirs, or nobody is free to act because there is no turn or a pick waits.
 */
function stealView(board: Board, gift: BoardGift) {
  if (!board.turnHolder || board.pendingPick || !gift.holder || gift.holder === board.turnHolder) return null;
  const reason = stealBlock(board, gift);
  return reason ? { allowed: false, reason, message: STEAL_REJECTION_MESSAGES[reason] } : { allowed: true };
}

/**
 * The dashboard of one game as every member (and the host) sees it: who is up now, the turn list in draw order, the
 * seed, and every gift with its photo, label, alt text, whether it is opened, who holds it, whether a pick of it is
 * pending, how often it has been stolen, whether it is locked and whether the player who is up may steal it (with the
 * reason if not). It never carries who brought a gift, where a photo is stored or anyone's email
 * address. Built from a board and the seats' names, so the same view can come back with an accepted action or with a
 * stale one.
 */
export function dashboardView(deps: Deps, gameId: string, board: Board, names: Map<string, string | null>) {
  const turnHolder = board.turnHolder;
  const expires = stablePhotoExpiry(deps.now().getTime());
  const person = (memberId: string) => ({ memberId, displayName: names.get(memberId) ?? null });
  const pending = board.pendingPick;

  return {
    id: gameId,
    name: board.name,
    version: board.version,
    drawn: board.draw !== null,
    seed: board.draw?.seed ?? null,
    upNow: turnHolder ? person(turnHolder) : null,
    pendingPick: pending ? { ...person(pending.memberId), giftNumber: pending.giftNumber } : null,
    // The clock stops while a pick waits to be opened, and the next player's turn starts at confirmation.
    turnClockRunning: board.turnClockRunning,
    turnStartedAt: board.turnStartedAt,
    turnList: drawPositions(board.draw?.order ?? [], names).map((entry) => ({ ...entry, upNow: entry.memberId === turnHolder })),
    gifts: board.gifts.map((gift) => ({
      ...giftView(deps, gameId, gift, expires),
      opened: gift.opened,
      pending: pending?.giftNumber === gift.number,
      holder: gift.holder ? person(gift.holder) : null,
      photoToFollow: gift.photoToFollow,
      // The photo taken when the gift was opened: none until then, and none while it is still to follow.
      openedPhotoUrl: gift.opened && !gift.photoToFollow ? openedPhotoView(deps, gameId, gift.number, expires) : null,
      stealCount: gift.stealCount,
      locked: gift.locked,
      steal: stealView(board, gift),
    })),
  };
}

/**
 * The read-only dashboard for one game. Screens poll this every 15 to 30 seconds, so it is never cached and its photo
 * links stay the same between polls.
 */
export async function getDashboard(deps: Deps, request: Request, gameId: string): Promise<Response> {
  const access = await accessTo(deps, request, gameId, false);
  if (access instanceof Response) return access;

  const board = deriveBoard(await loadHistory(deps.db, gameId));
  const names = await displayNames(deps.db, gameId);
  return json(dashboardView(deps, gameId, board, names), 200, { "cache-control": "no-store" });
}
