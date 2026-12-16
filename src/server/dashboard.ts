import {
  deriveBoard,
  finalSwapBlock,
  finalSwapOrder,
  finalSwapTurn,
  stealBlock,
  turnClock,
  FINAL_SWAP_REJECTION_MESSAGES,
  STEAL_REJECTION_MESSAGES,
  type Board,
  type BoardGift,
} from "@/engine";
import { checkClock } from "./clock";
import type { Deps } from "./deps";
import { displayNames, drawPositions } from "./draw";
import { stablePhotoExpiry } from "./gift-photos";
import { playerIds } from "./game-roster";
import { accessTo, giftView, openedPhotoUrl, personFrom } from "./gifts";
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

/** Whether whoever has the final swap could take this gift, and if not, why. Null when there is nobody to swap with. */
function swapView(board: Board, gift: BoardGift) {
  const swapper = finalSwapTurn(board);
  if (!swapper || !gift.holder || gift.holder === swapper) return null;
  const reason = finalSwapBlock(board, gift);
  return reason ? { allowed: false, reason, message: FINAL_SWAP_REJECTION_MESSAGES[reason] } : { allowed: true };
}

/**
 * The dashboard of one game as every member (and the host) sees it: who is up now, the turn list in draw order, the
 * seed, and every gift with its photo, label, alt text, whether it is opened, who holds it, whether a pick of it is
 * pending, how often it has been stolen, whether it is locked and whether the player who is up may steal it (with the
 * reason if not). It never carries who brought a gift, where a photo is stored or anyone's email
 * address. Built from a board and the seats' names, so the same view can come back with an accepted action or with a
 * stale one. Only the host is told (`doubleMissed`) that a player has missed twice. Once the regular turns are over it
 * also says who is offered the final swap (`finalSwap`) and, per gift, whether whoever has it now may take it (`swap`).
 */
export function dashboardView(deps: Deps, gameId: string, board: Board, names: Map<string, string | null>, forHost = false) {
  const turnHolder = board.turnHolder;
  const expires = stablePhotoExpiry(deps.now().getTime());
  const person = personFrom(names);
  const pending = board.pendingPick;
  const swapper = finalSwapTurn(board);
  const swapOrder = board.regularTurnsOver && !board.ended ? finalSwapOrder(board) : [];

  return {
    id: gameId,
    name: board.name,
    version: board.version,
    drawn: board.draw !== null,
    regularTurnsOver: board.regularTurnsOver,
    // Screens swap the board for the reveal once this is true.
    ended: board.ended,
    // Null when no final swap is on offer: turns still to take, a percentage of zero, or the game over.
    finalSwap: swapOrder.length
      ? {
          upNow: swapper ? person(swapper) : null,
          order: swapOrder.map((id) => ({ ...person(id), done: board.finalSwapDone.includes(id) })),
        }
      : null,
    seed: board.draw?.seed ?? null,
    upNow: turnHolder ? person(turnHolder) : null,
    pendingPick: pending ? { ...person(pending.memberId), giftNumber: pending.giftNumber } : null,
    // The clock stops while a pick waits to be opened, and the next player's turn starts at confirmation.
    turnClockRunning: board.turnClockRunning,
    turnStartedAt: board.turnStartedAt,
    turnDeadline: turnClock(board)?.deadline.toISOString() ?? null,
    // Who is still to take a regular turn after whoever is up, next first. Pushes and the host's moves change it.
    upNext: board.waiting.map(person),
    ...(forHost && board.doubleMissed && turnHolder ? { doubleMissed: person(turnHolder) } : {}),
    // Owed an extra turn because the gift they held was withdrawn; they go before `upNext`.
    extraTurns: board.extraTurns.map(person),
    // Only players still in the game, each with the draw position they have always had.
    turnList: drawPositions(board.draw?.order ?? [], names)
      .filter((entry) => !board.removedPlayers.includes(entry.memberId))
      .map((entry) => ({ ...entry, upNow: entry.memberId === turnHolder })),
    gifts: board.gifts.map((gift) => ({
      ...giftView(deps, gameId, gift, expires),
      opened: gift.opened,
      pending: pending?.giftNumber === gift.number,
      holder: gift.holder ? person(gift.holder) : null,
      photoToFollow: gift.photoToFollow,
      // The photo taken when the gift was opened: none until then, and none while it is still to follow.
      openedPhotoUrl: openedPhotoUrl(deps, gameId, gift, expires),
      // Opened but held by nobody, after an undone open: whoever is up may take it as a free pick, with no steal.
      freePick: gift.opened && gift.holder === null,
      stealCount: gift.stealCount,
      locked: gift.locked,
      steal: stealView(board, gift),
      swap: swapView(board, gift),
    })),
  };
}

/**
 * The dashboard for one game. Screens poll this every 15 to 30 seconds, so it is never cached and its photo
 * links stay the same between polls. Each poll also applies anything the working-day clock has made due.
 */
export async function getDashboard(deps: Deps, request: Request, gameId: string): Promise<Response> {
  const access = await accessTo(deps, request, gameId, false);
  if (access instanceof Response) return access;

  const history = await checkClock(deps, gameId);
  const board = deriveBoard(history);
  const names = await displayNames(deps.db, gameId);
  const person = personFrom(names);

  // Everyone who has joined and stayed: named, not removed. An invitation has no name and never appears here.
  const joined = [...names.entries()]
    .filter(([memberId, displayName]) => displayName !== null && !board.removedPlayers.includes(memberId))
    .map(([memberId]) => person(memberId));
  const players = playerIds(board, history);
  const participants = joined.filter((entry) => players.has(entry.memberId));
  // The host acts through their seat, so their place in a list is the seat's id, not the account's.
  const viewer = { memberId: access.role === "host" ? (access.hostMemberId ?? access.memberId) : access.memberId, role: access.role };
  const helpers = board.helpers.filter((id) => names.get(id));

  // Participation is the boundary (spec/product/dashboard.md): a plain member who has no gift in the game and is
  // not in the turn order sees only the game name and who is taking part, never the gifts or the turn state.
  // Helpers and the host keep the full view whatever they gave: helpers do the physical work from it.
  if (access.role === "player" && !players.has(access.memberId)) {
    return json(
      {
        id: gameId,
        name: board.name,
        drawn: board.draw !== null,
        ended: board.ended,
        limited: true as const,
        viewer,
        joined,
        participants,
        helpers,
      },
      200,
      { "cache-control": "no-store" },
    );
  }

  return json(
    { ...dashboardView(deps, gameId, board, names, access.role === "host"), limited: false as const, viewer, joined, participants, helpers },
    200,
    { "cache-control": "no-store" },
  );
}
