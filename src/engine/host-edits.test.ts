import { describe, expect, it } from "vitest";
import { deriveBoard, type GameEvent } from "./index";
import { ann, annHoldsGift1, bo, cy, drawnGame, helper, host, play, refusal } from "../../tests/engine-game";

/** Ann holds gift 1, bo holds gift 2, and cy is up. */
function twoHeld(): GameEvent[] {
  let h = annHoldsGift1();
  h = play(h, { type: "PickGift", giftNumber: 2 }, bo);
  return play(h, { type: "ConfirmPick", photoKey: null }, helper);
}

describe("host edit: who holds a gift", () => {
  it("moves a gift to another player directly", () => {
    let h = play(annHoldsGift1(), { type: "SetGiftHolder", giftNumber: 1, memberId: "p-cy" }, host);
    expect(deriveBoard(h).gifts[0]).toMatchObject({ opened: true, holder: "p-cy", stealCount: 0 });
    expect(h.at(-1)).toMatchObject({ type: "GiftHolderSet", giftNumber: 1, memberId: "p-cy", fromMemberId: "p-ann" });
    h = play(h, { type: "SetGiftHolder", giftNumber: 1, memberId: null }, host);
    expect(deriveBoard(h).gifts[0]).toMatchObject({ opened: true, holder: null });
  });

  it("opens a gift that was still wrapped when the host says who has it, with its photo to follow", () => {
    const h = play(annHoldsGift1(), { type: "SetGiftHolder", giftNumber: 3, memberId: "p-cy" }, host);
    expect(deriveBoard(h).gifts[2]).toMatchObject({ opened: true, holder: "p-cy", photoToFollow: true });
  });

  it("keeps a player to one gift, and refuses nothing-to-do, unknown gifts and people outside the game", () => {
    const h = twoHeld();
    expect(refusal(h, { type: "SetGiftHolder", giftNumber: 1, memberId: "p-bo" }, host)).toBe("member-already-holds-gift");
    expect(refusal(h, { type: "SetGiftHolder", giftNumber: 1, memberId: "p-ann" }, host)).toBe("no-changes");
    expect(refusal(h, { type: "SetGiftHolder", giftNumber: 3, memberId: null }, host)).toBe("no-changes");
    expect(refusal(h, { type: "SetGiftHolder", giftNumber: 9, memberId: "p-cy" }, host)).toBe("unknown-gift");
    expect(refusal(h, { type: "SetGiftHolder", giftNumber: 3, memberId: "stranger" }, host)).toBe("not-a-player");
  });

  it("refuses the gift whose pick is waiting to be opened", () => {
    const h = play(annHoldsGift1(), { type: "PickGift", giftNumber: 2 }, bo);
    expect(refusal(h, { type: "SetGiftHolder", giftNumber: 2, memberId: "p-cy" }, host)).toBe("pick-already-pending");
  });

  it("is refused before the draw, and to anyone but the host", () => {
    expect(refusal(drawnGame().slice(0, 5), { type: "SetGiftHolder", giftNumber: 1, memberId: "p-ann" }, host)).toBe("not-drawn");
    expect(refusal(annHoldsGift1(), { type: "SetGiftHolder", giftNumber: 1, memberId: "p-cy" }, helper)).toBe("not-permitted");
  });
});

describe("host edit: a gift's lock", () => {
  it("locks and unlocks an opened gift directly, whatever its steal count", () => {
    let h = play(annHoldsGift1(), { type: "SetGiftLock", giftNumber: 1, locked: true }, host);
    expect(deriveBoard(h).gifts[0]).toMatchObject({ locked: true, stealCount: 0 });
    h = play(h, { type: "SetGiftLock", giftNumber: 1, locked: false }, host);
    expect(deriveBoard(h).gifts[0]!.locked).toBe(false);
  });

  it("makes a locked gift unstealable until it is unlocked", () => {
    const h = play(annHoldsGift1(), { type: "SetGiftLock", giftNumber: 1, locked: true }, host);
    expect(refusal(h, { type: "StealGift", giftNumber: 1 }, bo)).toBe("gift-locked");
  });

  it("refuses a gift that is not opened, no change, and anyone but the host", () => {
    const h = annHoldsGift1();
    expect(refusal(h, { type: "SetGiftLock", giftNumber: 3, locked: true }, host)).toBe("gift-not-opened");
    expect(refusal(h, { type: "SetGiftLock", giftNumber: 1, locked: false }, host)).toBe("no-changes");
    expect(refusal(h, { type: "SetGiftLock", giftNumber: 9, locked: true }, host)).toBe("unknown-gift");
    expect(refusal(h, { type: "SetGiftLock", giftNumber: 1, locked: true }, helper)).toBe("not-permitted");
  });
});

