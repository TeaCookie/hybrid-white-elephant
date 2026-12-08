import { describe, expect, it } from "vitest";
import { clockEvents, deriveBoard, type Actor, type GameEvent } from "./index";
import { ann, bo, cy, helper, host, MORNING, play, refusal } from "../../tests/engine-game";

/** Four players (ann, bo, cy, dee) who each brought the gift numbered after their place; ann is up. */
function fourPlayers(): GameEvent[] {
  const ids = ["p-ann", "p-bo", "p-cy", "p-dee"];
  const gifts: GameEvent[] = ids.map((broughtBy, i) => ({ type: "GiftRegistered", number: i + 1, label: `Gift ${i + 1}`, broughtBy, photoKey: `k${i + 1}`, altText: "", at: MORNING }));
  return [
    { type: "GameCreated", name: "Office exchange", at: MORNING, rules: deriveBoard([]).rules },
    { type: "HelperAppointed", memberId: "helper-1", at: MORNING },
    ...gifts,
    { type: "DrawRun", seed: "s", order: ids, overridden: false, at: MORNING },
    { type: "TurnStarted", memberId: "p-ann", at: MORNING },
  ];
}

const opens = (h: GameEvent[], who: typeof ann, giftNumber: number) =>
  play(play(h, { type: "PickGift", giftNumber }, who), { type: "ConfirmPick", photoKey: null }, helper);

/** Ann holds gift 4 (dee's), and bo is up. */
const annHoldsDeesGift = () => opens(fourPlayers(), ann, 4);

const numbers = (h: GameEvent[]) => deriveBoard(h).gifts.map((g) => g.number);

describe("a withdrawn held gift", () => {
  it("leaves the game, and its holder gets an extra turn right after the current one", () => {
    let h = play(annHoldsDeesGift(), { type: "RemovePlayer", memberId: "p-dee", gift: "withdraw" }, host);
    expect(numbers(h)).toEqual([1, 2, 3]);
    expect(deriveBoard(h)).toMatchObject({ turnHolder: "p-bo", extraTurns: ["p-ann"], waiting: ["p-cy"] });

    h = opens(h, bo, 1);
    expect(deriveBoard(h)).toMatchObject({ turnHolder: "p-ann", extraTurns: [], waiting: ["p-cy"] });

    h = opens(h, ann, 2);
    expect(deriveBoard(h).turnHolder).toBe("p-cy");
  });

  it("stays in the game when the host keeps it, which is the default", () => {
    const h = play(annHoldsDeesGift(), { type: "RemovePlayer", memberId: "p-dee" }, host);
    expect(numbers(h)).toEqual([1, 2, 3, 4]);
    expect(deriveBoard(h).extraTurns).toEqual([]);
  });
});

const dee: Actor = { memberId: "p-dee", role: "player" };
const leaves = (h: GameEvent[], who: Actor, gift: "keep" | "withdraw") => play(h, { type: "LeaveGame", gift }, who);
const undo = (h: GameEvent[]) => play(h, { type: "Undo" }, host);

describe("pending picks are never interrupted", () => {
  it("leaves another player's pending pick alone when a held gift is withdrawn", () => {
    let h = play(annHoldsDeesGift(), { type: "PickGift", giftNumber: 1 }, bo);
    h = leaves(h, dee, "withdraw");
    expect(deriveBoard(h)).toMatchObject({ turnHolder: "p-bo", pendingPick: { memberId: "p-bo", giftNumber: 1 }, extraTurns: ["p-ann"] });
    h = play(h, { type: "ConfirmPick", photoKey: null }, helper);
    expect(deriveBoard(h).turnHolder).toBe("p-ann");
  });

  it("lets a pick of the withdrawn gift be confirmed, then withdraws it and gives the picker the next turn", () => {
    let h = play(annHoldsDeesGift(), { type: "PickGift", giftNumber: 3 }, bo);
    h = leaves(h, cy, "withdraw");
    expect(deriveBoard(h).pendingPick).toEqual({ memberId: "p-bo", giftNumber: 3 });
    expect(numbers(h)).toContain(3);

    h = play(h, { type: "ConfirmPick", photoKey: null }, helper);
    expect(numbers(h)).not.toContain(3);
    expect(deriveBoard(h)).toMatchObject({ turnHolder: "p-bo", pendingPick: null, extraTurns: [] });
  });

  it("withdraws the gift at once if the pick of it is dropped", () => {
    let h = play(annHoldsDeesGift(), { type: "PickGift", giftNumber: 3 }, bo);
    h = play(h, { type: "RemovePlayer", memberId: "p-cy", gift: "withdraw" }, host);
    h = play(h, { type: "RemovePlayer", memberId: "p-bo" }, host);
    expect(numbers(h)).not.toContain(3);
  });
});

