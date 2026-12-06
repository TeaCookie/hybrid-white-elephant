import { describe, expect, it } from "vitest";
import { deriveBoard, DEFAULT_RULES, type GameEvent } from "./index";
import { ann, annHoldsGift1, bo, cy, drawnGame, helper, host, MORNING, play, refusal } from "../../tests/engine-game";

describe("undo: a steal", () => {
  it("gives the gift back, takes the steal off its count and returns the turn to the thief", () => {
    let h = annHoldsGift1();
    h = play(h, { type: "StealGift", giftNumber: 1 }, bo);
    expect(deriveBoard(h).turnHolder).toBe("p-ann");

    h = play(h, { type: "Undo" }, host);

    const board = deriveBoard(h);
    expect(board.gifts[0]).toMatchObject({ holder: "p-ann", stealCount: 0, locked: false });
    expect(board.turnHolder).toBe("p-bo");
    expect(board.chain).toEqual({ startedBy: "p-bo", steals: [] });
  });
});

describe("undo: an open", () => {
  it("leaves the gift revealed and held by nobody, and returns to the same player's turn", () => {
    let h = drawnGame();
    h = play(h, { type: "PickGift", giftNumber: 1 }, ann);
    h = play(h, { type: "ConfirmPick", photoKey: "opened-1" }, helper, "2026-12-08T10:05:00.000Z");
    expect(deriveBoard(h).turnHolder).toBe("p-bo");

    h = play(h, { type: "Undo" }, helper, "2026-12-08T10:06:00.000Z");

    const board = deriveBoard(h);
    expect(board.gifts[0]).toMatchObject({ opened: true, holder: null, photoToFollow: false });
    expect(board.pendingPick).toBeNull();
    expect(board.turnHolder).toBe("p-ann");
    // Bo's turn has not been taken away: they are still next.
    expect(board.waiting).toEqual(["p-bo", "p-cy"]);
  });

  it("gives the player whose turn it is again a fresh deadline from the moment of the undo", () => {
    let h = drawnGame();
    h = play(h, { type: "PickGift", giftNumber: 1 }, ann);
    h = play(h, { type: "ConfirmPick", photoKey: null }, helper, "2026-12-08T10:05:00.000Z");
    h = play(h, { type: "Undo" }, helper, "2026-12-08T10:06:00.000Z");

    const board = deriveBoard(h);
    expect(board.turnStartedAt).toBe("2026-12-08T10:06:00.000Z");
    expect(board.turnClockRunning).toBe(true);
    expect(board.gifts[0]!.photoToFollow).toBe(true);
  });

  it("puts the turn back on the last player when the final pick is undone", () => {
    let h = annHoldsGift1();
    h = play(h, { type: "PickGift", giftNumber: 2 }, bo);
    h = play(h, { type: "ConfirmPick", photoKey: null }, helper);
    h = play(h, { type: "PickGift", giftNumber: 3 }, cy);
    h = play(h, { type: "ConfirmPick", photoKey: null }, helper);
    expect(deriveBoard(h).turnHolder).toBeNull();

    h = play(h, { type: "Undo" }, host);

    expect(deriveBoard(h).turnHolder).toBe("p-cy");
  });
});

describe("undo: a pick that has not been opened", () => {
  it("clears the pending pick and gives the picker a fresh clock", () => {
    let h = drawnGame();
    h = play(h, { type: "PickGift", giftNumber: 2 }, ann, "2026-12-08T10:01:00.000Z");
    h = play(h, { type: "Undo" }, helper, "2026-12-08T10:02:00.000Z");

    const board = deriveBoard(h);
    expect(board.pendingPick).toBeNull();
    expect(board.gifts[1]).toMatchObject({ opened: false, holder: null });
    expect(board.turnHolder).toBe("p-ann");
    expect(board.turnStartedAt).toBe("2026-12-08T10:02:00.000Z");
  });
});