describe("host edit: whose turn it is", () => {
  it("hands the turn to someone still waiting, who then drops out of the line, and the player it was taken from goes next", () => {
    const h = play(annHoldsGift1(), { type: "SetTurn", memberId: "p-cy" }, host);
    expect(deriveBoard(h)).toMatchObject({ turnHolder: "p-cy", waiting: ["p-bo"] });
  });

  it("hands the turn to a player who has already had theirs", () => {
    const h = play(annHoldsGift1(), { type: "SetTurn", memberId: "p-ann" }, host);
    expect(deriveBoard(h)).toMatchObject({ turnHolder: "p-ann", waiting: ["p-bo", "p-cy"] });
    expect(h.at(-2)).toMatchObject({ type: "TurnSet", memberId: "p-ann" });
  });

  it("starts the new holder's clock afresh", () => {
    const h = play(annHoldsGift1(), { type: "SetTurn", memberId: "p-cy" }, host, "2026-12-08T11:00:00.000Z");
    expect(deriveBoard(h).turnStartedAt).toBe("2026-12-08T11:00:00.000Z");
  });

  it("refuses the person already up, a pending pick, a stranger and anyone but the host", () => {
    const h = annHoldsGift1();
    expect(refusal(h, { type: "SetTurn", memberId: "p-bo" }, host)).toBe("no-changes");
    expect(refusal(h, { type: "SetTurn", memberId: "stranger" }, host)).toBe("not-a-player");
    expect(refusal(h, { type: "SetTurn", memberId: "p-cy" }, helper)).toBe("not-permitted");
    expect(refusal(play(h, { type: "PickGift", giftNumber: 2 }, bo), { type: "SetTurn", memberId: "p-cy" }, host)).toBe("pick-already-pending");
  });
});

describe("host edit: players after the draw", () => {
  it("adds a player at the end of the line by default, with the next draw position", () => {
    const h = play(annHoldsGift1(), { type: "AddPlayer", memberId: "p-dee" }, host);
    const board = deriveBoard(h);
    expect(board.waiting).toEqual(["p-cy", "p-dee"]);
    expect(board.draw!.order).toEqual(["p-ann", "p-bo", "p-cy", "p-dee"]);
  });

  it("adds a player at a chosen place in the line", () => {
    const h = play(annHoldsGift1(), { type: "AddPlayer", memberId: "p-dee", position: 0 }, host);
    expect(deriveBoard(h).waiting).toEqual(["p-dee", "p-cy"]);
  });

  it("refuses a player already in the game, a bad place, a game not drawn or with no turn under way", () => {
    const h = annHoldsGift1();
    expect(refusal(h, { type: "AddPlayer", memberId: "p-cy" }, host)).toBe("already-a-player");
    expect(refusal(h, { type: "AddPlayer", memberId: "p-dee", position: 5 }, host)).toBe("invalid-position");
    expect(refusal(h, { type: "AddPlayer", memberId: " " }, host)).toBe("member-required");
    expect(refusal(drawnGame().slice(0, 5), { type: "AddPlayer", memberId: "p-dee" }, host)).toBe("not-drawn");
    expect(refusal(h, { type: "AddPlayer", memberId: "p-dee" }, helper)).toBe("not-permitted");
  });

  it("removes a player from the line, keeping everyone's draw position", () => {
    const h = play(annHoldsGift1(), { type: "RemovePlayer", memberId: "p-cy" }, host);
    const board = deriveBoard(h);
    expect(board.waiting).toEqual([]);
    expect(board.draw!.order).toEqual(["p-ann", "p-bo", "p-cy"]);
    expect(board.removedPlayers).toEqual(["p-cy"]);
  });

  it("returns a removed player's gift to the pool, revealed and unowned, so anyone may take it", () => {
    let h = play(annHoldsGift1(), { type: "RemovePlayer", memberId: "p-ann" }, host);
    expect(deriveBoard(h).gifts[0]).toMatchObject({ opened: true, holder: null });
    h = play(h, { type: "TakeFreeGift", giftNumber: 1 }, bo);
    expect(deriveBoard(h).gifts[0]!.holder).toBe("p-bo");
  });

  it("passes the turn on when the player who is up is removed, and drops their pending pick", () => {
    let h = play(annHoldsGift1(), { type: "PickGift", giftNumber: 2 }, bo);
    h = play(h, { type: "RemovePlayer", memberId: "p-bo" }, host);
    expect(deriveBoard(h)).toMatchObject({ turnHolder: "p-cy", pendingPick: null, waiting: [] });
    expect(deriveBoard(h).gifts[1]).toMatchObject({ opened: false, holder: null });
  });

  it("ends the regular turns when the last player waiting is removed while another is up and nobody remains", () => {
    const h = play(play(annHoldsGift1(), { type: "RemovePlayer", memberId: "p-cy" }, host), { type: "RemovePlayer", memberId: "p-bo" }, host);
    expect(deriveBoard(h)).toMatchObject({ turnHolder: null, waiting: [] });
  });

  it("lets a removed player come back to their old draw position", () => {
    let h = play(annHoldsGift1(), { type: "RemovePlayer", memberId: "p-cy" }, host);
    h = play(h, { type: "AddPlayer", memberId: "p-cy" }, host);
    const board = deriveBoard(h);
    expect(board.draw!.order).toEqual(["p-ann", "p-bo", "p-cy"]);
    expect(board.removedPlayers).toEqual([]);
    expect(board.waiting).toEqual(["p-cy"]);
  });

  it("refuses removing someone who is not a player, or anyone but the host removing", () => {
    expect(refusal(annHoldsGift1(), { type: "RemovePlayer", memberId: "stranger" }, host)).toBe("not-a-player");
    expect(refusal(annHoldsGift1(), { type: "RemovePlayer", memberId: "p-cy" }, helper)).toBe("not-permitted");
  });
});

