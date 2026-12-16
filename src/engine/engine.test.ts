import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  decide,
  deriveBoard,
  DEFAULT_RULES,
  ROLES,
  openedGiftPhotos,
  registeredGifts,
  rulesInForce,
  type Actor,
  type Command,
  type CommandType,
  type GameEvent,
  type Role,
  type Rules,
} from "./index";

const now = new Date("2026-12-08T09:00:00Z");
const at = now.toISOString();

const host: Actor = { memberId: "host-1", role: "host" };
const helper: Actor = { memberId: "helper-1", role: "helper" };
const player: Actor = { memberId: "player-1", role: "player" };

const created: GameEvent = { type: "GameCreated", name: "Office exchange", at, rules: DEFAULT_RULES };

/** A game that exists and whose turn belongs to someone who is not the actor under test. */
const inProgress: GameEvent[] = [
  created,
  { type: "HelperAppointed", memberId: "helper-1", at },
  { type: "TurnStarted", memberId: "player-2", at },
];

const appointHelper2: Command = { type: "AppointHelper", memberId: "helper-2" };

/** The in-progress game with the turn handed to someone else. */
function withTurn(memberId: string): GameEvent[] {
  return [...inProgress, { type: "TurnStarted", memberId, at }];
}

function run(command: Command, actor: Actor, history: readonly GameEvent[] = [], version = history.length) {
  return decide({ history, command, version, actor, now });
}

describe("engine: creating a game", () => {
  it("emits a GameCreated event for a named game", () => {
    expect(run({ type: "CreateGame", name: "Office exchange" }, host)).toEqual({ ok: true, events: [created] });
  });

  it("trims the name", () => {
    expect(run({ type: "CreateGame", name: "  Office exchange  " }, host)).toEqual({ ok: true, events: [created] });
  });

  it("rejects a blank name", () => {
    expect(run({ type: "CreateGame", name: "   " }, host)).toEqual({ ok: false, reason: "name-required" });
  });

  it("rejects creating a game that already exists", () => {
    expect(run({ type: "CreateGame", name: "B" }, host, [created])).toEqual({ ok: false, reason: "already-created" });
  });

  it("starts with the default rules, whose deadline is one working day", () => {
    const result = run({ type: "CreateGame", name: "Office exchange" }, host);
    expect(result).toMatchObject({ ok: true, events: [{ rules: DEFAULT_RULES }] });
    expect(DEFAULT_RULES.deadlineWorkingDays).toBe(1);
  });

  it("applies the rules the host sets on top of the defaults", () => {
    const rules: Partial<Rules> = {
      stealLimit: 2,
      immediateStealBack: true,
      repeatStealFromSamePerson: true,
      maxStealsPerChain: 5,
      finalSwapPercent: 25,
      timezone: "America/Vancouver",
      workingDays: [4, 1, 2, 3],
      workingHours: { start: "08:30", end: "16:30" },
      reminderTime: "08:00",
      deadlineWorkingDays: 2,
    };
    expect(run({ type: "CreateGame", name: "Office exchange", rules }, host)).toEqual({
      ok: true,
      events: [
        {
          type: "GameCreated",
          name: "Office exchange",
          at,
          rules: { ...DEFAULT_RULES, ...rules, workingDays: [1, 2, 3, 4] },
        },
      ],
    });
  });

  it("keeps the defaults for rules the host leaves out", () => {
    const result = run({ type: "CreateGame", name: "G", rules: { stealLimit: 2 } }, host);
    expect(result).toMatchObject({ ok: true, events: [{ rules: { ...DEFAULT_RULES, stealLimit: 2 } }] });
  });

  it("rejects each invalid rule with a reason naming it, and stores nothing", () => {
    const bad: [Partial<Rules>, string][] = [
      [{ stealLimit: 0 }, "invalid-steal-limit"],
      [{ stealLimit: 2.5 }, "invalid-steal-limit"],
      [{ stealLimit: 11 }, "invalid-steal-limit"],
      [{ maxStealsPerChain: 0 }, "invalid-max-steals-per-chain"],
      [{ maxStealsPerChain: 1.5 }, "invalid-max-steals-per-chain"],
      [{ finalSwapPercent: -1 }, "invalid-final-swap-percent"],
      [{ finalSwapPercent: 101 }, "invalid-final-swap-percent"],
      [{ finalSwapPercent: 12.5 }, "invalid-final-swap-percent"],
      [{ timezone: "Mars/Olympus" }, "invalid-timezone"],
      [{ timezone: "" }, "invalid-timezone"],
      [{ timezone: "EST" }, "invalid-timezone"],
      [{ timezone: "+05:00" }, "invalid-timezone"],
      [{ workingDays: [] }, "invalid-working-days"],
      [{ workingDays: [1, 1] }, "invalid-working-days"],
      [{ workingDays: [7] as never }, "invalid-working-days"],
      [{ workingHours: { start: "17:00", end: "09:00" } }, "invalid-working-hours"],
      [{ workingHours: { start: "09:00", end: "09:00" } }, "invalid-working-hours"],
      [{ workingHours: { start: "9am", end: "17:00" } }, "invalid-working-hours"],
      [{ workingHours: { start: "09:00", end: "24:00" } }, "invalid-working-hours"],
      [{ reminderTime: "25:00" }, "invalid-reminder-time"],
      [{ reminderTime: "09:00" }, "invalid-reminder-time"],
      [{ reminderTime: "12:00" }, "invalid-reminder-time"],
      [{ deadlineWorkingDays: 0 }, "invalid-deadline-length"],
      [{ deadlineWorkingDays: 11 }, "invalid-deadline-length"],
      [{ deadlineWorkingDays: 1.5 }, "invalid-deadline-length"],
    ];
    for (const [rules, reason] of bad) {
      expect(run({ type: "CreateGame", name: "G", rules }, host), JSON.stringify(rules)).toEqual({ ok: false, reason });
    }
  });

  it("accepts real IANA timezones, including UTC", () => {
    for (const timezone of ["UTC", "America/Vancouver", "America/Argentina/Buenos_Aires", "Europe/London"]) {
      expect(run({ type: "CreateGame", name: "G", rules: { timezone } }, host), timezone).toMatchObject({ ok: true });
    }
  });

  it("rejects a rule it does not know instead of ignoring it, so a typo cannot pass silently", () => {
    const typo = { stealLimt: 2 } as unknown as Partial<Rules>;
    expect(run({ type: "CreateGame", name: "G", rules: typo }, host)).toEqual({ ok: false, reason: "unknown-rule" });
    expect(run({ type: "UpdateRules", changes: typo }, host, [created])).toEqual({ ok: false, reason: "unknown-rule" });
    // The removed earlyLocking rule is unknown now, not silently ignored.
    const removed = { earlyLocking: true } as unknown as Partial<Rules>;
    expect(run({ type: "UpdateRules", changes: removed }, host, [created])).toEqual({ ok: false, reason: "unknown-rule" });
  });

  it("rejects a name longer than 100 characters, and accepts exactly 100", () => {
    expect(run({ type: "CreateGame", name: "x".repeat(101) }, host)).toEqual({ ok: false, reason: "name-too-long" });
    expect(run({ type: "CreateGame", name: "x".repeat(100) }, host).ok).toBe(true);
  });

  it("accepts no cap on steals per chain", () => {
    const result = run({ type: "CreateGame", name: "G", rules: { maxStealsPerChain: null } }, host);
    expect(result).toMatchObject({ ok: true, events: [{ rules: { maxStealsPerChain: null } }] });
  });
});

describe("engine: appointing helpers", () => {
  it("emits a HelperAppointed event", () => {
    expect(run(appointHelper2, host, [created])).toEqual({
      ok: true,
      events: [{ type: "HelperAppointed", memberId: "helper-2", at }],
    });
  });

  it("rejects appointing before the game exists", () => {
    expect(run(appointHelper2, host)).toEqual({
      ok: false,
      reason: "game-not-created",
    });
  });

  it("rejects a blank member", () => {
    expect(run({ type: "AppointHelper", memberId: " " }, host, [created])).toEqual({
      ok: false,
      reason: "member-required",
    });
  });

  it("rejects appointing the host member seat as a helper", () => {
    const hostActor: Actor = { memberId: "host-account", role: "host", hostMemberId: "host-seat" };
    expect(run({ type: "AppointHelper", memberId: "host-seat" }, hostActor, [created])).toEqual({
      ok: false, reason: "host-cannot-be-helper",
    });
  });

  it("rejects appointing the same helper twice", () => {
    const history: GameEvent[] = [created, { type: "HelperAppointed", memberId: "helper-2", at }];
    expect(run(appointHelper2, host, history)).toEqual({
      ok: false,
      reason: "already-helper",
    });
  });
});

