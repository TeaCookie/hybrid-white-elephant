import { describe, expect, it } from "vitest";
import { DEFAULT_RULES, deriveBoard, finalSwapOrder, finalSwapTurn, openedGiftPhotos, type Actor, type Command, type GameEvent, type Rules } from "./index";
import { helper, host, MORNING, play, refusal } from "../../tests/engine-game";

const player = (name: string): Actor => ({ memberId: `p-${name}`, role: "player" });
const [ann, bo, cy, di] = ["ann", "bo", "cy", "di"].map(player) as [Actor, Actor, Actor, Actor];
const everyone = [ann, bo, cy, di];

/** Four players drawn ann, bo, cy, di, with a gift each (brought by the next player along) and `extra` more. */
function drawn(rules: Partial<Rules> = {}, extra = 0): GameEvent[] {
  const gifts: GameEvent[] = Array.from({ length: 4 + extra }, (_, i) => ({
    type: "GiftRegistered",
    number: i + 1,
    label: `Gift ${i + 1}`,
    broughtBy: everyone[(i + 1) % 4]!.memberId,
    photoKey: `k${i + 1}`,
    altText: "",
    at: MORNING,
  }));
  return [
    { type: "GameCreated", name: "Office exchange", at: MORNING, rules: { ...DEFAULT_RULES, finalSwapPercent: 50, ...rules } },
    { type: "HelperAppointed", memberId: "helper-1", at: MORNING },
    ...gifts,
    { type: "DrawRun", seed: "s", order: everyone.map((p) => p.memberId), overridden: false, at: MORNING },
    { type: "TurnStarted", memberId: "p-ann", at: MORNING },
  ];
}

const open = (h: GameEvent[], who: Actor, giftNumber: number) =>
  play(play(h, { type: "PickGift", giftNumber }, who), { type: "ConfirmPick", photoKey: `opened-${giftNumber}` }, helper);

/** Every player opens the gift of their own draw position: ann holds 1, bo 2, cy 3, di 4. */
function finished(rules: Partial<Rules> = {}, extra = 0): GameEvent[] {
  return everyone.reduce((h, who, i) => open(h, who, i + 1), drawn(rules, extra));
}

const swap = (giftNumber: number): Command => ({ type: "FinalSwap", giftNumber });
const pass: Command = { type: "PassFinalSwap" };
const turn = (h: GameEvent[]) => finalSwapTurn(deriveBoard(h));
const order = (h: GameEvent[]) => finalSwapOrder(deriveBoard(h));
const holders = (h: GameEvent[]) => deriveBoard(h).gifts.map((g) => g.holder);

describe("final swap: who and in what order", () => {
  it("offers the first x% by draw position, rounded up, in reverse draw order", () => {
    expect(order(finished({ finalSwapPercent: 50 }))).toEqual(["p-bo", "p-ann"]);
    expect(order(finished({ finalSwapPercent: 26 }))).toEqual(["p-bo", "p-ann"]);
    expect(order(finished({ finalSwapPercent: 1 }))).toEqual(["p-ann"]);
    expect(order(finished({ finalSwapPercent: 100 }))).toEqual(["p-di", "p-cy", "p-bo", "p-ann"]);
  });

  it("is disabled at zero", () => {
    const h = finished({ finalSwapPercent: 0 });
    expect(order(h)).toEqual([]);
    expect(turn(h)).toBeNull();
    expect(refusal(h, swap(2), ann)).toBe("not-your-turn");
  });

  it("starts only once the regular turns are over", () => {
    const h = open(drawn(), ann, 1);
    expect(turn(h)).toBeNull();
    expect(refusal(h, swap(1), ann)).toBe("not-your-turn");
  });

  it("goes by draw position, not by the order turns were actually taken", () => {
    // Ann is pushed to the end of the line, but keeps draw position 1.
    let h = drawn({ finalSwapPercent: 25 });
    h = play(h, { type: "MoveTurn", memberId: "p-ann", position: 3 }, host);
    h = open(open(open(open(h, bo, 1), cy, 2), di, 3), ann, 4);
    expect(order(h)).toEqual(["p-ann"]);
  });

  it("passes to the next eligible player after a swap or a pass, then to nobody", () => {
    let h = finished();
    expect(turn(h)).toBe("p-bo");
    expect(refusal(h, swap(3), ann)).toBe("not-your-turn");
    h = play(h, pass, bo);
    expect(turn(h)).toBe("p-ann");
    expect(refusal(h, pass, bo)).toBe("not-your-turn");
    h = play(h, swap(3), ann);
    expect(turn(h)).toBeNull();
    expect(refusal(h, pass, ann)).toBe("not-your-turn");
  });
});