describe("host edits are steps: the host can undo them, and a helper cannot", () => {
  it("undoes each edit exactly", () => {
    const base = twoHeld();
    const edits = [
      { type: "SetGiftHolder", giftNumber: 3, memberId: "p-cy" },
      { type: "SetGiftLock", giftNumber: 1, locked: true },
      { type: "SetTurn", memberId: "p-ann" },
      { type: "AddPlayer", memberId: "p-dee" },
      { type: "RemovePlayer", memberId: "p-ann" },
    ] as const;
    for (const edit of edits) {
      const edited = play(base, edit, host);
      expect(refusal(edited, { type: "Undo" }, helper), edit.type).toBe("host-only-step");
      const want = deriveBoard(base);
      const got = deriveBoard(play(edited, { type: "Undo" }, host));
      expect({ gifts: got.gifts, waiting: got.waiting, turnHolder: got.turnHolder, draw: got.draw, removed: got.removedPlayers, chain: got.chain }, edit.type).toEqual({
        gifts: want.gifts,
        waiting: want.waiting,
        turnHolder: want.turnHolder,
        draw: want.draw,
        removed: want.removedPlayers,
        chain: want.chain,
      });
    }
  });

  it("does not restart the turn clock when an edit that leaves the turn alone is undone", () => {
    const base = annHoldsGift1();
    const h = play(play(base, { type: "SetGiftLock", giftNumber: 1, locked: true }, host, "2026-12-08T12:00:00.000Z"), { type: "Undo" }, host, "2026-12-08T12:30:00.000Z");
    expect(deriveBoard(h).turnStartedAt).toBe(deriveBoard(base).turnStartedAt);
  });
});

describe("undoing an edit that does not touch the turn", () => {
  it("leaves the turn's reminder and misses as they have since become", () => {
    let h = play(annHoldsGift1(), { type: "SetGiftLock", giftNumber: 1, locked: true }, host);
    h = [...h, { type: "ReminderDue", memberId: "p-bo", at: "2026-12-08T15:00:00.000Z" }];
    expect(deriveBoard(h).reminded).toBe(true);

    h = play(h, { type: "Undo" }, host, "2026-12-08T15:05:00.000Z");

    const board = deriveBoard(h);
    expect(board.gifts[0]!.locked).toBe(false);
    expect(board.reminded).toBe(true);
    expect(board.turnStartedAt).toBe(deriveBoard(annHoldsGift1()).turnStartedAt);
  });

  it("forgets a removed player as the last person stolen from", () => {
    let h = play(annHoldsGift1(), { type: "StealGift", giftNumber: 1 }, bo);
    h = play(h, { type: "RemovePlayer", memberId: "p-ann" }, host);
    expect(deriveBoard(h).lastStolenFrom).toEqual({});
  });
});