describe("engine: host member-seat actions", () => {
  it("uses the host member seat for turn ownership while preserving the host account identity", () => {
    const history: GameEvent[] = [
      created,
      { type: "GiftRegistered", number: 1, label: "Gift 1", broughtBy: "host-seat", photoKey: "host-photo", altText: "", at },
      { type: "GiftRegistered", number: 2, label: "Gift 2", broughtBy: "player-2", photoKey: "player-photo", altText: "", at },
      { type: "DrawRun", seed: "seed", order: ["host-seat", "player-2"], overridden: false, at },
      { type: "TurnStarted", memberId: "host-seat", at },
    ];
    const hostActor: Actor = { memberId: "host-account", role: "host", hostMemberId: "host-seat" };

    expect(run({ type: "PickGift", giftNumber: 1 }, hostActor, history)).toEqual({
      ok: true,
      events: [{ type: "GiftPicked", memberId: "host-seat", giftNumber: 1, at }],
    });
  });
});

describe("engine: board derived from the event log", () => {
  it("is empty before anything has happened", () => {
    expect(deriveBoard([])).toEqual({
      created: false,
      name: null,
      version: 0,
      helpers: [],
      gifts: [],
      draw: null,
      turnHolder: null,
      waiting: [],
      turnRules: null,
      reminded: false,
      doubleMissed: false,
      misses: {},
      pendingPick: null,
      chain: null,
      lastStolenFrom: {},
      turnStartedAt: null,
      turnVersion: null,
      turnClockRunning: false,
      rules: DEFAULT_RULES,
      ruleVersion: 0,
      ruleVersions: [],
      finalSwapFrozen: false,
      removedPlayers: [],
      withdrawnGifts: [],
      withdrawing: [],
      extraTurns: [],
      departed: [],
      withdrawnForGood: [],
      lastStep: null,
      regularTurnsOver: false,
      finalSwapDone: [],
      openedUnclaimed: [],
      ended: false,
    });
  });

  it("reflects the game name and counts events as the version", () => {
    expect(deriveBoard([created])).toEqual({
      created: true,
      name: "Office exchange",
      version: 1,
      helpers: [],
      gifts: [],
      draw: null,
      turnHolder: null,
      waiting: [],
      turnRules: null,
      reminded: false,
      doubleMissed: false,
      misses: {},
      pendingPick: null,
      chain: null,
      lastStolenFrom: {},
      turnStartedAt: null,
      turnVersion: null,
      turnClockRunning: false,
      rules: DEFAULT_RULES,
      ruleVersion: 1,
      ruleVersions: [{ version: 1, rules: DEFAULT_RULES, effectiveFromVersion: 1 }],
      finalSwapFrozen: false,
      removedPlayers: [],
      withdrawnGifts: [],
      withdrawing: [],
      extraTurns: [],
      departed: [],
      withdrawnForGood: [],
      lastStep: null,
      regularTurnsOver: false,
      finalSwapDone: [],
      openedUnclaimed: [],
      ended: false,
    });
  });

  it("is derived by replaying every event in order", () => {
    expect(deriveBoard(inProgress)).toEqual({
      created: true,
      name: "Office exchange",
      version: 3,
      helpers: ["helper-1"],
      gifts: [],
      draw: null,
      turnHolder: "player-2",
      waiting: [],
      turnRules: DEFAULT_RULES,
      reminded: false,
      doubleMissed: false,
      misses: {},
      pendingPick: null,
      chain: { startedBy: "player-2", steals: [] },
      lastStolenFrom: {},
      turnStartedAt: at,
      turnVersion: 3,
      turnClockRunning: true,
      rules: DEFAULT_RULES,
      ruleVersion: 1,
      ruleVersions: [{ version: 1, rules: DEFAULT_RULES, effectiveFromVersion: 1 }],
      finalSwapFrozen: false,
      removedPlayers: [],
      withdrawnGifts: [],
      withdrawing: [],
      extraTurns: [],
      departed: [],
      withdrawnForGood: [],
      lastStep: null,
      regularTurnsOver: false,
      finalSwapDone: [],
      openedUnclaimed: [],
      ended: false,
    });
  });

  it("follows the turn as it moves between members", () => {
    const history: GameEvent[] = [
      ...inProgress,
      { type: "TurnStarted", memberId: "player-3", at },
    ];
    expect(deriveBoard(history).turnHolder).toBe("player-3");
    expect(deriveBoard(history).version).toBe(4);
  });
});

describe("engine: rules are visible from the start", () => {
  it("shows every rule, including the final-swap percentage, on the board of a new game", () => {
    const result = run({ type: "CreateGame", name: "G", rules: { finalSwapPercent: 30 } }, host);
    if (!result.ok) throw new Error("expected the game to be created");
    const board = deriveBoard(result.events);
    expect(board.rules).toEqual({ ...DEFAULT_RULES, finalSwapPercent: 30 });
    expect(board.ruleVersion).toBe(1);
  });
});

describe("engine: versioned rule edits", () => {
  const changed: Rules = { ...DEFAULT_RULES, stealLimit: 2 };
  const changedEvent: GameEvent = { type: "RulesChanged", ruleVersion: 2, rules: changed, at };

  it("saves a change as the next numbered rule version", () => {
    expect(run({ type: "UpdateRules", changes: { stealLimit: 2 } }, host, [created])).toEqual({
      ok: true,
      events: [changedEvent],
    });
  });

  it("keeps every rule the change leaves out", () => {
    const result = run({ type: "UpdateRules", changes: { immediateStealBack: true } }, host, [created]);
    expect(result).toMatchObject({ ok: true, events: [{ rules: { ...DEFAULT_RULES, immediateStealBack: true } }] });
  });

  it("drops the removed earlyLocking rule from a legacy rule version when rules change again", () => {
    const legacy: GameEvent = {
      ...created,
      rules: { ...DEFAULT_RULES, earlyLocking: true } as unknown as Rules,
    };
    const result = run({ type: "UpdateRules", changes: { stealLimit: 2 } }, host, [legacy]);
    expect(result.ok && result.events[0]).toMatchObject({ type: "RulesChanged", rules: { stealLimit: 2 } });
    if (result.ok) expect(result.events[0]).not.toHaveProperty(["rules", "earlyLocking"]);
  });

  it("numbers each further change in turn", () => {
    const history: GameEvent[] = [created, changedEvent];
    expect(run({ type: "UpdateRules", changes: { stealLimit: 4 } }, host, history)).toMatchObject({
      ok: true,
      events: [{ type: "RulesChanged", ruleVersion: 3, rules: { ...DEFAULT_RULES, stealLimit: 4 } }],
    });
  });

  it("makes the new rules current on the board and keeps the old version in the list", () => {
    const board = deriveBoard([created, changedEvent]);
    expect(board.rules).toEqual(changed);
    expect(board.ruleVersion).toBe(2);
    expect(board.ruleVersions).toEqual([
      { version: 1, rules: DEFAULT_RULES, effectiveFromVersion: 1 },
      { version: 2, rules: changed, effectiveFromVersion: 2 },
    ]);
  });

  it("applies going forward only: earlier events are still read under the rules in force then", () => {
    const history: GameEvent[] = [
      created,
      { type: "HelperAppointed", memberId: "helper-1", at },
      changedEvent,
      { type: "TurnStarted", memberId: "player-2", at },
    ];
    const board = deriveBoard(history);
    // Board versions: 1 created, 2 helper appointed, 3 rules changed, 4 turn started.
    expect(rulesInForce(board, 1)).toEqual(DEFAULT_RULES);
    expect(rulesInForce(board, 2)).toEqual(DEFAULT_RULES);
    expect(rulesInForce(board, 3)).toEqual(changed);
    expect(rulesInForce(board, 4)).toEqual(changed);
  });

  it("rejects a change that changes nothing, so no empty version is saved", () => {
    expect(run({ type: "UpdateRules", changes: {} }, host, [created])).toEqual({ ok: false, reason: "no-changes" });
    expect(run({ type: "UpdateRules", changes: { stealLimit: DEFAULT_RULES.stealLimit } }, host, [created])).toEqual({
      ok: false,
      reason: "no-changes",
    });
    expect(
      run({ type: "UpdateRules", changes: { workingDays: [...DEFAULT_RULES.workingDays].reverse() } }, host, [created]),
    ).toEqual({ ok: false, reason: "no-changes" });
  });

  it("rejects an invalid change with the reason naming the rule", () => {
    expect(run({ type: "UpdateRules", changes: { stealLimit: 0 } }, host, [created])).toEqual({
      ok: false,
      reason: "invalid-steal-limit",
    });
    expect(run({ type: "UpdateRules", changes: { timezone: "Nowhere/Land" } }, host, [created])).toEqual({
      ok: false,
      reason: "invalid-timezone",
    });
  });

  it("checks the rules as a whole: moving the work day cannot strand the reminder after it starts", () => {
    expect(
      run({ type: "UpdateRules", changes: { workingHours: { start: "07:00", end: "15:00" } } }, host, [created]),
    ).toEqual({ ok: false, reason: "invalid-reminder-time" });
  });

  it("rejects changing rules before the game exists", () => {
    expect(run({ type: "UpdateRules", changes: { stealLimit: 2 } }, host)).toEqual({
      ok: false,
      reason: "game-not-created",
    });
  });

  it("rejects a change based on a stale version, returning the latest board", () => {
    expect(run({ type: "UpdateRules", changes: { stealLimit: 2 } }, host, [created, changedEvent], 1)).toEqual({
      ok: false,
      reason: "stale-version",
      board: deriveBoard([created, changedEvent]),
    });
  });

  it("is host-only: helpers and players are refused", () => {
    expect(run({ type: "UpdateRules", changes: { stealLimit: 2 } }, helper, [created])).toEqual({
      ok: false,
      reason: "not-permitted",
    });
    expect(run({ type: "UpdateRules", changes: { stealLimit: 2 } }, player, [created])).toEqual({
      ok: false,
      reason: "not-permitted",
    });
  });

  it("is not oversight: a playing host may change rules during their own turn", () => {
    expect(run({ type: "UpdateRules", changes: { stealLimit: 2 } }, host, withTurn("host-1")).ok).toBe(true);
  });
});