describe("final swap: the exchange", () => {
  it("trades gifts one for one", () => {
    const h = play(finished(), swap(4), bo);
    expect(holders(h)).toEqual(["p-ann", "p-di", "p-cy", "p-bo"]);
    expect(h.at(-1)).toMatchObject({ type: "FinalSwapMade", memberId: "p-bo", withMemberId: "p-di", giftNumber: 4, ownGiftNumber: 2 });
  });

  it("leaves steal counts and locks as they were, and ignores the steal rules", () => {
    let h = drawn({ stealLimit: 3, maxStealsPerChain: 1 });
    h = open(h, ann, 1);
    h = play(h, { type: "StealGift", giftNumber: 1 }, bo);
    h = open(h, ann, 2);
    h = open(open(h, cy, 3), di, 4);
    // Bo stole gift 1 from ann once. Ann (acting after bo) swaps it straight back, which a steal could not do.
    h = play(h, pass, bo);
    h = play(h, swap(1), ann);
    const gifts = deriveBoard(h).gifts;
    expect(gifts.map((g) => g.holder)).toEqual(["p-ann", "p-bo", "p-cy", "p-di"]);
    expect(gifts.map((g) => g.stealCount)).toEqual([1, 0, 0, 0]);
    expect(gifts.map((g) => g.locked)).toEqual([false, false, false, false]);
  });

  it("excludes locked gifts on both sides", () => {
    let h = finished();
    h = play(h, { type: "SetGiftLock", giftNumber: 4, locked: true }, host);
    expect(refusal(h, swap(4), bo)).toBe("gift-locked");
    h = play(h, { type: "SetGiftLock", giftNumber: 2, locked: true }, host);
    expect(refusal(h, swap(3), bo)).toBe("own-gift-locked");
    expect(turn(play(h, pass, bo))).toBe("p-ann");
  });

  it("needs a held gift on both sides", () => {
    let h = finished({}, 1);
    expect(refusal(h, swap(5), bo)).toBe("gift-not-opened");
    expect(refusal(h, swap(2), bo)).toBe("own-gift");
    expect(refusal(h, swap(9), bo)).toBe("unknown-gift");
    h = play(h, { type: "SetGiftHolder", giftNumber: 4, memberId: null }, host);
    expect(refusal(h, swap(4), bo)).toBe("gift-unowned");
    h = play(h, { type: "SetGiftHolder", giftNumber: 2, memberId: null }, host);
    expect(refusal(h, swap(3), bo)).toBe("no-gift-to-swap");
  });
});

describe("final swap: players leaving", () => {
  it("recomputes who is eligible from the players still in", () => {
    let h = finished({ finalSwapPercent: 50 });
    h = play(h, { type: "LeaveGame", gift: "keep" }, ann);
    // Half of three, rounded up: bo and cy.
    expect(order(h)).toEqual(["p-cy", "p-bo"]);
    expect(turn(h)).toBe("p-cy");
  });

  it("does not offer a second swap to someone who has had theirs", () => {
    let h = play(finished(), swap(4), bo);
    h = play(h, { type: "RemovePlayer", memberId: "p-ann" }, host);
    expect(order(h)).toEqual(["p-cy", "p-bo"]);
    expect(turn(h)).toBe("p-cy");
    expect(turn(play(h, pass, cy))).toBeNull();
  });

  it("waits while an extra turn is taken", () => {
    // Gift 2 was brought by cy: withdrawing it leaves bo owed a turn.
    let h = finished({}, 1);
    h = play(h, { type: "RemovePlayer", memberId: "p-cy", gift: "withdraw" }, host);
    h = play(h, { type: "RemovePlayer", memberId: "p-di", gift: "keep" }, host);
    expect(deriveBoard(h).turnHolder).toBe("p-bo");
    expect(turn(h)).toBeNull();
  });
});

