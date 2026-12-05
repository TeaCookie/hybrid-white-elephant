import { describe, expect, it } from "vitest";
import {
  clockEvents,
  decide,
  deriveBoard,
  DEFAULT_RULES,
  turnClock,
  type Actor,
  type Command,
  type GameEvent,
  type Rules,
} from "./index";

const host: Actor = { memberId: "host", role: "host" };

// 2026-12-04 is a Friday. The default rules are Monday to Friday, 09:00 to 17:00, UTC.
const FRIDAY_4PM = "2026-12-04T16:00:00.000Z";
const MONDAY_8AM = "2026-12-07T08:00:00.000Z";
const MONDAY_4PM = "2026-12-07T16:00:00.000Z";
const TUESDAY_4PM = "2026-12-08T16:00:00.000Z";
const WEDNESDAY_4PM = "2026-12-09T16:00:00.000Z";
const THURSDAY_4PM = "2026-12-10T16:00:00.000Z";

function game(players = ["a", "b", "c"], at = FRIDAY_4PM, rules: Partial<Rules> = {}): GameEvent[] {
  return [
    { type: "GameCreated", name: "G", at, rules: { ...DEFAULT_RULES, ...rules } },
    ...[1, 2, 3].map(
      (number): GameEvent => ({ type: "GiftRegistered", number, label: `Gift ${number}`, broughtBy: "a", photoKey: "k", altText: "", at }),
    ),
    { type: "DrawRun", seed: "s", order: players, overridden: false, at },
    { type: "TurnStarted", memberId: players[0]!, at },
  ];
}

/** Runs the clock at `time` and returns the longer history. */
function tick(history: GameEvent[], time: string): GameEvent[] {
  return [...history, ...clockEvents(history, new Date(time))];
}

function run(history: GameEvent[], command: Command, actor: Actor = host, time = FRIDAY_4PM): GameEvent[] {
  const result = decide({ history, command, actor, version: history.length, now: new Date(time) });
  if (!result.ok) throw new Error(result.reason);
  return [...history, ...result.events];
}

function refusal(history: GameEvent[], command: Command, actor: Actor = host) {
  const result = decide({ history, command, actor, version: history.length, now: new Date(FRIDAY_4PM) });
  return result.ok ? null : result.reason;
}

const deadline = (history: GameEvent[]) => turnClock(deriveBoard(history))?.deadline.toISOString();

describe("engine: the working-day deadline", () => {
  it("rolls a Friday-afternoon turn over the weekend", () => {
    const clock = turnClock(deriveBoard(game()));
    expect(clock?.reminderAt.toISOString()).toBe(MONDAY_8AM);
    expect(clock?.deadline.toISOString()).toBe(MONDAY_4PM);
  });

  it.each([
    ["after Friday's work day", "2026-12-04T18:00:00Z", "2026-12-08T09:00:00.000Z"],
    ["at the end of the work day", "2026-12-04T17:00:00Z", "2026-12-08T09:00:00.000Z"],
    ["on a Saturday", "2026-12-05T12:00:00Z", "2026-12-08T09:00:00.000Z"],
    ["before a work day begins", "2026-12-07T06:00:00Z", "2026-12-08T09:00:00.000Z"],
  ])("starts counting at the next working time for a turn begun %s", (_, started, expected) => {
    expect(deadline(game(["a", "b"], started))).toBe(expected);
  });

  it("reads days and hours in the game's timezone, across a daylight-saving change", () => {
    // Friday 6 March 2026, 15:00 in Vancouver (UTC-8). Clocks go forward that weekend.
    const history = game(["a", "b"], "2026-03-06T23:00:00Z", { timezone: "America/Vancouver" });
    expect(deadline(history)).toBe("2026-03-09T22:00:00.000Z");
  });

  it("counts the configured number of working days", () => {
    expect(deadline(game(["a"], FRIDAY_4PM, { deadlineWorkingDays: 2 }))).toBe(TUESDAY_4PM);
  });

  it("keeps the rules the turn started under", () => {
    const history = run(game(), { type: "UpdateRules", changes: { deadlineWorkingDays: 3 } });
    expect(deadline(history)).toBe(MONDAY_4PM);
  });
});