describe("extra turns", () => {
  it("wait for a chain of steals to end", () => {
    // Ann holds dee's gift, bo holds gift 1, cy is up.
    let h = opens(annHoldsDeesGift(), bo, 1);
    h = leaves(h, dee, "withdraw");
    h = play(h, { type: "StealGift", giftNumber: 1 }, cy);
    expect(deriveBoard(h).turnHolder).toBe("p-bo");
    h = opens(h, bo, 2);
    expect(deriveBoard(h).turnHolder).toBe("p-ann");
  });

  it("start at once when no turn is under way", () => {
    let h = opens(opens(opens(annHoldsDeesGift(), bo, 1), cy, 2), dee, 3);
    expect(deriveBoard(h).turnHolder).toBeNull();
    h = play(h, { type: "RemovePlayer", memberId: "p-dee", gift: "withdraw" }, host);
    expect(deriveBoard(h)).toMatchObject({ turnHolder: "p-ann", extraTurns: [] });
  });

  it("come next when the player who is up is pushed", () => {
    const h = leaves(annHoldsDeesGift(), dee, "withdraw");
    const events = clockEvents(h, new Date("2026-12-10T12:00:00.000Z"));
    expect(deriveBoard([...h, ...events])).toMatchObject({ turnHolder: "p-ann", waiting: ["p-cy", "p-bo"] });
  });

  it("are not given to the player who is leaving", () => {
    const h = leaves(opens(fourPlayers(), ann, 1), ann, "withdraw");
    expect(deriveBoard(h)).toMatchObject({ extraTurns: [], turnHolder: "p-bo" });
  });
});

describe("a departing player's held gift", () => {
  it("is opened and unowned, and taking it counts no steal", () => {
    let h = leaves(annHoldsDeesGift(), ann, "keep");
    expect(deriveBoard(h).gifts[3]).toMatchObject({ opened: true, holder: null });
    h = play(h, { type: "TakeFreeGift", giftNumber: 4 }, bo);
    expect(deriveBoard(h).gifts[3]).toMatchObject({ holder: "p-bo", stealCount: 0, locked: false });
  });
});

describe("leaving the game", () => {
  it("passes the turn on when the player who is up leaves, and takes them out of the order", () => {
    const h = leaves(fourPlayers(), ann, "keep");
    expect(deriveBoard(h)).toMatchObject({ turnHolder: "p-bo", waiting: ["p-cy", "p-dee"], removedPlayers: ["p-ann"] });
  });

  it("works before the draw, and keeps the leaver out of it", () => {
    let h = fourPlayers().slice(0, 6);
    h = leaves(h, dee, "withdraw");
    expect(numbers(h)).toEqual([1, 2, 3]);
    h = play(h, { type: "RunDraw", seed: "s", players: ["p-ann", "p-bo", "p-cy", "p-dee"] }, host);
    expect([...deriveBoard(h).draw!.order].sort()).toEqual(["p-ann", "p-bo", "p-cy"]);
  });

  it("gives a gift registered after a withdrawal the next number", () => {
    let h = leaves(fourPlayers().slice(0, 6), dee, "withdraw");
    h = play(h, { type: "RegisterGift", broughtBy: "p-ann", photoKey: "k5" }, host);
    expect(numbers(h)).toEqual([1, 2, 3, 5]);
  });

  it("refuses a second time, a choice that is neither, and the host adding the leaver back", () => {
    const h = leaves(annHoldsDeesGift(), cy, "keep");
    expect(refusal(h, { type: "LeaveGame", gift: "keep" }, cy)).toBe("already-left");
    expect(refusal(h, { type: "LeaveGame", gift: "burn" as never }, bo)).toBe("invalid-gift-choice");
    expect(refusal(h, { type: "AddPlayer", memberId: "p-cy" }, host)).toBe("already-left");
  });
});