describe("the percentage is frozen once the last regular turn begins", () => {
  const change: Command = { type: "UpdateRules", changes: { finalSwapPercent: 25 } };

  it("can change before it and not from then on", () => {
    let h = open(open(drawn(), ann, 1), bo, 2);
    h = play(h, change, host);
    h = open(h, cy, 3);
    expect(refusal(h, { type: "UpdateRules", changes: { finalSwapPercent: 75 } }, host)).toBe("final-swap-frozen");
    h = open(h, di, 4);
    expect(refusal(h, { type: "UpdateRules", changes: { finalSwapPercent: 75 } }, host)).toBe("final-swap-frozen");
  });

  it("freezes when the players still waiting leave, which makes the current turn the last", () => {
    let h = open(open(drawn(), ann, 1), bo, 2);
    h = play(h, { type: "LeaveGame", gift: "keep" }, di);
    expect(refusal(h, change, host)).toBe("final-swap-frozen");
  });

  it("freezes when the last player's removal ends the regular turns", () => {
    let h = open(open(open(drawn(), ann, 1), bo, 2), cy, 3);
    h = play(h, { type: "RemovePlayer", memberId: "p-di" }, host);
    expect(refusal(h, change, host)).toBe("final-swap-frozen");
  });
});

describe("undoing a final swap", () => {
  it("takes back a swap and gives that player the choice again", () => {
    let h = play(finished(), swap(4), bo);
    expect(deriveBoard(h).lastStep).toMatchObject({ kind: "swap", hostOnly: false });
    h = play(h, { type: "Undo" }, helper);
    expect(holders(h)).toEqual(["p-ann", "p-bo", "p-cy", "p-di"]);
    expect(turn(h)).toBe("p-bo");
    expect(deriveBoard(h).turnHolder).toBeNull();
  });

  it("takes back a pass", () => {
    let h = play(finished(), pass, bo);
    expect(deriveBoard(h).lastStep).toMatchObject({ kind: "swap-pass" });
    h = play(h, { type: "Undo" }, host);
    expect(turn(h)).toBe("p-bo");
  });

  it("is oversight: a helper cannot undo while the swap is theirs", () => {
    const h = play(finished(), pass, bo);
    expect(refusal(h, { type: "Undo" }, { memberId: "p-ann", role: "helper" })).toBe("self-oversight");
  });
});

describe("opening unclaimed gifts", () => {
  const openFifth: Command = { type: "OpenUnclaimedGift", giftNumber: 5, photoKey: "fifth" };

  it("lets a helper or the host open and photograph one once the turns are over", () => {
    const h = play(finished({}, 1), openFifth, helper);
    expect(deriveBoard(h).gifts[4]).toMatchObject({ opened: true, holder: null, photoToFollow: false });
    expect(openedGiftPhotos(h).get(5)).toBe("fifth");
    expect(refusal(h, openFifth, helper)).toBe("gift-already-opened");
    expect(refusal(finished({}, 1), openFifth, ann)).toBe("not-permitted");
  });

  it("is refused while turns are still being taken", () => {
    expect(refusal(drawn({}, 1), openFifth, host)).toBe("turns-not-over");
  });

  it("is refused for a gift someone holds, and needs a photo", () => {
    const h = finished({}, 1);
    expect(refusal(h, { type: "OpenUnclaimedGift", giftNumber: 1, photoKey: "x" }, host)).toBe("gift-not-free");
    expect(refusal(h, { type: "OpenUnclaimedGift", giftNumber: 5, photoKey: " " }, host)).toBe("photo-required");
  });

  it("can photograph an unclaimed gift that was opened without a photo", () => {
    // The host hands the wrapped fifth gift to someone and takes it back: it is open, with no photo.
    let h = finished({}, 1);
    h = play(h, { type: "SetGiftHolder", giftNumber: 4, memberId: null }, host);
    h = play(h, { type: "SetGiftHolder", giftNumber: 5, memberId: "p-di" }, host);
    h = play(h, { type: "SetGiftHolder", giftNumber: 5, memberId: null }, host);
    h = play(h, openFifth, helper);
    expect(deriveBoard(h).gifts[4]).toMatchObject({ opened: true, photoToFollow: false });
  });

  it("stays open when an earlier change of holder is undone", () => {
    let h = finished({}, 1);
    h = play(h, { type: "SetGiftHolder", giftNumber: 4, memberId: null }, host);
    h = play(h, openFifth, helper);
    h = play(h, { type: "Undo" }, host);
    expect(deriveBoard(h).gifts[4]).toMatchObject({ opened: true, photoToFollow: false });
  });
});