describe("engine: the final-swap percentage freezes when the last regular turn begins", () => {
  const lastTurn: GameEvent = { type: "LastRegularTurnStarted", memberId: "player-9", at };
  const early: GameEvent[] = [created, { type: "TurnStarted", memberId: "player-8", at }];
  const frozen: GameEvent[] = [...early, lastTurn];

  it("can still be changed at any time before the last regular turn", () => {
    expect(run({ type: "UpdateRules", changes: { finalSwapPercent: 40 } }, host, early)).toMatchObject({
      ok: true,
      events: [{ type: "RulesChanged", rules: { finalSwapPercent: 40 } }],
    });
  });

  it("is frozen once the last regular turn begins", () => {
    expect(deriveBoard(early).finalSwapFrozen).toBe(false);
    expect(deriveBoard(frozen).finalSwapFrozen).toBe(true);
    expect(run({ type: "UpdateRules", changes: { finalSwapPercent: 40 } }, host, frozen)).toEqual({
      ok: false,
      reason: "final-swap-frozen",
    });
  });

  it("gives the last regular turn to its member", () => {
    expect(deriveBoard(frozen).turnHolder).toBe("player-9");
  });

  it("still lets the host change every other rule", () => {
    expect(run({ type: "UpdateRules", changes: { stealLimit: 2, deadlineWorkingDays: 2 } }, host, frozen)).toMatchObject({
      ok: true,
      events: [{ type: "RulesChanged", rules: { stealLimit: 2, deadlineWorkingDays: 2 } }],
    });
  });

  it("does not object when a change repeats the frozen value", () => {
    const result = run({ type: "UpdateRules", changes: { finalSwapPercent: 0, stealLimit: 2 } }, host, frozen);
    expect(result.ok).toBe(true);
  });

  it("stays frozen through later turns and rule changes", () => {
    const later: GameEvent[] = [
      ...frozen,
      { type: "RulesChanged", ruleVersion: 2, rules: { ...DEFAULT_RULES, stealLimit: 2 }, at },
      { type: "TurnStarted", memberId: "player-1", at },
    ];
    expect(deriveBoard(later).finalSwapFrozen).toBe(true);
    expect(run({ type: "UpdateRules", changes: { finalSwapPercent: 10 } }, host, later)).toEqual({
      ok: false,
      reason: "final-swap-frozen",
    });
  });
});

describe("engine: stale versions", () => {
  it("accepts a command based on the current version", () => {
    expect(run(appointHelper2, host, inProgress, 3).ok).toBe(true);
  });

  it("rejects a command based on an older version, returning the latest board", () => {
    expect(run(appointHelper2, host, inProgress, 1)).toEqual({
      ok: false,
      reason: "stale-version",
      board: deriveBoard(inProgress),
    });
  });

  it("rejects a command claiming a version from the future", () => {
    expect(run(appointHelper2, host, inProgress, 99)).toMatchObject({
      ok: false,
      reason: "stale-version",
    });
  });

  it("rejects a stale create when the game already exists", () => {
    expect(run({ type: "CreateGame", name: "B" }, host, [created], 0)).toMatchObject({
      ok: false,
      reason: "stale-version",
    });
  });

  it("checks permission before version, so a stale command from someone not permitted learns nothing", () => {
    expect(run({ type: "AppointHelper", memberId: "x" }, player, inProgress, 0)).toEqual({
      ok: false,
      reason: "not-permitted",
    });
  });

  it("checks version before the command's own rules", () => {
    expect(run({ type: "CreateGame", name: "" }, host, [created], 0)).toMatchObject({
      ok: false,
      reason: "stale-version",
    });
  });
});

describe("engine: permission table", () => {
  /** One valid command per type, for a game in progress. */
  const commands: Record<CommandType, Command> = {
    CreateGame: { type: "CreateGame", name: "New game" },
    AppointHelper: appointHelper2,
    ConfirmPick: { type: "ConfirmPick", photoKey: null },
    PickGift: { type: "PickGift", giftNumber: 1 },
    StealGift: { type: "StealGift", giftNumber: 1 },
    UpdateRules: { type: "UpdateRules", changes: { stealLimit: 2 } },
    RegisterGift: { type: "RegisterGift", broughtBy: "player-2", photoKey: "photo-1" },
    SetGiftAltText: { type: "SetGiftAltText", giftNumber: 1, altText: "A tall red box" },
    RunDraw: { type: "RunDraw", seed: "any-seed", players: ["player-2"] },
    PickForPlayer: { type: "PickForPlayer", choice: { giftNumber: 1 } },
    MoveTurn: { type: "MoveTurn", memberId: "player-2", position: 0 },
    Undo: { type: "Undo" },
    TakeFreeGift: { type: "TakeFreeGift", giftNumber: 1 },
    SetGiftHolder: { type: "SetGiftHolder", giftNumber: 1, memberId: null },
    SetGiftLock: { type: "SetGiftLock", giftNumber: 1, locked: true },
    SetTurn: { type: "SetTurn", memberId: "player-2" },
    AddPlayer: { type: "AddPlayer", memberId: "player-9" },
    RemovePlayer: { type: "RemovePlayer", memberId: "player-2" },
    LeaveGame: { type: "LeaveGame", gift: "keep" },
    FinalSwap: { type: "FinalSwap", giftNumber: 1 },
    PassFinalSwap: { type: "PassFinalSwap" },
    OpenUnclaimedGift: { type: "OpenUnclaimedGift", giftNumber: 1, photoKey: "photo-2" },
    EndGame: { type: "EndGame" },
  };

  /** Written out by hand, not read from the engine, so the test can fail when the table is wrong. */
  const allowed: Record<CommandType, Record<Role, boolean>> = {
    CreateGame: { host: true, helper: false, player: false },
    AppointHelper: { host: true, helper: false, player: false },
    ConfirmPick: { host: true, helper: true, player: false },
    PickGift: { host: true, helper: true, player: true },
    StealGift: { host: true, helper: true, player: true },
    UpdateRules: { host: true, helper: false, player: false },
    RegisterGift: { host: true, helper: true, player: false },
    SetGiftAltText: { host: true, helper: true, player: false },
    RunDraw: { host: true, helper: false, player: false },
    PickForPlayer: { host: true, helper: false, player: false },
    MoveTurn: { host: true, helper: false, player: false },
    Undo: { host: true, helper: true, player: false },
    TakeFreeGift: { host: true, helper: true, player: true },
    SetGiftHolder: { host: true, helper: false, player: false },
    SetGiftLock: { host: true, helper: false, player: false },
    SetTurn: { host: true, helper: false, player: false },
    AddPlayer: { host: true, helper: false, player: false },
    RemovePlayer: { host: true, helper: false, player: false },
    LeaveGame: { host: true, helper: true, player: true },
    FinalSwap: { host: true, helper: true, player: true },
    PassFinalSwap: { host: true, helper: true, player: true },
    OpenUnclaimedGift: { host: true, helper: true, player: false },
    EndGame: { host: true, helper: false, player: false },
  };

  const actors: Record<Role, Actor> = { host, helper, player };

  it("covers every command type", () => {
    expect(Object.keys(allowed).sort()).toEqual(Object.keys(commands).sort());
  });

  for (const type of Object.keys(commands) as CommandType[]) {
    for (const role of ROLES) {
      const expected = allowed[type][role];
      it(`${expected ? "lets" : "stops"} a ${role} ${expected ? "issue" : "issuing"} ${type}`, () => {
        const result = run(commands[type], actors[role], inProgress);
        if (expected) {
          expect(result).not.toEqual({ ok: false, reason: "not-permitted" });
          expect(result).not.toEqual({ ok: false, reason: "self-oversight" });
        } else {
          expect(result).toEqual({ ok: false, reason: "not-permitted" });
        }
      });
    }
  }
});