describe("undo: one step at a time, last first", () => {
  it("takes back each step in turn, back to the start of the draw", () => {
    let h = annHoldsGift1();
    h = play(h, { type: "StealGift", giftNumber: 1 }, bo);
    h = play(h, { type: "Undo" }, host);
    expect(deriveBoard(h).turnHolder).toBe("p-bo");
    h = play(h, { type: "Undo" }, host);
    expect(deriveBoard(h).gifts[0]).toMatchObject({ opened: true, holder: null });
    h = play(h, { type: "Undo" }, host);
    expect(deriveBoard(h)).toMatchObject({ turnHolder: "p-ann", pendingPick: null, lastStep: null });
    // A gift that has been unwrapped stays revealed, even when the pick that led to it is taken back too.
    expect(deriveBoard(h).gifts[0]).toMatchObject({ opened: true, holder: null });
    expect(refusal(h, { type: "Undo" }, host)).toBe("nothing-to-undo");
  });

  it("keeps a revealed gift's photo-to-follow flag when the pick before it is undone", () => {
    let h = drawnGame();
    h = play(h, { type: "PickGift", giftNumber: 1 }, ann);
    h = play(h, { type: "ConfirmPick", photoKey: null }, helper);
    h = play(h, { type: "Undo" }, host);
    h = play(h, { type: "Undo" }, host);
    expect(deriveBoard(h).gifts[0]).toMatchObject({ opened: true, holder: null, photoToFollow: true });
  });

  it("keeps the log: an undo adds an event and removes none", () => {
    const before = annHoldsGift1();
    const after = play(before, { type: "Undo" }, host);
    expect(after.slice(0, before.length)).toEqual(before);
    expect(after.at(-1)).toMatchObject({ type: "StepUndone", kind: "confirm", undoneBy: "host-1", role: "host" });
  });

  it("leaves alone what is not a step: a gift registered since, new rules and a newly appointed helper", () => {
    let h = annHoldsGift1();
    h = play(h, { type: "StealGift", giftNumber: 1 }, bo);
    h = play(h, { type: "RegisterGift", broughtBy: "p-bo", photoKey: "k4", altText: "late" }, host);
    h = play(h, { type: "UpdateRules", changes: { stealLimit: 2 } }, host);
    h = play(h, { type: "AppointHelper", memberId: "helper-2" }, host);

    h = play(h, { type: "Undo" }, host);

    const board = deriveBoard(h);
    expect(board.gifts.map((g) => g.label)).toEqual(["Gift 1", "Gift 2", "Gift 3", "Gift 4"]);
    expect(board.gifts[3]!.altText).toBe("late");
    expect(board.rules.stealLimit).toBe(2);
    expect(board.ruleVersion).toBe(2);
    expect(board.helpers).toEqual(["helper-1", "helper-2"]);
    expect(board.gifts[0]).toMatchObject({ holder: "p-ann", stealCount: 0 });
  });

  it("takes back a push, restoring the missed-deadline count", () => {
    let h = drawnGame();
    h = [...h, { type: "TurnPushed", memberId: "p-ann", at: "2026-12-09T18:00:00.000Z" }, { type: "TurnStarted", memberId: "p-bo", at: "2026-12-09T18:00:00.000Z" }];
    expect(deriveBoard(h)).toMatchObject({ turnHolder: "p-bo", misses: { "p-ann": 1 } });

    h = play(h, { type: "Undo" }, host, "2026-12-09T18:05:00.000Z");

    expect(deriveBoard(h)).toMatchObject({ turnHolder: "p-ann", waiting: ["p-bo", "p-cy"], misses: {} });
  });
});

describe("undo: who may, and how far back", () => {
  // 2026-12-08 is a Tuesday; working hours start at 09:00 UTC.
  it("lets a helper undo a step taken since today's working hours began", () => {
    const h = annHoldsGift1(); // at 10:00
    expect(play(h, { type: "Undo" }, helper, "2026-12-08T16:59:00.000Z").at(-1)).toMatchObject({ type: "StepUndone", role: "helper" });
  });

  it("stops a helper at the start of today's working hours", () => {
    const yesterday = annHoldsGift1().map((e) => ("at" in e ? { ...e, at: "2026-12-07T15:00:00.000Z" } : e)) as GameEvent[];
    expect(refusal(yesterday, { type: "Undo" }, helper, "2026-12-08T09:30:00.000Z")).toBe("undo-limit-reached");
  });

  it("measures today's working hours in the game's timezone", () => {
    const vancouver = { ...DEFAULT_RULES, timezone: "America/Vancouver" }; // 09:00 there is 17:00 UTC in December
    const h = annHoldsGift1().map((e) => (e.type === "GameCreated" ? { ...e, rules: vancouver } : e)) as GameEvent[];
    // The steps were taken at 10:00 UTC, which is 02:00 in Vancouver: before that day's working hours began.
    expect(refusal(h, { type: "Undo" }, helper, "2026-12-08T18:00:00.000Z")).toBe("undo-limit-reached");
    expect(play(h, { type: "Undo" }, host, "2026-12-08T18:00:00.000Z").at(-1)).toMatchObject({ type: "StepUndone", role: "host" });
  });

  it("has no limit for the host, however old the step", () => {
    const old = annHoldsGift1().map((e) => ("at" in e ? { ...e, at: "2026-11-02T15:00:00.000Z" } : e)) as GameEvent[];
    expect(play(old, { type: "Undo" }, host, "2026-12-08T09:30:00.000Z").at(-1)).toMatchObject({ type: "StepUndone" });
  });

  it("does not let a helper undo while it is their own turn", () => {
    let h = drawnGame();
    h = [...h, { type: "TurnStarted", memberId: "helper-1", at: MORNING }];
    expect(refusal(h, { type: "Undo" }, helper)).toBe("self-oversight");
  });

  it("does not let a player undo", () => {
    expect(refusal(annHoldsGift1(), { type: "Undo" }, ann)).toBe("not-permitted");
  });

  it("refuses a helper the host's own edits", () => {
    const h = play(annHoldsGift1(), { type: "MoveTurn", memberId: "p-cy", position: 0 }, host);
    expect(refusal(h, { type: "Undo" }, helper)).toBe("host-only-step");
    expect(play(h, { type: "Undo" }, host).at(-1)).toMatchObject({ type: "StepUndone", kind: "move" });
  });
});