describe("ending the game", () => {
  const end: Command = { type: "EndGame" };

  it("is the host's alone", () => {
    expect(refusal(finished(), end, helper)).toBe("not-permitted");
    expect(deriveBoard(play(finished(), end, host)).ended).toBe(true);
  });

  it("waits for the regular turns, but not for the final swaps", () => {
    expect(refusal(drawn(), end, host)).toBe("turns-not-over");
    const h = play(finished(), end, host);
    expect(turn(h)).toBeNull();
  });

  it("leaves nothing to do afterwards but describe gifts", () => {
    const h = play(finished({}, 1), end, host);
    for (const command of [end, { type: "Undo" }, { type: "UpdateRules", changes: { stealLimit: 2 } }] as Command[]) {
      expect(refusal(h, command, host)).toBe("game-ended");
    }
    expect(refusal(h, pass, bo)).toBe("game-ended");
    expect(refusal(h, { type: "OpenUnclaimedGift", giftNumber: 5, photoKey: "x" }, host)).toBe("game-ended");
    expect(play(h, { type: "SetGiftAltText", giftNumber: 1, altText: "A mug" }, host)).toHaveLength(h.length + 1);
  });
});

describe("ending a game with fewer gifts than players", () => {
  /** Three gifts for four players: after three opens, di is up with nothing left to open. */
  const short = () => open(open(open(drawn({}, -1), ann, 1), bo, 2), cy, 3);

  it("lets the host end it once there is nothing left to open or take", () => {
    expect(deriveBoard(short()).turnHolder).toBe("p-di");
    const board = deriveBoard(play(short(), { type: "EndGame" }, host));
    expect(board).toMatchObject({ ended: true, turnHolder: null, turnClockRunning: false, regularTurnsOver: true });
  });

  it("still waits while a pick is pending or a gift is free to take", () => {
    const picked = play(open(open(drawn({}, -1), ann, 1), bo, 2), { type: "PickGift", giftNumber: 3 }, cy);
    expect(refusal(picked, { type: "EndGame" }, host)).toBe("turns-not-over");
    const freed = play(short(), { type: "SetGiftHolder", giftNumber: 1, memberId: null }, host);
    expect(refusal(freed, { type: "EndGame" }, host)).toBe("turns-not-over");
  });
});

describe("the freeze after an undo", () => {
  it("holds when the turn would come back to players who have left and nobody is waiting", () => {
    // Cy confirms while di is still to play; then both leave, and the confirm is undone.
    let h = open(open(open(drawn(), ann, 1), bo, 2), cy, 3);
    h = play(h, { type: "LeaveGame", gift: "keep" }, cy);
    h = play(h, { type: "LeaveGame", gift: "keep" }, di);
    h = play(h, { type: "Undo" }, host);
    expect(deriveBoard(h)).toMatchObject({ regularTurnsOver: true, finalSwapFrozen: true });
  });
});