describe("host removal and undo", () => {
  it("can be removed before the draw, and the host can undo that", () => {
    const base = fourPlayers().slice(0, 6);
    const h = play(base, { type: "RemovePlayer", memberId: "p-dee", gift: "withdraw" }, host);
    expect(numbers(h)).toEqual([1, 2, 3]);
    expect(numbers(undo(h))).toEqual([1, 2, 3, 4]);
    expect(deriveBoard(undo(h)).removedPlayers).toEqual([]);
  });

  it("cannot be undone once the draw has run, which stays run", () => {
    let h = play(fourPlayers().slice(0, 6), { type: "RemovePlayer", memberId: "p-dee" }, host);
    h = play(h, { type: "RunDraw", seed: "s", players: ["p-ann", "p-bo", "p-cy"] }, host);
    expect(refusal(h, { type: "Undo" }, host)).toBe("nothing-to-undo");
  });

  it("restores a withdrawn gift to its holder and takes back the extra turn", () => {
    const base = annHoldsDeesGift();
    const h = undo(play(base, { type: "RemovePlayer", memberId: "p-dee", gift: "withdraw" }, host));
    expect(deriveBoard(h).gifts).toEqual(deriveBoard(base).gifts);
    expect(deriveBoard(h)).toMatchObject({ withdrawnGifts: [], extraTurns: [], removedPlayers: [], turnHolder: "p-bo" });
  });
});

describe("undo never brings back someone who left", () => {
  it("passes the turn on when it would return to them", () => {
    let h = opens(fourPlayers(), ann, 1);
    h = leaves(h, ann, "keep");
    h = undo(h);
    expect(deriveBoard(h)).toMatchObject({ turnHolder: "p-bo", removedPlayers: ["p-ann"], waiting: ["p-cy", "p-dee"] });
    expect(deriveBoard(h).gifts[0]).toMatchObject({ opened: true, holder: null });
  });

  it("keeps their withdrawn gift out, and still owes its holder a turn", () => {
    // Ann holds dee's gift; bo opens gift 1; dee leaves; the host undoes bo's open.
    let h = leaves(opens(annHoldsDeesGift(), bo, 1), dee, "withdraw");
    h = undo(h);
    expect(numbers(h)).toEqual([1, 2, 3]);
    expect(deriveBoard(h)).toMatchObject({ turnHolder: "p-bo", extraTurns: ["p-ann"], removedPlayers: ["p-dee"] });
  });

  it("keeps their withdrawn gift out when the open of it is undone", () => {
    const h = undo(leaves(annHoldsDeesGift(), dee, "withdraw"));
    expect(numbers(h)).toEqual([1, 2, 3]);
    expect(deriveBoard(h).turnHolder).toBe("p-ann");
    expect(deriveBoard(h).extraTurns).toEqual([]);
  });
});

describe("undo around a gift already withdrawn", () => {
  it("keeps it out when its bringer, already removed by the host, then leaves and withdraws it too", () => {
    let h = play(annHoldsDeesGift(), { type: "RemovePlayer", memberId: "p-dee", gift: "withdraw" }, host);
    h = undo(leaves(h, dee, "withdraw"));
    expect(numbers(h)).toEqual([1, 2, 3]);
    expect(deriveBoard(h)).toMatchObject({ removedPlayers: ["p-dee"], extraTurns: ["p-ann"], turnHolder: "p-bo" });
  });

  it("moves the extra turn back with an undone change of holder", () => {
    // Ann holds dee's gift; the host hands it to cy; dee leaves with it; the host takes back the hand-over.
    let h = play(annHoldsDeesGift(), { type: "SetGiftHolder", giftNumber: 4, memberId: "p-cy" }, host);
    h = leaves(h, dee, "withdraw");
    expect(deriveBoard(h).extraTurns).toEqual(["p-cy"]);
    h = undo(h);
    expect(deriveBoard(h).extraTurns).toEqual(["p-ann"]);
    expect(deriveBoard(h).withdrawnGifts).toMatchObject([{ number: 4, holder: null }]);
  });
});
