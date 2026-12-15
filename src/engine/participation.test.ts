import { describe, expect, it } from "vitest";
import { deriveBoard, type GameEvent } from "./index";
import { annHoldsGift1, bo, cy, drawnGame, helper, host, play, refusal } from "../../tests/engine-game";

const register = (broughtBy: string, photoKey: string) => ({ type: "RegisterGift", broughtBy, photoKey }) as const;

describe("a first gift makes someone a player", () => {
  it("before the draw, only registers the gift: the draw is what gives turns", () => {
    const before = drawnGame().slice(0, 5);
    const h = play(before, register("p-dee", "k9"), host);

    expect(h.slice(before.length).map((e) => e.type)).toEqual(["GiftRegistered"]);
  });

  it("after the draw, puts them at the end of the line still to play, whoever registers the gift", () => {
    for (const actor of [host, helper]) {
      const h = play(drawnGame(), register("p-dee", "k9"), actor);
      const board = deriveBoard(h);

      expect(h.slice(-2).map((e) => e.type)).toEqual(["GiftRegistered", "PlayerAdded"]);
      expect(board.draw?.order).toEqual(["p-ann", "p-bo", "p-cy", "p-dee"]);
      expect(board.waiting).toEqual(["p-bo", "p-cy", "p-dee"]);
    }
  });

  it("gives someone with more gifts the same single turn", () => {
    let h = play(drawnGame(), register("p-dee", "k9"), host);
    h = play(h, register("p-dee", "k10"), helper);
    h = play(h, register("p-ann", "k11"), host);

    const board = deriveBoard(h);
    expect(board.draw?.order).toEqual(["p-ann", "p-bo", "p-cy", "p-dee"]);
    expect(board.waiting).toEqual(["p-bo", "p-cy", "p-dee"]);
    expect(h.filter((e) => e.type === "PlayerAdded")).toHaveLength(1);
  });

  it("is not a step of its own, so undo can never leave a gift in play with no turn behind it", () => {
    const before = annHoldsGift1();
    const h = play(before, register("p-dee", "k9"), host);

    // The last step is still the one before, not bringing dee in.
    expect(deriveBoard(h).lastStep).toEqual(deriveBoard(before).lastStep);
    expect(h.at(-1)).toMatchObject({ type: "PlayerAdded", memberId: "p-dee", viaGift: true });
  });

  it("is closed to people not yet playing once the regular turns are over, but not to those who already are", () => {
    let h = annHoldsGift1();
    h = play(h, { type: "PickGift", giftNumber: 2 }, bo);
    h = play(h, { type: "ConfirmPick", photoKey: null }, helper);
    h = play(h, { type: "PickGift", giftNumber: 3 }, cy);
    h = play(h, { type: "ConfirmPick", photoKey: null }, helper);
    expect(deriveBoard(h).turnHolder).toBeNull();

    expect(refusal(h, register("p-dee", "k9"), host)).toBe("closed-to-new-players");
    expect(() => play(h, register("p-ann", "k9"), host)).not.toThrow();
  });

  it("is still only for the host and helpers to register", () => {
    expect(refusal(drawnGame(), register("p-dee", "k9"), { memberId: "p-ann", role: "player" })).toBe("not-permitted");
  });
});

describe("the host is never a helper", () => {
  it("refuses the host seat, however the host acts", () => {
    const h: GameEvent[] = drawnGame().slice(0, 1);
    expect(
      refusal(h, { type: "AppointHelper", memberId: "host-seat" }, { memberId: "host-1", role: "host", hostMemberId: "host-seat" }),
    ).toBe("host-cannot-be-helper");
  });
});