describe("engine: nobody oversees their own turn", () => {
  it("stops a helper confirming their own turn", () => {
    const history: GameEvent[] = withTurn("helper-1");
    expect(run({ type: "ConfirmPick", photoKey: null }, helper, history)).toEqual({ ok: false, reason: "self-oversight" });
  });

  it("stops a playing host confirming their own turn", () => {
    const history: GameEvent[] = withTurn("host-1");
    expect(run({ type: "ConfirmPick", photoKey: null }, host, history)).toEqual({ ok: false, reason: "self-oversight" });
  });

  it("lets the host confirm while a helper has the turn, and the reverse", () => {
    const helperTurn: GameEvent[] = withTurn("helper-1");
    const hostTurn: GameEvent[] = withTurn("host-1");
    expect(run({ type: "ConfirmPick", photoKey: null }, host, helperTurn)).toEqual({ ok: false, reason: "no-pending-pick" });
    expect(run({ type: "ConfirmPick", photoKey: null }, helper, hostTurn)).toEqual({ ok: false, reason: "no-pending-pick" });
  });

  it("applies once the turn moves on: the former turn holder may oversee the next turn", () => {
    const history: GameEvent[] = [
      ...inProgress,
      { type: "TurnStarted", memberId: "helper-1", at },
      { type: "TurnStarted", memberId: "player-2", at },
    ];
    expect(run({ type: "ConfirmPick", photoKey: null }, helper, history)).toEqual({ ok: false, reason: "no-pending-pick" });
  });

  it("does not turn a non-oversight command into a self-oversight rejection", () => {
    const history: GameEvent[] = withTurn("host-1");
    expect(run(appointHelper2, host, history).ok).toBe(true);
  });

  it("reports not-permitted rather than self-oversight to a role that may never oversee", () => {
    const history: GameEvent[] = withTurn("player-1");
    expect(run({ type: "ConfirmPick", photoKey: null }, player, history)).toEqual({ ok: false, reason: "not-permitted" });
  });
});

describe("engine: registering gifts", () => {
  const register = (photoKey: string, extra: Partial<Extract<Command, { type: "RegisterGift" }>> = {}): Command => ({
    type: "RegisterGift",
    broughtBy: "player-2",
    photoKey,
    ...extra,
  });

  /** Plays a command and appends its events, as the server does. */
  function play(history: GameEvent[], command: Command, actor: Actor = helper): GameEvent[] {
    const result = run(command, actor, history);
    if (!result.ok) throw new Error(`unexpected rejection: ${result.reason}`);
    return [...history, ...result.events];
  }

  it("labels gifts automatically, in the order they are registered", () => {
    let history: GameEvent[] = [created];
    history = play(history, register("photo-a"));
    history = play(history, register("photo-b", { broughtBy: "player-3" }), host);
    history = play(history, register("photo-c"));

    expect(deriveBoard(history).gifts.map((g) => g.label)).toEqual(["Gift 1", "Gift 2", "Gift 3"]);
    expect(deriveBoard(history).gifts.map((g) => g.number)).toEqual([1, 2, 3]);
  });

  it("emits a GiftRegistered event that records who brought it and where the photo is", () => {
    expect(run(register("photo-a", { altText: "  Blue box with a gold bow  " }), helper, [created])).toEqual({
      ok: true,
      events: [
        {
          type: "GiftRegistered",
          number: 1,
          label: "Gift 1",
          broughtBy: "player-2",
          photoKey: "photo-a",
          altText: "Blue box with a gold bow",
          at,
        },
      ],
    });
  });

  it("starts with no alt text when none is given", () => {
    const board = deriveBoard(play([created], register("photo-a")));
    expect(board.gifts).toEqual([{ number: 1, label: "Gift 1", altText: "", opened: false, holder: null, stealCount: 0, locked: false, photoToFollow: false }]);
  });

  it("keeps brought-by and the photo's storage key out of the board that players see", () => {
    const board = deriveBoard(play([created], register("secret-photo-key", { broughtBy: "player-2" })));
    const text = JSON.stringify(board);
    expect(text).not.toContain("player-2");
    expect(text).not.toContain("secret-photo-key");
    expect(text).not.toMatch(/broughtBy/i);
  });

  it("lets server code read brought-by and the photo key from the log", () => {
    const history = play(play([created], register("photo-a")), register("photo-b", { broughtBy: "player-3" }));
    expect(registeredGifts(history)).toEqual([
      { number: 1, label: "Gift 1", altText: "", broughtBy: "player-2", photoKey: "photo-a" },
      { number: 2, label: "Gift 2", altText: "", broughtBy: "player-3", photoKey: "photo-b" },
    ]);
  });

  it("rejects a gift before the game exists", () => {
    expect(run(register("photo-a"), helper, [])).toEqual({ ok: false, reason: "game-not-created" });
  });

  it("requires someone who brought it and a photo", () => {
    expect(run(register("photo-a", { broughtBy: "  " }), helper, [created])).toEqual({ ok: false, reason: "member-required" });
    expect(run(register(""), helper, [created])).toEqual({ ok: false, reason: "photo-required" });
  });

  it("rejects alt text that is too long", () => {
    expect(run(register("photo-a", { altText: "x".repeat(501) }), helper, [created])).toEqual({
      ok: false,
      reason: "alt-text-too-long",
    });
    expect(run(register("photo-a", { altText: "x".repeat(500) }), helper, [created]).ok).toBe(true);
  });

  it("never numbers two gifts the same, however the history grows", () => {
    let history: GameEvent[] = [created, { type: "HelperAppointed", memberId: "helper-1", at }];
    for (let i = 0; i < 12; i++) history = play(history, register(`photo-${i}`));
    const numbers = deriveBoard(history).gifts.map((g) => g.number);
    expect(new Set(numbers).size).toBe(12);
    expect(deriveBoard(history).gifts.at(-1)?.label).toBe("Gift 12");
  });
});