describe("engine: reminders and pushes", () => {
  it("does nothing before the reminder is due", () => {
    expect(clockEvents(game(), new Date("2026-12-07T07:59:59Z"))).toEqual([]);
  });

  it("records the reminder once", () => {
    const reminded = tick(game(), MONDAY_8AM);
    expect(reminded.at(-1)).toEqual({ type: "ReminderDue", memberId: "a", at: MONDAY_8AM });
    expect(clockEvents(reminded, new Date(MONDAY_8AM))).toEqual([]);
  });

  it("pushes the player to the end of the order at the deadline, once, keeping draw positions", () => {
    const pushed = tick(game(), MONDAY_4PM);
    expect(pushed.slice(game().length)).toEqual([
      { type: "TurnPushed", memberId: "a", at: MONDAY_4PM },
      { type: "TurnStarted", memberId: "b", at: MONDAY_4PM },
    ]);
    expect(deriveBoard(pushed)).toMatchObject({ turnHolder: "b", waiting: ["c", "a"], draw: { order: ["a", "b", "c"] } });
    expect(clockEvents(pushed, new Date(MONDAY_4PM))).toEqual([]);
  });

  it("gives the pushed player their turn after everyone else", () => {
    let history = tick(game(["a", "b"]), MONDAY_4PM);
    history = run(history, { type: "PickGift", giftNumber: 1 }, { memberId: "b", role: "player" });
    history = run(history, { type: "ConfirmPick", photoKey: null });
    expect(history.at(-1)).toMatchObject({ type: "LastRegularTurnStarted", memberId: "a" });
  });

  it("pauses while a pick is pending", () => {
    const picked = run(game(), { type: "PickGift", giftNumber: 1 }, { memberId: "a", role: "player" });
    expect(turnClock(deriveBoard(picked))).toBeNull();
    expect(clockEvents(picked, new Date(THURSDAY_4PM))).toEqual([]);
  });

  it("pushes a player who was stolen from and does not act", () => {
    let history = run(game(), { type: "PickGift", giftNumber: 1 }, { memberId: "a", role: "player" });
    history = run(history, { type: "ConfirmPick", photoKey: null });
    history = run(history, { type: "StealGift", giftNumber: 1 }, { memberId: "b", role: "player" });
    history = tick(history, MONDAY_4PM);
    expect(deriveBoard(history)).toMatchObject({ turnHolder: "c", waiting: ["a"] });
  });
});

describe("engine: the second miss", () => {
  const missedTwice = () => tick(tick(game(["a"]), MONDAY_4PM), TUESDAY_4PM);

  it("flags the turn for the host instead of pushing again, once", () => {
    const history = missedTwice();
    expect(history.at(-1)).toEqual({ type: "TurnDoubleMissed", memberId: "a", at: TUESDAY_4PM });
    expect(deriveBoard(history)).toMatchObject({ turnHolder: "a", doubleMissed: true });
    expect(clockEvents(history, new Date(WEDNESDAY_4PM))).toEqual([]);
  });

  it("starts afresh once the player has acted", () => {
    const history = run(tick(game(["a", "b"]), MONDAY_4PM), { type: "PickGift", giftNumber: 1 }, { memberId: "b", role: "player" });
    expect(deriveBoard(history).misses).toEqual({ a: 1 });
    expect(deriveBoard(run(missedTwice(), { type: "PickGift", giftNumber: 1 }, { memberId: "a", role: "player" }))).toMatchObject({
      misses: {},
      doubleMissed: false,
    });
  });

  it("lets the host choose the gift", () => {
    const history = run(missedTwice(), { type: "PickForPlayer", choice: { giftNumber: 2 } });
    expect(deriveBoard(history).pendingPick).toEqual({ memberId: "a", giftNumber: 2 });
  });

  it("lets the host pick at random, reproducibly from the recorded seed", () => {
    const first = run(missedTwice(), { type: "PickForPlayer", choice: { seed: "x" } });
    expect(first).toEqual(run(missedTwice(), { type: "PickForPlayer", choice: { seed: "x" } }));
    expect(first.at(-1)).toMatchObject({ type: "GiftPicked", memberId: "a", byHost: { seed: "x" } });
  });

  it("refuses to pick for a player who has not missed twice, or an opened or unknown gift", () => {
    expect(refusal(game(), { type: "PickForPlayer", choice: { giftNumber: 1 } })).toBe("not-double-missed");
    expect(refusal(missedTwice(), { type: "PickForPlayer", choice: { giftNumber: 9 } })).toBe("unknown-gift");
  });
});

describe("engine: the host moves a turn", () => {
  it("reorders players who are waiting without restarting the clock", () => {
    const history = run(game(), { type: "MoveTurn", memberId: "c", position: 1 });
    expect(deriveBoard(history)).toMatchObject({ turnHolder: "a", waiting: ["c", "b"], turnStartedAt: FRIDAY_4PM });
  });

  it("moves the current player later and starts the next turn", () => {
    const history = run(game(), { type: "MoveTurn", memberId: "a", position: 2 });
    expect(deriveBoard(history)).toMatchObject({ turnHolder: "b", waiting: ["c", "a"] });
  });

  it("brings a waiting player up now", () => {
    const history = run(game(), { type: "MoveTurn", memberId: "c", position: 0 });
    expect(deriveBoard(history)).toMatchObject({ turnHolder: "c", waiting: ["a", "b"] });
  });

  it("refuses moves that make no sense", () => {
    expect(refusal(game(), { type: "MoveTurn", memberId: "z", position: 1 })).toBe("not-in-turn-order");
    expect(refusal(game(), { type: "MoveTurn", memberId: "b", position: 3 })).toBe("invalid-position");
    expect(refusal(game(), { type: "MoveTurn", memberId: "b", position: 1 })).toBe("no-changes");
  });

  it("never disturbs a pending pick", () => {
    const picked = run(game(), { type: "PickGift", giftNumber: 1 }, { memberId: "a", role: "player" });
    expect(refusal(picked, { type: "MoveTurn", memberId: "c", position: 0 })).toBe("pick-already-pending");
    expect(refusal(picked, { type: "MoveTurn", memberId: "a", position: 1 })).toBe("pick-already-pending");
    expect(refusal(picked, { type: "MoveTurn", memberId: "c", position: 1 })).toBeNull();
  });
});