/** Ann's open was undone: gift 1 is revealed and unowned, and ann is up again. */
function giftRevealedAndUnowned(): GameEvent[] {
  return play(annHoldsGift1(), { type: "Undo" }, host);
}

describe("a revealed gift nobody holds: the free pick", () => {
  it("lets whoever is up take it, with no steal, and passes the turn on", () => {
    let h = giftRevealedAndUnowned();
    h = play(h, { type: "TakeFreeGift", giftNumber: 1 }, ann);

    const board = deriveBoard(h);
    expect(board.gifts[0]).toMatchObject({ opened: true, holder: "p-ann", stealCount: 0, locked: false });
    expect(board.turnHolder).toBe("p-bo");
    expect(board.chain).toEqual({ startedBy: "p-bo", steals: [] });
  });

  it("is open to anyone on their own turn, not only the original picker", () => {
    let h = giftRevealedAndUnowned();
    h = play(h, { type: "PickGift", giftNumber: 2 }, ann);
    h = play(h, { type: "ConfirmPick", photoKey: null }, helper);
    expect(deriveBoard(h).turnHolder).toBe("p-bo");

    h = play(h, { type: "TakeFreeGift", giftNumber: 1 }, bo);

    expect(deriveBoard(h).gifts[0]).toMatchObject({ holder: "p-bo", stealCount: 0 });
  });

  it("ends the game's regular turns when the last player takes it", () => {
    let h = giftRevealedAndUnowned();
    h = play(h, { type: "PickGift", giftNumber: 2 }, ann);
    h = play(h, { type: "ConfirmPick", photoKey: null }, helper);
    h = play(h, { type: "PickGift", giftNumber: 3 }, bo);
    h = play(h, { type: "ConfirmPick", photoKey: null }, helper);
    h = play(h, { type: "TakeFreeGift", giftNumber: 1 }, cy);

    expect(deriveBoard(h)).toMatchObject({ turnHolder: null, waiting: [] });
  });

  it("is refused out of turn, with a pick pending, for an unopened gift and for a held one", () => {
    const h = giftRevealedAndUnowned();
    expect(refusal(h, { type: "TakeFreeGift", giftNumber: 1 }, bo)).toBe("not-your-turn");
    expect(refusal(h, { type: "TakeFreeGift", giftNumber: 2 }, ann)).toBe("gift-not-opened");
    expect(refusal(h, { type: "TakeFreeGift", giftNumber: 9 }, ann)).toBe("unknown-gift");

    const pending = play(h, { type: "PickGift", giftNumber: 2 }, ann);
    expect(refusal(pending, { type: "TakeFreeGift", giftNumber: 1 }, ann)).toBe("pick-already-pending");

    const held = play(annHoldsGift1(), { type: "PickGift", giftNumber: 2 }, bo);
    const heldAfter = play(held, { type: "ConfirmPick", photoKey: null }, helper);
    expect(refusal(heldAfter, { type: "TakeFreeGift", giftNumber: 1 }, cy)).toBe("gift-not-free");
  });

  it("cannot be stolen, since nobody holds it, and the refusal says why", () => {
    let h = giftRevealedAndUnowned();
    h = play(h, { type: "PickGift", giftNumber: 2 }, ann);
    h = play(h, { type: "ConfirmPick", photoKey: null }, helper);
    expect(refusal(h, { type: "StealGift", giftNumber: 1 }, bo)).toBe("gift-unowned");
  });

  it("is undone like any step, putting the gift back and the turn on the taker", () => {
    let h = play(giftRevealedAndUnowned(), { type: "TakeFreeGift", giftNumber: 1 }, ann);
    h = play(h, { type: "Undo" }, helper);

    const board = deriveBoard(h);
    expect(board.gifts[0]).toMatchObject({ opened: true, holder: null });
    expect(board.turnHolder).toBe("p-ann");
  });
});