describe("engine: gift alt text", () => {
  const registered: GameEvent[] = [
    created,
    { type: "GiftRegistered", number: 1, label: "Gift 1", broughtBy: "player-2", photoKey: "photo-a", altText: "", at },
  ];
  const setAlt = (altText: string, giftNumber = 1): Command => ({ type: "SetGiftAltText", giftNumber, altText });

  it("lets a helper or the host add alt text", () => {
    for (const actor of [helper, host]) {
      expect(run(setAlt("A tall red box"), actor, registered)).toEqual({
        ok: true,
        events: [{ type: "GiftAltTextChanged", number: 1, altText: "A tall red box", at }],
      });
    }
  });

  it("can be changed again at any time, including during a turn", () => {
    let history: GameEvent[] = [...registered, { type: "TurnStarted", memberId: "player-2", at }];
    for (const text of ["First", "Second", "Third"]) {
      const result = run(setAlt(text), helper, history);
      expect(result.ok).toBe(true);
      if (result.ok) history = [...history, ...result.events];
    }
    expect(deriveBoard(history).gifts[0]?.altText).toBe("Third");
  });

  it("is allowed even while the helper has the turn: editing text is not oversight of a turn", () => {
    const history: GameEvent[] = [...registered, { type: "TurnStarted", memberId: "helper-1", at }];
    expect(run(setAlt("Shiny"), helper, history).ok).toBe(true);
  });

  it("trims, and an empty text clears it", () => {
    const withText: GameEvent[] = [...registered, { type: "GiftAltTextChanged", number: 1, altText: "Old", at }];
    expect(run(setAlt("  New  "), helper, withText)).toMatchObject({ ok: true, events: [{ altText: "New" }] });
    expect(run(setAlt("   "), helper, withText)).toMatchObject({ ok: true, events: [{ altText: "" }] });
  });

  it("rejects an unknown gift, an unchanged text and text that is too long", () => {
    expect(run(setAlt("x", 2), helper, registered)).toEqual({ ok: false, reason: "unknown-gift" });
    expect(run(setAlt("x", 0), helper, registered)).toEqual({ ok: false, reason: "unknown-gift" });
    expect(run(setAlt(""), helper, registered)).toEqual({ ok: false, reason: "no-changes" });
    expect(run(setAlt("x".repeat(501)), helper, registered)).toEqual({ ok: false, reason: "alt-text-too-long" });
  });

  it("is refused to players", () => {
    expect(run(setAlt("x"), player, registered)).toEqual({ ok: false, reason: "not-permitted" });
  });
});

describe("engine: the draw", () => {
  const players = ["p-ann", "p-bo", "p-cy", "p-di", "p-ed", "p-flo"];

  /** A game with `n` gifts registered and nobody's turn under way. */
  function gameWithGifts(n: number): GameEvent[] {
    const gifts: GameEvent[] = Array.from({ length: n }, (_, i) => ({
      type: "GiftRegistered",
      number: i + 1,
      label: `Gift ${i + 1}`,
      broughtBy: players[i % players.length]!,
      photoKey: `photo-${i + 1}`,
      altText: "",
      at,
    }));
    return [created, ...gifts];
  }

  function draw(seed: string, who: readonly string[] = players, extra: { overrideShortGifts?: boolean } = {}, history = gameWithGifts(players.length)) {
    return run({ type: "RunDraw", seed, players: [...who], ...extra }, host, history);
  }

  it("shuffles the players into a turn order, records the seed, and starts the first player's turn", () => {
    const result = draw("sleigh-bells");

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const [drawn, first] = result.events;
    expect(drawn).toMatchObject({ type: "DrawRun", seed: "sleigh-bells", overridden: false, at });
    if (drawn?.type !== "DrawRun") throw new Error("expected DrawRun first");
    expect([...drawn.order].sort()).toEqual([...players].sort());
    expect(first).toEqual({ type: "TurnStarted", memberId: drawn.order[0], at });

    const board = deriveBoard([...gameWithGifts(players.length), ...result.events]);
    expect(board.draw).toEqual({ seed: "sleigh-bells", order: drawn.order, overridden: false });
    expect(board.turnHolder).toBe(drawn.order[0]);
  });

  function orderFor(seed: string, who: readonly string[] = players): string[] {
    const result = draw(seed, who);
    if (!result.ok || result.events[0]?.type !== "DrawRun") throw new Error("expected a draw");
    return result.events[0].order;
  }

  // These pass from the first cycle on, because the shuffle had to be deterministic to work at all.
  it("gives the same order for the same seed, however the players are listed", () => {
    expect(orderFor("sleigh-bells")).toEqual(orderFor("sleigh-bells"));
    expect(orderFor("sleigh-bells", [...players].reverse())).toEqual(orderFor("sleigh-bells"));
  });

  it("gives different orders for different seeds", () => {
    const orders = new Set(["a", "b", "c", "d", "e"].map((seed) => orderFor(seed).join(",")));
    expect(orders.size).toBeGreaterThan(1);
  });

  it("keeps one seed's order fixed over time, because the seed is shown to everyone and may be checked later", () => {
    // A pinned example: if the shuffle ever changes, every order people have already verified would change too.
    expect(orderFor("sleigh-bells")).toEqual(["p-bo", "p-cy", "p-ed", "p-di", "p-ann", "p-flo"]);
  });

  describe("gifts versus players", () => {
    it("is blocked when there are fewer gifts than players", () => {
      expect(draw("s", players, {}, gameWithGifts(players.length - 1))).toEqual({
        ok: false,
        reason: "fewer-gifts-than-players",
      });
      expect(draw("s", players, {}, gameWithGifts(0))).toEqual({ ok: false, reason: "fewer-gifts-than-players" });
    });

    it("goes ahead when the host knowingly overrides, and records that they did", () => {
      const result = draw("s", players, { overrideShortGifts: true }, gameWithGifts(players.length - 1));
      expect(result).toMatchObject({ ok: true, events: [{ type: "DrawRun", overridden: true }, { type: "TurnStarted" }] });
    });

    it("is fine with spare gifts, and does not call that an override even if the host ticked the box", () => {
      const spare = gameWithGifts(players.length + 3);
      expect(draw("s", players, {}, spare)).toMatchObject({ ok: true, events: [{ type: "DrawRun", overridden: false }, { type: "TurnStarted" }] });
      expect(draw("s", players, { overrideShortGifts: true }, spare)).toMatchObject({ ok: true, events: [{ overridden: false }, { type: "TurnStarted" }] });
    });
  });

  describe("what the draw refuses", () => {
    it("refuses a game that does not exist yet", () => {
      expect(draw("s", players, {}, [])).toEqual({ ok: false, reason: "game-not-created" });
    });

    it("refuses a draw with nobody to draw", () => {
      expect(draw("s", [])).toEqual({ ok: false, reason: "no-players" });
    });

    it("refuses a blank seed", () => {
      expect(draw("   ")).toEqual({ ok: false, reason: "seed-required" });
      expect(draw("")).toEqual({ ok: false, reason: "seed-required" });
    });

    it("refuses a player listed twice, which would give one person two turns", () => {
      expect(draw("s", ["p-ann", "p-bo", "p-ann"], {}, gameWithGifts(3))).toEqual({ ok: false, reason: "duplicate-players" });
    });

    it("refuses a second draw: the first one stands", () => {
      const first = draw("first");
      if (!first.ok) throw new Error("expected the first draw to work");
      const history = [...gameWithGifts(players.length), ...first.events];
      expect(run({ type: "RunDraw", seed: "second", players }, host, history)).toEqual({ ok: false, reason: "already-drawn" });
    });

    it("refuses a draw based on an old version of the game", () => {
      const result = run({ type: "RunDraw", seed: "s", players }, host, gameWithGifts(players.length), 0);
      expect(result).toMatchObject({ ok: false, reason: "stale-version" });
    });

    it("refuses a seed too long to show on a phone", () => {
      expect(draw("x".repeat(101))).toEqual({ ok: false, reason: "seed-too-long" });
      expect(draw("x".repeat(100))).toMatchObject({ ok: true });
    });

    it("trims the seed it records", () => {
      expect(draw("  sleigh-bells  ")).toMatchObject({ ok: true, events: [{ type: "DrawRun", seed: "sleigh-bells" }, { type: "TurnStarted" }] });
      expect(orderFor("  sleigh-bells  ")).toEqual(orderFor("sleigh-bells"));
    });
  });

  describe("draw positions", () => {
    it("never change afterwards, whatever turns follow", () => {
      const first = draw("sleigh-bells");
      if (!first.ok) throw new Error("expected the draw to work");
      const afterDraw = [...gameWithGifts(players.length), ...first.events];
      const original = deriveBoard(afterDraw).draw?.order;
      expect(original).toHaveLength(players.length);

      const later: GameEvent[] = [
        ...afterDraw,
        { type: "TurnStarted", memberId: "p-flo", at },
        { type: "TurnStarted", memberId: "p-ann", at },
        { type: "LastRegularTurnStarted", memberId: "p-bo", at },
      ];
      expect(deriveBoard(later).draw?.order).toEqual(original);
      expect(deriveBoard(later).turnHolder).toBe("p-bo");
    });
  });
});

describe("engine: purity", () => {
  it("takes time from its input and gives the same answer for the same input", () => {
    const command: Command = appointHelper2;
    const later = new Date("2027-01-01T00:00:00Z");

    const first = decide({ history: inProgress, command, version: 3, actor: host, now });
    const again = decide({ history: inProgress, command, version: 3, actor: host, now });
    const other = decide({ history: inProgress, command, version: 3, actor: host, now: later });

    expect(again).toEqual(first);
    expect(first).toMatchObject({ ok: true, events: [{ at: now.toISOString() }] });
    expect(other).toMatchObject({ ok: true, events: [{ at: later.toISOString() }] });
  });

  it("does not modify the history it is given", () => {
    const history = Object.freeze([...inProgress]);
    expect(() => run(appointHelper2, host, history)).not.toThrow();
    expect(history).toEqual(inProgress);
  });
});

describe("engine: isolation", () => {
  const dir = new URL(".", import.meta.url);
  const sources = readdirSync(dir)
    .filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"))
    .map((name) => ({ name, text: readFileSync(new URL(name, dir), "utf8") }));

  it("imports nothing, so it cannot reach a database, the network or the file system", () => {
    for (const { name, text } of sources) {
      expect(text, name).not.toMatch(/^\s*import\s/m);
      expect(text, name).not.toMatch(/\brequire\s*\(/);
    }
  });

  it("never reads the clock or random numbers itself", () => {
    for (const { name, text } of sources) {
      expect(text, name).not.toMatch(/Date\.now\s*\(|new Date\s*\(\s*\)|Math\.random|performance\.now/);
    }
  });
});

describe("engine: picking an unopened gift", () => {
  const ann: Actor = { memberId: "p-ann", role: "player" };
  const bo: Actor = { memberId: "p-bo", role: "player" };
  const order = ["p-ann", "p-bo", "p-cy"];

  /** Three gifts, drawn in the order ann, bo, cy, with ann's turn under way and helper-1 appointed. */
  function drawnGame(): GameEvent[] {
    const gifts: GameEvent[] = [1, 2, 3].map((n) => ({
      type: "GiftRegistered",
      number: n,
      label: `Gift ${n}`,
      broughtBy: order[n - 1]!,
      photoKey: `photo-${n}`,
      altText: "",
      at,
    }));
    return [
      created,
      { type: "HelperAppointed", memberId: "helper-1", at },
      ...gifts,
      { type: "DrawRun", seed: "s", order, overridden: false, at },
      { type: "TurnStarted", memberId: "p-ann", at },
    ];
  }

  /** Plays a command and appends its events, as the server does. */
  function play(history: GameEvent[], command: Command, actor: Actor): GameEvent[] {
    const result = run(command, actor, history);
    if (!result.ok) throw new Error(`unexpected rejection: ${result.reason}`);
    return [...history, ...result.events];
  }

  it("records the pick and shows it as pending on the board, with the turn still the picker's", () => {
    const result = run({ type: "PickGift", giftNumber: 2 }, ann, drawnGame());
    expect(result).toEqual({ ok: true, events: [{ type: "GiftPicked", memberId: "p-ann", giftNumber: 2, at }] });

    const board = deriveBoard(play(drawnGame(), { type: "PickGift", giftNumber: 2 }, ann));
    expect(board.pendingPick).toEqual({ memberId: "p-ann", giftNumber: 2 });
    expect(board.turnHolder).toBe("p-ann");
  });

  it("refuses a pick from anyone but the turn holder", () => {
    expect(run({ type: "PickGift", giftNumber: 2 }, bo, drawnGame())).toEqual({ ok: false, reason: "not-your-turn" });
    expect(run({ type: "PickGift", giftNumber: 2 }, helper, drawnGame())).toEqual({ ok: false, reason: "not-your-turn" });
  });

  it("refuses a pick when no turn is under way", () => {
    const beforeDraw = drawnGame().slice(0, 5);
    expect(run({ type: "PickGift", giftNumber: 2 }, ann, beforeDraw)).toEqual({ ok: false, reason: "not-your-turn" });
  });

  it("refuses a gift that is not in the game", () => {
    expect(run({ type: "PickGift", giftNumber: 9 }, ann, drawnGame())).toEqual({ ok: false, reason: "unknown-gift" });
    expect(run({ type: "PickGift", giftNumber: 0 }, ann, drawnGame())).toEqual({ ok: false, reason: "unknown-gift" });
  });

  it("refuses a second pick while one is still pending, even of the same gift", () => {
    const pending = play(drawnGame(), { type: "PickGift", giftNumber: 1 }, ann);
    expect(run({ type: "PickGift", giftNumber: 2 }, ann, pending)).toEqual({ ok: false, reason: "pick-already-pending" });
    expect(run({ type: "PickGift", giftNumber: 1 }, ann, pending)).toEqual({ ok: false, reason: "pick-already-pending" });
  });

  describe("confirming the pick", () => {
    const pickedGift2 = () => play(drawnGame(), { type: "PickGift", giftNumber: 2 }, ann);
    const helper1: Actor = { memberId: "helper-1", role: "helper" };

    it("opens the gift for the picker and starts the next player's turn, all at confirmation", () => {
      const confirmAt = new Date("2026-12-08T11:30:00Z");
      const result = decide({
        history: pickedGift2(),
        command: { type: "ConfirmPick", photoKey: "opened-2" },
        version: pickedGift2().length,
        actor: helper1,
        now: confirmAt,
      });
      const when = confirmAt.toISOString();
      expect(result).toEqual({
        ok: true,
        events: [
          { type: "PickConfirmed", memberId: "p-ann", giftNumber: 2, confirmedBy: "helper-1", photoKey: "opened-2", at: when },
          { type: "TurnStarted", memberId: "p-bo", at: when },
        ],
      });
      if (!result.ok) return;

      const board = deriveBoard([...pickedGift2(), ...result.events]);
      expect(board.pendingPick).toBeNull();
      expect(board.turnHolder).toBe("p-bo");
      expect(board.gifts.find((g) => g.number === 2)).toMatchObject({ opened: true, holder: "p-ann" });
      expect(board.gifts.filter((g) => g.opened)).toHaveLength(1);
      expect(board.gifts.find((g) => g.number === 2)?.photoToFollow).toBe(false);
    });

    it("confirms with a photo-to-follow placeholder for the host and for a helper, and says so on the board", () => {
      for (const confirmer of [host, helper1]) {
        const history = pickedGift2();
        const result = run({ type: "ConfirmPick", photoKey: null }, confirmer, history);
        expect(result).toMatchObject({
          ok: true,
          events: [{ type: "PickConfirmed", memberId: "p-ann", giftNumber: 2, confirmedBy: confirmer.memberId, photoKey: null }, { type: "TurnStarted", memberId: "p-bo" }],
        });
        if (!result.ok) return;
        const board = deriveBoard([...history, ...result.events]);
        expect(board.gifts.find((g) => g.number === 2)).toMatchObject({ opened: true, holder: "p-ann", photoToFollow: true });
      }
    });

    it("never lets the player whose turn it is confirm their own pick, whatever their role", () => {
      // A helper or the host can hold a turn too; they still may not confirm it.
      const asTurn = (memberId: string): GameEvent[] => {
        const base = drawnGame().slice(0, 5);
        return [...base, { type: "DrawRun", seed: "s", order: [memberId, "p-bo", "p-cy"], overridden: false, at }, { type: "TurnStarted", memberId, at }];
      };
      for (const actor of [helper1, host]) {
        const history = play(asTurn(actor.memberId), { type: "PickGift", giftNumber: 1 }, actor);
        expect(run({ type: "ConfirmPick", photoKey: null }, actor, history)).toEqual({ ok: false, reason: "self-oversight" });
        expect(run({ type: "ConfirmPick", photoKey: "opened-1" }, actor, history)).toEqual({ ok: false, reason: "self-oversight" });
      }
      // And a plain player is never allowed to confirm at all.
      expect(run({ type: "ConfirmPick", photoKey: null }, ann, pickedGift2())).toEqual({ ok: false, reason: "not-permitted" });
    });

    it("refuses to pick a gift that has already been opened", () => {
      const afterConfirm = play(pickedGift2(), { type: "ConfirmPick", photoKey: "opened-2" }, helper1);
      expect(run({ type: "PickGift", giftNumber: 2 }, bo, afterConfirm)).toEqual({ ok: false, reason: "gift-already-opened" });
      expect(run({ type: "PickGift", giftNumber: 3 }, bo, afterConfirm).ok).toBe(true);
    });
  });

  describe("the turn clock", () => {
    const helper1: Actor = { memberId: "helper-1", role: "helper" };
    const pickAt = new Date("2026-12-08T10:00:00Z");
    const confirmAt = new Date("2026-12-09T14:00:00Z");

    function playAt(history: GameEvent[], command: Command, actor: Actor, when: Date): GameEvent[] {
      const result = decide({ history, command, version: history.length, actor, now: when });
      if (!result.ok) throw new Error(`unexpected rejection: ${result.reason}`);
      return [...history, ...result.events];
    }

    it("runs from the start of a turn, stops at the pick, and starts again only for the next player at confirmation", () => {
      const started = deriveBoard(drawnGame());
      expect(started).toMatchObject({ turnHolder: "p-ann", turnStartedAt: at, turnClockRunning: true });

      const picked = playAt(drawnGame(), { type: "PickGift", giftNumber: 1 }, ann, pickAt);
      expect(deriveBoard(picked)).toMatchObject({ turnHolder: "p-ann", turnStartedAt: at, turnClockRunning: false });

      // Days may pass while the gift waits to be opened: nothing starts for the next player until it is confirmed.
      const confirmed = playAt(picked, { type: "ConfirmPick", photoKey: null }, helper1, confirmAt);
      expect(deriveBoard(confirmed)).toMatchObject({
        turnHolder: "p-bo",
        turnStartedAt: confirmAt.toISOString(),
        turnClockRunning: true,
      });
    });

    it("has no clock before the draw", () => {
      expect(deriveBoard([created])).toMatchObject({ turnStartedAt: null, turnClockRunning: false });
    });
  });

  describe("stale actions", () => {
    const helper1: Actor = { memberId: "helper-1", role: "helper" };

    it("rejects a second confirmation of the same pick and shows the board as it now stands", () => {
      const picked = play(drawnGame(), { type: "PickGift", giftNumber: 2 }, ann);
      const seenByBoth = picked.length;
      const confirmed = play(picked, { type: "ConfirmPick", photoKey: "opened-2" }, helper1);

      const second = decide({ history: confirmed, command: { type: "ConfirmPick", photoKey: null }, version: seenByBoth, actor: host, now });
      expect(second).toMatchObject({ ok: false, reason: "stale-version" });
      if (second.ok || second.reason !== "stale-version") return;
      expect(second.board.pendingPick).toBeNull();
      expect(second.board.turnHolder).toBe("p-bo");
      expect(second.board.gifts.find((g) => g.number === 2)).toMatchObject({ opened: true, holder: "p-ann" });
    });

    it("rejects a pick made from a board that has since changed, and shows the latest board", () => {
      const before = drawnGame();
      const seen = before.length;
      const changed = play(before, { type: "SetGiftAltText", giftNumber: 1, altText: "A tall red box" }, helper1);

      const stale = decide({ history: changed, command: { type: "PickGift", giftNumber: 1 }, version: seen, actor: ann, now });
      expect(stale).toMatchObject({ ok: false, reason: "stale-version" });
      if (stale.ok || stale.reason !== "stale-version") return;
      expect(stale.board.version).toBe(seen + 1);
      expect(stale.board.gifts[0]?.altText).toBe("A tall red box");
    });

    it("shows the pending pick on the latest board when someone acts on a board from before it", () => {
      const before = drawnGame();
      const seen = before.length;
      const picked = play(before, { type: "PickGift", giftNumber: 3 }, ann);

      const stale = decide({ history: picked, command: { type: "ConfirmPick", photoKey: null }, version: seen, actor: helper1, now });
      expect(stale).toMatchObject({ ok: false, reason: "stale-version", board: { pendingPick: { memberId: "p-ann", giftNumber: 3 } } });
    });
  });

  describe("the end of the draw order", () => {
    const helper1: Actor = { memberId: "helper-1", role: "helper" };
    const cy: Actor = { memberId: "p-cy", role: "player" };

    /** Ann and Bo have picked and been confirmed; it is Cy's turn, the last in the draw order. */
    function cyToPick(): GameEvent[] {
      let history = play(drawnGame(), { type: "PickGift", giftNumber: 1 }, ann);
      history = play(history, { type: "ConfirmPick", photoKey: "opened-1" }, helper1);
      history = play(history, { type: "PickGift", giftNumber: 2 }, bo);
      return history;
    }

    it("makes the next turn the last regular turn when it belongs to the last player in the draw order", () => {
      const history = cyToPick();
      expect(deriveBoard(history).finalSwapFrozen).toBe(false);

      const result = run({ type: "ConfirmPick", photoKey: "opened-2" }, helper1, history);
      expect(result).toMatchObject({
        ok: true,
        events: [{ type: "PickConfirmed", memberId: "p-bo", giftNumber: 2 }, { type: "LastRegularTurnStarted", memberId: "p-cy", at }],
      });
      if (!result.ok) return;
      expect(deriveBoard([...history, ...result.events])).toMatchObject({ turnHolder: "p-cy", finalSwapFrozen: true, turnClockRunning: true });
    });

    it("ends the regular turns when the last player's pick is confirmed, leaving nobody up and no clock running", () => {
      let history = play(cyToPick(), { type: "ConfirmPick", photoKey: "opened-2" }, helper1);
      history = play(history, { type: "PickGift", giftNumber: 3 }, cy);

      const result = run({ type: "ConfirmPick", photoKey: null }, helper1, history);
      expect(result).toMatchObject({
        ok: true,
        events: [{ type: "PickConfirmed", memberId: "p-cy", giftNumber: 3 }, { type: "RegularTurnsEnded", at }],
      });
      if (!result.ok) return;
      const board = deriveBoard([...history, ...result.events]);
      expect(board).toMatchObject({ turnHolder: null, pendingPick: null, turnClockRunning: false, turnStartedAt: null });
      expect(board.gifts.every((g) => g.opened)).toBe(true);
    });
  });

  describe("photos of opened gifts", () => {
    const helper1: Actor = { memberId: "helper-1", role: "helper" };

    it("lets server code read where each opened gift's photo is stored, and nothing for a placeholder", () => {
      let history = play(drawnGame(), { type: "PickGift", giftNumber: 1 }, ann);
      history = play(history, { type: "ConfirmPick", photoKey: "secret-opened-1" }, helper1);
      history = play(history, { type: "PickGift", giftNumber: 3 }, bo);
      history = play(history, { type: "ConfirmPick", photoKey: null }, helper1);

      expect([...openedGiftPhotos(history)]).toEqual([[1, "secret-opened-1"]]);
    });

    it("keeps the storage key off the board that players see", () => {
      let history = play(drawnGame(), { type: "PickGift", giftNumber: 1 }, ann);
      history = play(history, { type: "ConfirmPick", photoKey: "secret-opened-1" }, helper1);
      expect(JSON.stringify(deriveBoard(history))).not.toContain("secret-opened-1");
    });
  });
});

describe("engine: stealing", () => {
  const ids = ["p-ann", "p-bo", "p-cy", "p-di", "p-ed"];
  const [ann, bo, cy, di, ed] = ids.map((memberId): Actor => ({ memberId, role: "player" })) as [Actor, Actor, Actor, Actor, Actor];

  /** Five gifts and five players drawn in the order ann, bo, cy, di, ed, with ann's turn under way. */
  function game(rules: Partial<Rules> = {}): GameEvent[] {
    const gifts: GameEvent[] = ids.map((id, i) => ({
      type: "GiftRegistered",
      number: i + 1,
      label: `Gift ${i + 1}`,
      broughtBy: id,
      photoKey: `photo-${i + 1}`,
      altText: "",
      at,
    }));
    return [
      { type: "GameCreated", name: "Office exchange", at, rules: { ...DEFAULT_RULES, ...rules } },
      ...gifts,
      { type: "DrawRun", seed: "s", order: ids, overridden: false, at },
      { type: "TurnStarted", memberId: "p-ann", at },
    ];
  }

  function play(history: GameEvent[], command: Command, actor: Actor): GameEvent[] {
    const result = run(command, actor, history);
    if (!result.ok) throw new Error(`unexpected rejection: ${result.reason}`);
    return [...history, ...result.events];
  }
  const open = (history: GameEvent[], actor: Actor, giftNumber: number) =>
    play(play(history, { type: "PickGift", giftNumber }, actor), { type: "ConfirmPick", photoKey: null }, host);
  const steal = (history: GameEvent[], actor: Actor, giftNumber: number) => play(history, { type: "StealGift", giftNumber }, actor);
  const attempt = (history: GameEvent[], actor: Actor, giftNumber: number) => run({ type: "StealGift", giftNumber }, actor, history);
  const gift = (history: GameEvent[], number: number) => deriveBoard(history).gifts.find((g) => g.number === number)!;
  const edit = (history: GameEvent[], changes: Partial<Rules>) => play(history, { type: "UpdateRules", changes }, host);

  it("moves the gift at once and gives the stolen-from player the next action, with a fresh clock", () => {
    const history = open(game(), ann, 1);
    const later = new Date("2026-12-08T13:00:00Z");
    const result = decide({ history, command: { type: "StealGift", giftNumber: 1 }, version: history.length, actor: bo, now: later });
    expect(result).toEqual({
      ok: true,
      events: [{ type: "GiftStolen", memberId: "p-bo", fromMemberId: "p-ann", giftNumber: 1, locked: false, at: later.toISOString() }],
    });
    if (!result.ok) return;
    const board = deriveBoard([...history, ...result.events]);
    expect(board).toMatchObject({ turnHolder: "p-ann", turnStartedAt: later.toISOString(), turnClockRunning: true });
    expect(board.gifts[0]).toMatchObject({ holder: "p-bo", opened: true, stealCount: 1, locked: false });
  });

  it("resumes the draw order after the player whose turn began the chain", () => {
    let history = steal(open(game(), ann, 1), bo, 1);
    history = open(history, ann, 2);
    expect(deriveBoard(history).turnHolder).toBe("p-cy");
  });

  it("keeps a steal chain on the last regular turn going until a gift is opened", () => {
    let history = game();
    [ann, bo, cy, di].forEach((actor, i) => (history = open(history, actor, i + 1)));
    history = steal(history, ed, 1);
    expect(deriveBoard(history)).toMatchObject({ turnHolder: "p-ann", finalSwapFrozen: true });
    history = open(history, ann, 5);
    expect(deriveBoard(history).turnHolder).toBeNull();
  });

  it("refuses what is not a steal", () => {
    const history = open(game(), ann, 1);
    expect(attempt(history, cy, 1)).toEqual({ ok: false, reason: "not-your-turn" });
    expect(attempt(history, bo, 9)).toEqual({ ok: false, reason: "unknown-gift" });
    expect(attempt(history, bo, 2)).toEqual({ ok: false, reason: "gift-not-opened" });
    const pending = play(history, { type: "PickGift", giftNumber: 2 }, bo);
    expect(attempt(pending, bo, 1)).toEqual({ ok: false, reason: "pick-already-pending" });
  });

  it("refuses stealing a gift you already hold", () => {
    const history: GameEvent[] = [...open(game(), ann, 1), { type: "TurnStarted", memberId: "p-ann", at }];
    expect(attempt(history, ann, 1)).toEqual({ ok: false, reason: "own-gift" });
  });

  describe("locks", () => {
    it("locks a gift when a steal reaches the limit, and refuses to let it be stolen", () => {
      let history = steal(open(game({ stealLimit: 2 }), ann, 1), bo, 1);
      expect(gift(history, 1)).toMatchObject({ stealCount: 1, locked: false });
      history = steal(open(history, ann, 2), cy, 1);
      expect(gift(history, 1)).toMatchObject({ stealCount: 2, locked: true, holder: "p-cy" });
      expect(attempt(history, bo, 1)).toEqual({ ok: false, reason: "gift-locked" });
    });

    it("does not lock a gift already stolen when the limit is lowered; the next steal does", () => {
      let history = steal(open(game({ stealLimit: 3 }), ann, 1), bo, 1);
      history = edit(open(history, ann, 2), { stealLimit: 1 });
      expect(gift(history, 1).locked).toBe(false);
      history = steal(history, cy, 1);
      expect(gift(history, 1)).toMatchObject({ stealCount: 2, locked: true });
    });

    it("does not unlock a locked gift when the limit is raised", () => {
      const history = edit(steal(open(game({ stealLimit: 1 }), ann, 1), bo, 1), { stealLimit: 5 });
      expect(gift(history, 1).locked).toBe(true);
      expect(attempt(history, ann, 1)).toEqual({ ok: false, reason: "gift-locked" });
    });
  });

  describe("immediate steal-back", () => {
    const stolenFromAnn = (rules: Partial<Rules> = {}) => steal(open(game(rules), ann, 1), bo, 1);

    it("is refused when the rule is off", () => {
      expect(attempt(stolenFromAnn(), ann, 1)).toEqual({ ok: false, reason: "steal-back-not-allowed" });
    });

    it("is allowed when the rule is on", () => {
      expect(attempt(stolenFromAnn({ immediateStealBack: true }), ann, 1)).toMatchObject({ ok: true });
    });

    it("only covers the turn straight after the steal", () => {
      // ann opens another gift, and cy takes it: ann's new turn is not about gift 1 any more.
      const history = steal(open(stolenFromAnn(), ann, 2), cy, 2);
      expect(attempt(history, ann, 1)).toMatchObject({ ok: true });
    });

    it("follows the rules in force when the steal-back is tried", () => {
      expect(attempt(edit(stolenFromAnn(), { immediateStealBack: true }), ann, 1)).toMatchObject({ ok: true });
    });
  });

  describe("repeat steal from the same player", () => {
    /** bo steals gift 1 from ann; ann opens 2; cy opens 3; di steals 3 from cy; cy opens 4; ed is up. */
    function annHoldsNothing(rules: Partial<Rules> = {}) {
      let history = open(steal(open(game(rules), ann, 1), bo, 1), ann, 2);
      history = open(history, cy, 3);
      return open(steal(history, di, 3), cy, 4);
    }

    it("is refused twice in a row when the rule is off", () => {
      // di last stole from cy, so di may not take from cy again, but may take from ann.
      const history: GameEvent[] = [...annHoldsNothing(), { type: "TurnStarted", memberId: "p-di", at }];
      expect(attempt(history, di, 4)).toEqual({ ok: false, reason: "repeat-steal-not-allowed" });
      expect(attempt(history, di, 2)).toMatchObject({ ok: true });
    });

    it("is allowed when the rule is on", () => {
      const history: GameEvent[] = [...annHoldsNothing({ repeatStealFromSamePerson: true }), { type: "TurnStarted", memberId: "p-di", at }];
      expect(attempt(history, di, 4)).toMatchObject({ ok: true });
    });

    it("is allowed again once the player has stolen from someone else", () => {
      let history: GameEvent[] = [...annHoldsNothing(), { type: "TurnStarted", memberId: "p-di", at }];
      history = [...steal(history, di, 2), { type: "TurnStarted", memberId: "p-di", at }];
      expect(attempt(history, di, 4)).toMatchObject({ ok: true });
    });

    it("judges earlier steals by the rule in force now", () => {
      const history: GameEvent[] = [...annHoldsNothing({ repeatStealFromSamePerson: true }), { type: "TurnStarted", memberId: "p-di", at }];
      expect(attempt(edit(history, { repeatStealFromSamePerson: false }), di, 4)).toEqual({ ok: false, reason: "repeat-steal-not-allowed" });
    });
  });

  describe("maximum steals per chain", () => {
    const oneStealIn = (rules: Partial<Rules>) => {
      const history = open(open(game(rules), ann, 1), bo, 2);
      return steal(history, cy, 1);
    };

    it("refuses a steal once the chain has had its maximum", () => {
      expect(attempt(oneStealIn({ maxStealsPerChain: 1 }), ann, 2)).toEqual({ ok: false, reason: "chain-limit-reached" });
    });

    it("has no cap by default", () => {
      expect(attempt(oneStealIn({}), ann, 2)).toMatchObject({ ok: true });
    });

    it("starts counting afresh with the next turn", () => {
      const history = open(oneStealIn({ maxStealsPerChain: 1 }), ann, 3);
      expect(attempt(history, di, 2)).toMatchObject({ ok: true });
    });

    it("counts the chain's earlier steals when the cap is introduced part way", () => {
      expect(attempt(edit(oneStealIn({}), { maxStealsPerChain: 1 }), ann, 2)).toEqual({ ok: false, reason: "chain-limit-reached" });
    });
  });
});
