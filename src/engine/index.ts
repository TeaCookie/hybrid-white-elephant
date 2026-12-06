/**
 * The game engine: a pure module. It takes the game's event history, a command,
 * the acting member and the current time, and returns new events or a rejection.
 * No database, clock or network access; time is passed in.
 *
 * Board state is always derived from the append-only event log. Every command
 * carries the game version it was based on; a stale one is rejected together
 * with the latest board so the caller can show it.
 *
 * Checks run in a fixed order: permission, then version, then the command's own rules.
 * Later issues add commands by extending `Command`, `GameEvent`, `PERMISSIONS`
 * and `deriveBoard`; the compiler forces a permission row for every new command.
 */

export type Role = "host" | "helper" | "player";

export const ROLES: readonly Role[] = ["host", "helper", "player"];

/** The acting member: their seat in the game and the role that seat holds. */
export type Actor = { memberId: string; role: Role };

/** 0 is Sunday, 6 is Saturday. */
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

/** A time of day as "HH:MM" on a 24-hour clock, in the game's timezone. */
export type TimeOfDay = string;

/**
 * The house rules the host sets for one game. They are stored as numbered versions
 * (see `RulesChanged`); a new version applies to what happens after it, never before.
 */
export type Rules = {
  /** How many times a gift may be stolen before it locks. */
  stealLimit: number;
  /** Whether a player who was just stolen from may immediately steal the same gift back. */
  immediateStealBack: boolean;
  /** Whether a player may steal from the same person twice in a row: their previous steal and this one. */
  repeatStealFromSamePerson: boolean;
  /** The most steals in one chain of turns, or null for no cap. */
  maxStealsPerChain: number | null;
  /** Whether a gift can be locked early. Stored with the rules, but nothing enforces it yet. */
  earlyLocking: boolean;
  /** The share of players, by original draw position, offered the final swap. 0 disables it. */
  finalSwapPercent: number;
  /** The game's single IANA timezone. */
  timezone: string;
  /** The days on which the working-day clock runs, kept in ascending order. */
  workingDays: Weekday[];
  workingHours: { start: TimeOfDay; end: TimeOfDay };
  /** When the reminder goes out on the next working morning; always before the work day starts. */
  reminderTime: TimeOfDay;
  /** How many working days a player has to take their turn. */
  deadlineWorkingDays: number;
};

export const DEFAULT_RULES: Rules = {
  stealLimit: 3,
  immediateStealBack: false,
  repeatStealFromSamePerson: false,
  maxStealsPerChain: null,
  earlyLocking: false,
  finalSwapPercent: 0,
  timezone: "UTC",
  workingDays: [1, 2, 3, 4, 5],
  workingHours: { start: "09:00", end: "17:00" },
  reminderTime: "08:00",
  deadlineWorkingDays: 1,
};

export type Command =
  | { type: "CreateGame"; name: string; rules?: Partial<Rules> }
  | { type: "UpdateRules"; changes: Partial<Rules> }
  | { type: "AppointHelper"; memberId: string }
  /**
   * A helper or the host has opened the pending pick. `photoKey` is where the opened gift's photo is stored, or null
   * when they confirm with a photo-to-follow placeholder.
   */
  | { type: "ConfirmPick"; photoKey: string | null }
  /** The turn holder chooses an unopened gift. It stays pending until a helper or the host confirms it. */
  | { type: "PickGift"; giftNumber: number }
  /** The turn holder takes an opened, unlocked gift from the player who holds it. It completes at once. */
  | { type: "StealGift"; giftNumber: number }
  /**
   * The turn holder takes a gift that has been opened but nobody holds (an open that was undone). It is not a steal: it
   * counts nothing, can never be refused by a lock or a steal rule, and completes at once.
   */
  | { type: "TakeFreeGift"; giftNumber: number }
  /** Registers one wrapped gift: who brought it and where its photo is stored. The label is assigned here. */
  | { type: "RegisterGift"; broughtBy: string; photoKey: string; altText?: string }
  | { type: "SetGiftAltText"; giftNumber: number; altText: string }
  /**
   * Runs the seeded shuffle that sets the turn order. `players` are the members who take turns, in any order: the
   * engine sorts them first, so the same seed and the same players always give the same result.
   * `overrideShortGifts` is the host knowingly drawing with fewer gifts than players.
   */
  | { type: "RunDraw"; seed: string; players: string[]; overrideShortGifts?: boolean }
  /**
   * The host picks an unopened gift for a player who missed twice: either the gift they name, or one chosen at random
   * from `seed`. The pick is pending like any other.
   */
  | { type: "PickForPlayer"; choice: { giftNumber: number } | { seed: string } }
  /** The host moves a player within what is left of the turn order. Position 0 is up now; 1 is next. */
  | { type: "MoveTurn"; memberId: string; position: number }
  /**
   * Takes back the most recent step: one step at a time, last first. A helper may go back only as far as the start of
   * today's working hours, and may not undo the host's own edits; the host has no limit.
   */
  | { type: "Undo" }
  /** The host says who holds a gift, or that nobody does. A gift still wrapped counts as opened by this. */
  | { type: "SetGiftHolder"; giftNumber: number; memberId: string | null }
  /** The host locks or unlocks an opened gift, whatever its steal count. */
  | { type: "SetGiftLock"; giftNumber: number; locked: boolean }
  /** The host says whose turn it is: any player, including one who has already had a turn. Whoever was up goes next. */
  | { type: "SetTurn"; memberId: string }
  /** The host adds a player after the draw. `position` is a place in the line still to play (0 is next); the default is the end. */
  | { type: "AddPlayer"; memberId: string; position?: number }
  /** The host removes a player after the draw. Their gift returns to the pool, revealed and held by nobody. */
  | { type: "RemovePlayer"; memberId: string };

export type CommandType = Command["type"];

export type GameEvent =
  /** Rule version 1: the rules the game starts with. */
  | { type: "GameCreated"; name: string; at: string; rules: Rules }
  /** The complete rules as of a new numbered version. Applies to what happens after it. */
  | { type: "RulesChanged"; ruleVersion: number; rules: Rules; at: string }
  | { type: "HelperAppointed"; memberId: string; at: string }
  /** `broughtBy` and `photoKey` stay in the log: the board players see never carries them. */
  | { type: "GiftRegistered"; number: number; label: string; broughtBy: string; photoKey: string; altText: string; at: string }
  | { type: "GiftAltTextChanged"; number: number; altText: string; at: string }
  /**
   * The draw. `order` is the permanent draw order: index 0 is draw position 1. `overridden` records that the host
   * drew knowing there were fewer gifts than players.
   */
  | { type: "DrawRun"; seed: string; order: string[]; overridden: boolean; at: string }
  /** The turn holder's choice of an unopened gift, held until someone else confirms it. */
  | { type: "GiftPicked"; memberId: string; giftNumber: number; at: string; byHost?: { seed: string | null } }
  /** The turn holder has had no action by the next working morning. Recorded once per turn. */
  | { type: "ReminderDue"; memberId: string; at: string }
  /** The turn holder missed their deadline and went to the end of the turn order. Their draw position is unchanged. */
  | { type: "TurnPushed"; memberId: string; at: string }
  /** The turn holder missed again after a push. The turn stays theirs and the host is told. */
  | { type: "TurnDoubleMissed"; memberId: string; at: string }
  /**
   * The host changed the turn order. `waiting` is the new list still to play; when someone new is up it includes them,
   * and the turn-start event that follows takes them out.
   */
  | { type: "TurnMoved"; memberId: string; waiting: string[]; at: string }
  /** The pending pick was opened and confirmed by someone other than the picker. The gift now belongs to the picker. */
  | { type: "PickConfirmed"; memberId: string; giftNumber: number; confirmedBy: string; photoKey: string | null; at: string }
  /**
   * A gift passed from `fromMemberId` to `memberId`, and `fromMemberId` acts next. `locked` records whether this steal
   * locked the gift under the rules in force at the time, so a later rule change never re-reads it.
   */
  | { type: "GiftStolen"; memberId: string; fromMemberId: string; giftNumber: number; locked: boolean; at: string }
  /** The host said who holds a gift (`memberId`, null for nobody), and who held it before. */
  | { type: "GiftHolderSet"; giftNumber: number; memberId: string | null; fromMemberId: string | null; at: string }
  | { type: "GiftLockSet"; giftNumber: number; locked: boolean; at: string }
  /** The host set whose turn it is. `waiting` is the new line, the new holder still in it: the turn-start event that follows takes them out. */
  | { type: "TurnSet"; memberId: string; waiting: string[]; at: string }
  /** A player joined the turn order after the draw, or came back after being removed. `waiting` is the new line. */
  | { type: "PlayerAdded"; memberId: string; waiting: string[]; at: string }
  /** A player left the turn order. Their draw position stays in the draw, and what they held returns to the pool. */
  | { type: "PlayerRemoved"; memberId: string; at: string }
  /** The turn holder took an opened gift nobody held. It now belongs to them; the next turn starts. */
  | { type: "FreeGiftTaken"; memberId: string; giftNumber: number; at: string }
  /** Emitted by the draw for the first player; later turns come from the turn flow. */
  | { type: "TurnStarted"; memberId: string; at: string }
  /** Emitted by the turn flow for the final regular turn. Freezes the final-swap percentage. */
  | { type: "LastRegularTurnStarted"; memberId: string; at: string }
  /** The last player's pick was confirmed: no regular turn is left, so nobody is up and no clock runs. */
  | { type: "RegularTurnsEnded"; at: string }
  /**
   * The most recent step was taken back. Nothing in the log is ever removed: the board stops counting that step, and
   * this event records who took it back and what it was.
   */
  | { type: "StepUndone"; kind: StepKind; undoneBy: string; role: "host" | "helper"; at: string };

/**
 * What a step was. A step is one thing a person (or the clock) did that undo can take back, together with the turn
 * start that followed it. Registering gifts, rule changes and appointing helpers are not steps: undo leaves them alone.
 */
export type StepKind =
  | "pick"
  | "confirm"
  | "steal"
  | "free-pick"
  | "push"
  | "move"
  | "set-holder"
  | "set-lock"
  | "set-turn"
  | "add-player"
  | "remove-player";

/** The step undo would take back next. `hostOnly` steps are the host's own edits, which a helper may not undo. */
export type LastStep = { kind: StepKind; at: string; hostOnly: boolean };

/** One numbered version of the rules and the board version from which it applies. */
export type RuleVersion = {
  version: number;
  rules: Rules;
  /** The board version right after the event that saved this version; it governs commands decided from here on. */
  effectiveFromVersion: number;
};

/**
 * A gift as every member sees it: its automatic label and the alt text for its photo. Who brought it is
 * hidden until the reveal at the end, and the photo's storage key is never exposed.
 */
export type BoardGift = {
  number: number;
  label: string;
  altText: string;
  /** True once a pick of this gift has been confirmed. */
  opened: boolean;
  /** The member holding the gift, or null while it is unopened. */
  holder: string | null;
  /** How many times the gift has been stolen. */
  stealCount: number;
  /** True once a steal reached the steal limit: the gift can no longer be stolen. */
  locked: boolean;
  /** True when the gift was opened with a placeholder and its photo has not been added yet. */
  photoToFollow: boolean;
};

/** A gift with the facts only server code may read: who brought it and where its photo is stored. */
export type RegisteredGift = { number: number; label: string; altText: string; broughtBy: string; photoKey: string };

/**
 * The result of the draw. `order` lists the players by draw position (index 0 is position 1) and never changes once
 * set, even if a player is later pushed to the end of the turn order.
 */
export type Draw = { seed: string; order: string[]; overridden: boolean };

/** A player's choice of an unopened gift, not yet opened and confirmed by a helper or the host. */
export type PendingPick = { memberId: string; giftNumber: number };

/** One completed steal: `memberId` took the gift from `fromMemberId`. */
export type Steal = { memberId: string; fromMemberId: string; giftNumber: number };

/**
 * A regular turn and the steals that follow from it. `startedBy` is the player whose regular turn began it; the draw
 * order resumes after them once someone in the chain opens a gift.
 */
export type Chain = { startedBy: string; steals: Steal[] };

export type Board = {
  created: boolean;
  name: string | null;
  /** Number of events in the log. */
  version: number;
  helpers: string[];
  /** Registered gifts in the order they were registered. */
  gifts: BoardGift[];
  /** The draw, or null until the host has run it. */
  draw: Draw | null;
  /** The member whose turn it is, or null when no turn is under way. */
  turnHolder: string | null;
  /** Players whose regular turn is still to come, next first. */
  waiting: string[];
  /** The rules the current turn started under; they set its deadline. Null when no turn is under way. */
  turnRules: Rules | null;
  /** The board version at which the current turn began: it tells one turn from another. Null when no turn is under way. */
  turnVersion: number | null;
  /** Whether the reminder for the current turn has been recorded. */
  reminded: boolean;
  /** Whether the current turn is a second miss waiting on the host. */
  doubleMissed: boolean;
  /** Deadlines each player has missed since they last picked or stole, by member id. */
  misses: Record<string, number>;
  /** The pick waiting to be opened and confirmed, or null when there is none. */
  pendingPick: PendingPick | null;
  /** The chain under way, or null when no turn is. */
  chain: Chain | null;
  /** Whom each player took from in their most recent steal, by the thief's member id. */
  lastStolenFrom: Record<string, string>;
  /** When the current turn started, or null when no turn is under way. A pick does not restart it. */
  turnStartedAt: string | null;
  /**
   * Whether the turn holder's clock is running: a turn is under way and no pick is waiting to be confirmed. The next
   * player's turn, and so their clock, starts only when the pick is confirmed.
   */
  turnClockRunning: boolean;
  /** The rules in force now. Visible to everyone from the start, the final-swap percentage included. */
  rules: Rules;
  /** The number of the rules in force now; 0 before the game exists. */
  ruleVersion: number;
  /** Every version the rules have had, oldest first. */
  ruleVersions: RuleVersion[];
  /** True once the last regular turn has begun; the final-swap percentage can no longer change. */
  finalSwapFrozen: boolean;
  /** Players taken out of the turn order after the draw. They keep their draw position, which is what lets one come back. */
  removedPlayers: string[];
  /** The step undo would take back next, or null when there is nothing to undo. */
  lastStep: LastStep | null;
};

/** Why a steal of an opened gift is against the locks or the rules. */
export type StealBlock = "gift-locked" | "steal-back-not-allowed" | "repeat-steal-not-allowed" | "chain-limit-reached";

export type StealRejection =
  | StealBlock
  | "not-your-turn"
  | "pick-already-pending"
  | "unknown-gift"
  | "gift-not-opened"
  | "gift-unowned"
  | "own-gift";

/** What a player is told when a steal is refused. */
export const STEAL_REJECTION_MESSAGES: Record<StealRejection, string> = {
  "not-your-turn": "It isn't your turn.",
  "pick-already-pending": "Your pick is waiting to be opened, so you can't steal now.",
  "unknown-gift": "That gift isn't in this game.",
  "gift-not-opened": "This gift hasn't been opened yet, so it can't be stolen. You can pick it instead.",
  "gift-unowned": "Nobody holds this gift right now, so there is nothing to steal. You can take it as a free pick.",
  "own-gift": "You already hold this gift.",
  "gift-locked": "This gift is locked: it reached the steal limit, so it can't be stolen again.",
  "steal-back-not-allowed": "You can't steal this gift straight back from the player who just took it from you.",
  "repeat-steal-not-allowed": "You can't steal from the same player twice in a row.",
  "chain-limit-reached": "This turn has reached its limit of steals. Pick an unopened gift instead.",
};

export function isStealRejection(reason: string): reason is StealRejection {
  return Object.hasOwn(STEAL_REJECTION_MESSAGES, reason);
}

export type Rejection =
  | StealRejection
  | "name-required"
  | "already-created"
  | "game-not-created"
  | "member-required"
  | "already-helper"
  | "no-pending-pick"
  | "gift-not-free"
  | "not-drawn"
  | "not-a-player"
  | "already-a-player"
  | "member-already-holds-gift"
  | "no-turn-under-way"
  | "nothing-to-undo"
  | "host-only-step"
  | "undo-limit-reached"
  | "not-double-missed"
  | "no-unopened-gifts"
  | "not-in-turn-order"
  | "invalid-position"
  | "gift-already-opened"
  | "photo-required"
  | "alt-text-too-long"
  | "not-permitted"
  | "self-oversight"
  | "no-changes"
  | "final-swap-frozen"
  | "already-drawn"
  | "seed-required"
  | "seed-too-long"
  | "no-players"
  | "duplicate-players"
  | "fewer-gifts-than-players"
  | "name-too-long"
  | "unknown-rule"
  | "invalid-rules"
  | "invalid-steal-limit"
  | "invalid-max-steals-per-chain"
  | "invalid-final-swap-percent"
  | "invalid-timezone"
  | "invalid-working-days"
  | "invalid-working-hours"
  | "invalid-reminder-time"
  | "invalid-deadline-length";

export type RulesRejection = Extract<Rejection, `invalid-${string}`>;

export type Decision =
  | { ok: true; events: GameEvent[] }
  | { ok: false; reason: Rejection }
  | { ok: false; reason: "stale-version"; board: Board };

export type DecideInput = {
  history: readonly GameEvent[];
  command: Command;
  /** The game version the command was based on, as last seen by the actor. */
  version: number;
  actor: Actor;
  now: Date;
};

/**
 * Who may issue each command. `oversight` marks commands that confirm or review
 * someone's turn: nobody may do these while it is their own turn.
 */
export const PERMISSIONS: Record<CommandType, { roles: Record<Role, boolean>; oversight: boolean }> = {
  CreateGame: { roles: { host: true, helper: false, player: false }, oversight: false },
  UpdateRules: { roles: { host: true, helper: false, player: false }, oversight: false },
  AppointHelper: { roles: { host: true, helper: false, player: false }, oversight: false },
  ConfirmPick: { roles: { host: true, helper: true, player: false }, oversight: true },
  // Anyone can hold a turn, a helper or the host included, so every role may pick; whose turn it is gets checked in decide.
  PickGift: { roles: { host: true, helper: true, player: true }, oversight: false },
  StealGift: { roles: { host: true, helper: true, player: true }, oversight: false },
  TakeFreeGift: { roles: { host: true, helper: true, player: true }, oversight: false },
  // Registering and describing gifts is bookkeeping, not oversight of a turn, so it is allowed at any time.
  RegisterGift: { roles: { host: true, helper: true, player: false }, oversight: false },
  SetGiftAltText: { roles: { host: true, helper: true, player: false }, oversight: false },
  RunDraw: { roles: { host: true, helper: false, player: false }, oversight: false },
  // Neither confirms a turn, and a host who plays must still be able to move their own.
  PickForPlayer: { roles: { host: true, helper: false, player: false }, oversight: false },
  MoveTurn: { roles: { host: true, helper: false, player: false }, oversight: false },
  // Going back over a turn is oversight: a helper cannot undo while it is their own turn (say, to take back a steal
  // from them). The host acts under their account, not a seat, so a host who plays is never held back by this.
  Undo: { roles: { host: true, helper: true, player: false }, oversight: true },
  // The host's own edits. A host who plays must still be able to correct their own turn, so none is oversight.
  SetGiftHolder: { roles: { host: true, helper: false, player: false }, oversight: false },
  SetGiftLock: { roles: { host: true, helper: false, player: false }, oversight: false },
  SetTurn: { roles: { host: true, helper: false, player: false }, oversight: false },
  AddPlayer: { roles: { host: true, helper: false, player: false }, oversight: false },
  RemovePlayer: { roles: { host: true, helper: false, player: false }, oversight: false },
};

// --- Rules ------------------------------------------------------------------

const TIME_OF_DAY = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

const MAX_NAME_LENGTH = 100;
export const MAX_ALT_TEXT_LENGTH = 500;
export const MAX_SEED_LENGTH = 100;
const MIN_STEAL_LIMIT = 1;
const MAX_STEAL_LIMIT = 10;
const MAX_DEADLINE_WORKING_DAYS = 10;

function isTimeOfDay(value: unknown): value is TimeOfDay {
  return typeof value === "string" && TIME_OF_DAY.test(value);
}

/** An IANA zone name such as "America/Vancouver", or "UTC". Abbreviations ("EST") and offsets ("+05:00") are not accepted. */
const IANA_ZONE = /^[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+)+$/;

function isTimezone(value: unknown): boolean {
  if (typeof value !== "string") return false;
  if (value !== "UTC" && !IANA_ZONE.test(value)) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

function isInteger(value: unknown, min: number, max: number): boolean {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;
}

/** Whether the host's changes name a rule that does not exist. */
function hasUnknownRule(changes: unknown): boolean {
  if (changes === null || typeof changes !== "object") return false;
  return Object.keys(changes).some((key) => !Object.hasOwn(DEFAULT_RULES, key));
}

/** Lays the host's changes over a set of rules. Unknown keys and undefined values are ignored; the days come out sorted. */
function mergeRules(base: Rules, changes: Partial<Rules> | undefined): Rules {
  const merged: Rules = { ...base, workingHours: { ...base.workingHours }, workingDays: [...base.workingDays] };
  if (changes === null || typeof changes !== "object") return merged;
  const source = changes as Record<string, unknown>;
  const target = merged as Record<string, unknown>;
  for (const key of Object.keys(DEFAULT_RULES)) {
    if (source[key] !== undefined) target[key] = source[key];
  }
  if (Array.isArray(merged.workingDays)) {
    merged.workingDays = [...merged.workingDays].sort((a, b) => a - b);
  }
  return merged;
}

/** The first thing wrong with a complete set of rules, or null when they are all sound. */
export function validateRules(rules: Rules): RulesRejection | null {
  if (
    typeof rules.immediateStealBack !== "boolean" ||
    typeof rules.repeatStealFromSamePerson !== "boolean" ||
    typeof rules.earlyLocking !== "boolean"
  ) {
    return "invalid-rules";
  }
  if (!isInteger(rules.stealLimit, MIN_STEAL_LIMIT, MAX_STEAL_LIMIT)) return "invalid-steal-limit";
  if (rules.maxStealsPerChain !== null && !isInteger(rules.maxStealsPerChain, 1, Number.MAX_SAFE_INTEGER)) {
    return "invalid-max-steals-per-chain";
  }
  if (!isInteger(rules.finalSwapPercent, 0, 100)) return "invalid-final-swap-percent";
  if (!isTimezone(rules.timezone)) return "invalid-timezone";

  const days = rules.workingDays;
  if (!Array.isArray(days) || days.length === 0 || days.some((d) => !isInteger(d, 0, 6)) || new Set(days).size !== days.length) {
    return "invalid-working-days";
  }

  const hours = rules.workingHours as Partial<Rules["workingHours"]> | null;
  if (!hours || !isTimeOfDay(hours.start) || !isTimeOfDay(hours.end) || hours.start >= hours.end) {
    return "invalid-working-hours";
  }
  // The reminder is a morning message sent before the work day begins.
  if (!isTimeOfDay(rules.reminderTime) || rules.reminderTime >= hours.start) return "invalid-reminder-time";

  if (!isInteger(rules.deadlineWorkingDays, 1, MAX_DEADLINE_WORKING_DAYS)) return "invalid-deadline-length";
  return null;
}

function rulesEqual(a: Rules, b: Rules): boolean {
  const canonical = (r: Rules) =>
    JSON.stringify([
      r.stealLimit,
      r.immediateStealBack,
      r.repeatStealFromSamePerson,
      r.maxStealsPerChain,
      r.earlyLocking,
      r.finalSwapPercent,
      r.timezone,
      r.workingDays,
      r.workingHours.start,
      r.workingHours.end,
      r.reminderTime,
      r.deadlineWorkingDays,
    ]);
  return canonical(a) === canonical(b);
}

/**
 * The rules that govern a command decided when the board stood at `boardVersion`.
 * A rule change applies only to commands decided after it, so earlier events keep the
 * rules they were played under.
 */
export function rulesInForce(board: Board, boardVersion: number): Rules {
  let found: Rules | undefined;
  for (const entry of board.ruleVersions) {
    if (entry.effectiveFromVersion <= boardVersion) found = entry.rules;
  }
  return found ?? board.ruleVersions[0]?.rules ?? DEFAULT_RULES;
}

// --- The seeded shuffle -----------------------------------------------------

/** Turns the seed text into a 32-bit number (the xmur3 string hash). */
function hashSeed(seed: string): number {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return (h ^ (h >>> 16)) >>> 0;
}

/** A small seeded random number generator (mulberry32): the same start gives the same numbers in [0, 1). */
function seededRandom(start: number): () => number {
  let a = start;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A Fisher-Yates shuffle driven only by the seed. The seed is shown to everyone, so this must never change:
 * a different algorithm would give a different order for a seed that people have already seen.
 */
export function shuffleWithSeed<T>(items: readonly T[], seed: string): T[] {
  const result = [...items];
  const next = seededRandom(hashSeed(seed));
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [result[i], result[j]] = [result[j]!, result[i]!];
  }
  return result;
}

// --- Board ------------------------------------------------------------------

/** What changes whenever the action passes to someone: their clock starts under the rules now in force. */
function newTurn(board: Board, memberId: string, at: string) {
  return { turnHolder: memberId, turnVersion: board.version + 1, turnStartedAt: at, turnRules: board.rules, reminded: false, doubleMissed: false };
}

/**
 * A regular turn: the player leaves the turn order's waiting list. A new chain begins, unless a push or a move handed
 * on a turn before anyone opened a gift: then the chain's steals still count.
 */
function regularTurn(board: Board, memberId: string, at: string) {
  return { ...newTurn(board, memberId, at), waiting: board.waiting.filter((id) => id !== memberId), chain: { startedBy: memberId, steals: board.chain?.steals ?? [] } };
}

function without(record: Record<string, number>, key: string): Record<string, number> {
  const { [key]: _, ...rest } = record;
  return rest;
}

/** The event that gives `next` a regular turn, where `waiting` is everyone still to play, `next` included. */
function turnStart(waiting: readonly string[], next: string, at: string): GameEvent {
  const last = waiting.every((id) => id === next);
  return { type: last ? "LastRegularTurnStarted" : "TurnStarted", memberId: next, at };
}

export function deriveBoard(history: readonly GameEvent[]): Board {
  let board: Board = {
    created: false,
    name: null,
    version: 0,
    helpers: [],
    gifts: [],
    draw: null,
    turnHolder: null,
    waiting: [],
    turnVersion: null,
    turnRules: null,
    reminded: false,
    doubleMissed: false,
    misses: {},
    pendingPick: null,
    chain: null,
    lastStolenFrom: {},
    turnStartedAt: null,
    turnClockRunning: false,
    rules: DEFAULT_RULES,
    ruleVersion: 0,
    ruleVersions: [],
    finalSwapFrozen: false,
    removedPlayers: [],
    lastStep: null,
  };
  // Each step keeps the board as it stood just before it, so undo can put the game back exactly.
  const steps: Step[] = [];
  for (const event of history) {
    const version = board.version + 1;
    const stepStart = stepOf(event);
    if (stepStart) {
      steps.push({
        ...stepStart,
        at: event.at,
        before: board,
        ...(event.type === "PickConfirmed" ? { giftNumber: event.giftNumber, photoToFollow: event.photoKey === null } : {}),
      });
    }
    switch (event.type) {
      case "GameCreated":
        board = {
          ...board,
          created: true,
          name: event.name,
          rules: event.rules,
          ruleVersion: 1,
          ruleVersions: [{ version: 1, rules: event.rules, effectiveFromVersion: version }],
        };
        break;
      case "RulesChanged":
        board = {
          ...board,
          rules: event.rules,
          ruleVersion: event.ruleVersion,
          ruleVersions: [
            ...board.ruleVersions,
            { version: event.ruleVersion, rules: event.rules, effectiveFromVersion: version },
          ],
        };
        break;
      case "HelperAppointed":
        board = { ...board, helpers: [...board.helpers, event.memberId] };
        break;
      case "GiftRegistered":
        board = {
          ...board,
          gifts: [
            ...board.gifts,
            { number: event.number, label: event.label, altText: event.altText, opened: false, holder: null, stealCount: 0, locked: false, photoToFollow: false },
          ],
        };
        break;
      case "GiftAltTextChanged":
        board = {
          ...board,
          gifts: board.gifts.map((g) => (g.number === event.number ? { ...g, altText: event.altText } : g)),
        };
        break;
      case "DrawRun":
        board = { ...board, draw: { seed: event.seed, order: event.order, overridden: event.overridden }, waiting: event.order };
        break;
      case "GiftPicked":
        board = {
          ...board,
          pendingPick: { memberId: event.memberId, giftNumber: event.giftNumber },
          doubleMissed: false,
          misses: without(board.misses, event.memberId),
        };
        break;
      case "PickConfirmed":
        board = {
          ...board,
          pendingPick: null,
          // Opening a gift ends the chain.
          chain: null,
          gifts: board.gifts.map((g) => (g.number === event.giftNumber ? { ...g, opened: true, holder: event.memberId, photoToFollow: event.photoKey === null } : g)),
        };
        break;
      case "GiftStolen": {
        const steal: Steal = { memberId: event.memberId, fromMemberId: event.fromMemberId, giftNumber: event.giftNumber };
        board = {
          ...board,
          gifts: board.gifts.map((g) =>
            g.number === event.giftNumber ? { ...g, holder: event.memberId, stealCount: g.stealCount + 1, locked: event.locked } : g,
          ),
          chain: { startedBy: board.chain?.startedBy ?? event.memberId, steals: [...(board.chain?.steals ?? []), steal] },
          lastStolenFrom: { ...board.lastStolenFrom, [event.memberId]: event.fromMemberId },
          misses: without(board.misses, event.memberId),
          ...newTurn(board, event.fromMemberId, event.at),
        };
        break;
      }
      case "GiftHolderSet":
        board = {
          ...board,
          gifts: board.gifts.map((g) =>
            g.number === event.giftNumber
              ? { ...g, holder: event.memberId, opened: g.opened || event.memberId !== null, photoToFollow: !g.opened && event.memberId !== null ? true : g.photoToFollow }
              : g,
          ),
        };
        break;
      case "GiftLockSet":
        board = { ...board, gifts: board.gifts.map((g) => (g.number === event.giftNumber ? { ...g, locked: event.locked } : g)) };
        break;
      case "TurnSet":
        board = { ...board, waiting: event.waiting };
        break;
      case "PlayerAdded":
        board = {
          ...board,
          waiting: event.waiting,
          removedPlayers: board.removedPlayers.filter((id) => id !== event.memberId),
          draw: board.draw && !board.draw.order.includes(event.memberId) ? { ...board.draw, order: [...board.draw.order, event.memberId] } : board.draw,
        };
        break;
      case "PlayerRemoved":
        board = {
          ...board,
          waiting: board.waiting.filter((id) => id !== event.memberId),
          removedPlayers: [...board.removedPlayers, event.memberId],
          misses: without(board.misses, event.memberId),
          // Nobody can be "the last person they stole from" once one of the two has left.
          lastStolenFrom: Object.fromEntries(
            Object.entries(board.lastStolenFrom).filter(([thief, victim]) => thief !== event.memberId && victim !== event.memberId),
          ),
          // Their pending pick goes with them; the gift they picked stays wrapped.
          pendingPick: board.pendingPick?.memberId === event.memberId ? null : board.pendingPick,
          gifts: board.gifts.map((g) => (g.holder === event.memberId ? { ...g, holder: null } : g)),
        };
        break;
      case "FreeGiftTaken":
        board = {
          ...board,
          // Taking a gift ends the chain, as opening one does.
          chain: null,
          doubleMissed: false,
          misses: without(board.misses, event.memberId),
          gifts: board.gifts.map((g) => (g.number === event.giftNumber ? { ...g, holder: event.memberId } : g)),
        };
        break;
      case "ReminderDue":
        board = { ...board, reminded: true };
        break;
      case "TurnPushed":
        board = {
          ...board,
          waiting: [...board.waiting, event.memberId],
          misses: { ...board.misses, [event.memberId]: (board.misses[event.memberId] ?? 0) + 1 },
        };
        break;
      case "TurnDoubleMissed":
        board = { ...board, doubleMissed: true };
        break;
      case "TurnMoved":
        board = { ...board, waiting: event.waiting };
        break;
      case "TurnStarted":
        board = { ...board, ...regularTurn(board, event.memberId, event.at) };
        break;
      case "RegularTurnsEnded":
        board = { ...board, turnHolder: null, turnVersion: null, turnStartedAt: null, turnRules: null, reminded: false, doubleMissed: false, chain: null };
        break;
      case "LastRegularTurnStarted":
        board = { ...board, ...regularTurn(board, event.memberId, event.at), finalSwapFrozen: true };
        break;
      case "StepUndone": {
        const undone = steps.pop();
        if (undone) board = restoreStep({ ...board, version }, undone, event.at);
        break;
      }
    }
    const last = steps.at(-1);
    board = {
      ...board,
      version,
      turnClockRunning: board.turnHolder !== null && board.pendingPick === null,
      lastStep: last ? { kind: last.kind, at: last.at, hostOnly: last.hostOnly } : null,
    };
  }
  return board;
}

type Step = LastStep & { before: Board; giftNumber?: number; photoToFollow?: boolean };

/** Whether an event begins a step, and of what kind. The turn start that follows belongs to the same step. */
function stepOf(event: GameEvent): { kind: StepKind; hostOnly: boolean } | null {
  switch (event.type) {
    case "GiftPicked":
      return { kind: "pick", hostOnly: false };
    case "PickConfirmed":
      return { kind: "confirm", hostOnly: false };
    case "GiftStolen":
      return { kind: "steal", hostOnly: false };
    case "FreeGiftTaken":
      return { kind: "free-pick", hostOnly: false };
    case "TurnPushed":
      return { kind: "push", hostOnly: false };
    case "TurnMoved":
      return { kind: "move", hostOnly: true };
    case "GiftHolderSet":
      return { kind: "set-holder", hostOnly: true };
    case "GiftLockSet":
      return { kind: "set-lock", hostOnly: true };
    case "TurnSet":
      return { kind: "set-turn", hostOnly: true };
    case "PlayerAdded":
      return { kind: "add-player", hostOnly: true };
    case "PlayerRemoved":
      return { kind: "remove-player", hostOnly: true };
    default:
      return null;
  }
}

/**
 * Puts the game back as it stood before a step. Only what the steps change is restored (who holds and has opened each
 * gift, the turn and its order); the rules, the helpers and every gift registered or described since stay as they are.
 *
 * An undone open is not a plain restore: the gift has been unwrapped and cannot be wrapped again, so it stays opened
 * but belongs to nobody, and its picker is up again to choose afresh. Whoever's turn comes back to them gets a full,
 * fresh deadline from now, since the time the undone step took was not theirs to lose.
 */
function restoreStep(board: Board, step: Step, at: string): Board {
  const { before } = step;
  // A gift that has been unwrapped stays revealed whatever step is taken back, and a photo that arrived since stays.
  // The one exception is the host saying who holds a wrapped gift: that edit is what revealed it, so undoing it wraps it.
  const unwraps = step.kind === "set-holder";
  let restored: Board = {
    ...board,
    gifts: board.gifts.map((gift) => {
      const was = before.gifts.find((g) => g.number === gift.number);
      if (!was) return gift;
      return {
        ...gift,
        opened: unwraps ? was.opened : gift.opened || was.opened,
        photoToFollow: unwraps ? was.photoToFollow : gift.photoToFollow,
        holder: was.holder,
        stealCount: was.stealCount,
        locked: was.locked,
      };
    }),
  };
  // Editing a gift's holder or lock leaves the turn alone, so nothing about the turn is put back: a reminder sent or a
  // deadline missed since then stands.
  if (step.kind === "set-holder" || step.kind === "set-lock") return restored;
  restored = {
    ...restored,
    draw: before.draw,
    waiting: before.waiting,
    removedPlayers: before.removedPlayers,
    turnHolder: before.turnHolder,
    turnRules: before.turnRules,
    turnVersion: before.turnVersion,
    turnStartedAt: before.turnStartedAt,
    reminded: before.reminded,
    doubleMissed: before.doubleMissed,
    misses: before.misses,
    pendingPick: before.pendingPick,
    chain: before.chain,
    lastStolenFrom: before.lastStolenFrom,
    finalSwapFrozen: before.finalSwapFrozen,
  };
  if (step.kind === "confirm") {
    restored = {
      ...restored,
      pendingPick: null,
      gifts: restored.gifts.map((g) => (g.number === step.giftNumber ? { ...g, opened: true, holder: null, photoToFollow: step.photoToFollow ?? false } : g)),
    };
  }
  const turnChanged =
    restored.turnHolder !== board.turnHolder ||
    restored.turnVersion !== board.turnVersion ||
    (restored.pendingPick === null) !== (board.pendingPick === null);
  // A double-missed turn waits on the host and has no clock to restart.
  if (turnChanged && restored.turnHolder !== null && !restored.doubleMissed) {
    restored = { ...restored, ...newTurn(restored, restored.turnHolder, at) };
  }
  return restored;
}

/**
 * Every registered gift with the facts the board leaves out: who brought it and where its photo is stored.
 * For server code only; never send this to a player.
 */
export function registeredGifts(history: readonly GameEvent[]): RegisteredGift[] {
  const gifts = new Map<number, RegisteredGift>();
  for (const event of history) {
    if (event.type === "GiftRegistered") {
      gifts.set(event.number, {
        number: event.number,
        label: event.label,
        altText: event.altText,
        broughtBy: event.broughtBy,
        photoKey: event.photoKey,
      });
    } else if (event.type === "GiftAltTextChanged") {
      const gift = gifts.get(event.number);
      if (gift) gifts.set(event.number, { ...gift, altText: event.altText });
    }
  }
  return [...gifts.values()];
}

/**
 * Where the photo of each opened gift is stored, by gift number. A gift opened with a placeholder has none yet.
 * For server code only: the board players see never carries a storage key.
 */
export function openedGiftPhotos(history: readonly GameEvent[]): Map<number, string> {
  const photos = new Map<number, string>();
  for (const event of history) {
    if (event.type === "PickConfirmed" && event.photoKey !== null) photos.set(event.giftNumber, event.photoKey);
  }
  return photos;
}

/**
 * Why the turn holder may not steal this opened gift, which someone else holds, under the rules in force now; null when
 * they may. Earlier steals are facts these rules are checked against; a lock is only ever what a steal recorded.
 */
export function stealBlock(board: Board, gift: BoardGift): StealBlock | null {
  const thief = board.turnHolder;
  if (gift.locked) return "gift-locked";
  const steals = board.chain?.steals ?? [];
  const last = steals.at(-1);
  const takingBack = last?.fromMemberId === thief && last?.giftNumber === gift.number;
  if (takingBack && !board.rules.immediateStealBack) return "steal-back-not-allowed";
  if (thief && gift.holder === board.lastStolenFrom[thief] && !board.rules.repeatStealFromSamePerson) return "repeat-steal-not-allowed";
  if (board.rules.maxStealsPerChain !== null && steals.length >= board.rules.maxStealsPerChain) return "chain-limit-reached";
  return null;
}

/** Whether this member takes turns in the game now: drawn in, and not since removed. */
function isPlayer(board: Board, memberId: string): boolean {
  return (board.draw?.order.includes(memberId) ?? false) && !board.removedPlayers.includes(memberId);
}

/** Whether the actor may issue this kind of command against this board. */
export function checkPermission(actor: Actor, type: CommandType, board: Board): "not-permitted" | "self-oversight" | null {
  const rule = PERMISSIONS[type];
  if (!rule.roles[actor.role]) return "not-permitted";
  if (rule.oversight && board.turnHolder === actor.memberId) return "self-oversight";
  return null;
}

export function decide({ history, command, version, actor, now }: DecideInput): Decision {
  const board = deriveBoard(history);

  const denied = checkPermission(actor, command.type, board);
  if (denied) return { ok: false, reason: denied };

  if (version !== board.version) return { ok: false, reason: "stale-version", board };

  const at = now.toISOString();
  switch (command.type) {
    case "CreateGame": {
      if (board.created) return { ok: false, reason: "already-created" };
      const name = command.name.trim();
      if (name === "") return { ok: false, reason: "name-required" };
      if (name.length > MAX_NAME_LENGTH) return { ok: false, reason: "name-too-long" };
      if (hasUnknownRule(command.rules)) return { ok: false, reason: "unknown-rule" };
      const rules = mergeRules(DEFAULT_RULES, command.rules);
      const problem = validateRules(rules);
      if (problem) return { ok: false, reason: problem };
      return { ok: true, events: [{ type: "GameCreated", name, at, rules }] };
    }
    case "UpdateRules": {
      if (!board.created) return { ok: false, reason: "game-not-created" };
      if (hasUnknownRule(command.changes)) return { ok: false, reason: "unknown-rule" };
      const rules = mergeRules(board.rules, command.changes);
      const problem = validateRules(rules);
      if (problem) return { ok: false, reason: problem };
      if (rulesEqual(rules, board.rules)) return { ok: false, reason: "no-changes" };
      if (board.finalSwapFrozen && rules.finalSwapPercent !== board.rules.finalSwapPercent) {
        return { ok: false, reason: "final-swap-frozen" };
      }
      return { ok: true, events: [{ type: "RulesChanged", ruleVersion: board.ruleVersion + 1, rules, at }] };
    }
    case "AppointHelper": {
      if (!board.created) return { ok: false, reason: "game-not-created" };
      const memberId = command.memberId.trim();
      if (memberId === "") return { ok: false, reason: "member-required" };
      if (board.helpers.includes(memberId)) return { ok: false, reason: "already-helper" };
      return { ok: true, events: [{ type: "HelperAppointed", memberId, at }] };
    }
    case "RegisterGift": {
      if (!board.created) return { ok: false, reason: "game-not-created" };
      const broughtBy = command.broughtBy.trim();
      if (broughtBy === "") return { ok: false, reason: "member-required" };
      if (command.photoKey.trim() === "") return { ok: false, reason: "photo-required" };
      const altText = (command.altText ?? "").trim();
      if ([...altText].length > MAX_ALT_TEXT_LENGTH) return { ok: false, reason: "alt-text-too-long" };
      const number = board.gifts.length + 1;
      return {
        ok: true,
        events: [{ type: "GiftRegistered", number, label: `Gift ${number}`, broughtBy, photoKey: command.photoKey, altText, at }],
      };
    }
    case "SetGiftAltText": {
      if (!board.created) return { ok: false, reason: "game-not-created" };
      const gift = board.gifts.find((g) => g.number === command.giftNumber);
      if (!gift) return { ok: false, reason: "unknown-gift" };
      const altText = command.altText.trim();
      if ([...altText].length > MAX_ALT_TEXT_LENGTH) return { ok: false, reason: "alt-text-too-long" };
      if (altText === gift.altText) return { ok: false, reason: "no-changes" };
      return { ok: true, events: [{ type: "GiftAltTextChanged", number: gift.number, altText, at }] };
    }
    case "RunDraw": {
      if (!board.created) return { ok: false, reason: "game-not-created" };
      const seed = command.seed.trim();
      if (seed === "") return { ok: false, reason: "seed-required" };
      if ([...seed].length > MAX_SEED_LENGTH) return { ok: false, reason: "seed-too-long" };
      if (command.players.length === 0) return { ok: false, reason: "no-players" };
      if (new Set(command.players).size !== command.players.length) return { ok: false, reason: "duplicate-players" };
      if (board.draw) return { ok: false, reason: "already-drawn" };

      // Spare gifts are fine. Fewer gifts than players needs the host's say-so, and only then is it recorded as an override.
      const fewerGiftsThanPlayers = board.gifts.length < command.players.length;
      if (fewerGiftsThanPlayers && !command.overrideShortGifts) return { ok: false, reason: "fewer-gifts-than-players" };

      const order = shuffleWithSeed([...command.players].sort(), seed);
      return {
        ok: true,
        events: [
          { type: "DrawRun", seed, order, overridden: fewerGiftsThanPlayers, at },
          { type: "TurnStarted", memberId: order[0]!, at },
        ],
      };
    }
    case "PickGift": {
      if (board.turnHolder !== actor.memberId) return { ok: false, reason: "not-your-turn" };
      if (board.pendingPick) return { ok: false, reason: "pick-already-pending" };
      const gift = board.gifts.find((g) => g.number === command.giftNumber);
      if (!gift) return { ok: false, reason: "unknown-gift" };
      if (gift.opened) return { ok: false, reason: "gift-already-opened" };
      return { ok: true, events: [{ type: "GiftPicked", memberId: actor.memberId, giftNumber: command.giftNumber, at }] };
    }
    case "StealGift": {
      if (board.turnHolder !== actor.memberId) return { ok: false, reason: "not-your-turn" };
      if (board.pendingPick) return { ok: false, reason: "pick-already-pending" };
      const gift = board.gifts.find((g) => g.number === command.giftNumber);
      if (!gift) return { ok: false, reason: "unknown-gift" };
      if (!gift.opened) return { ok: false, reason: "gift-not-opened" };
      if (gift.holder === null) return { ok: false, reason: "gift-unowned" };
      if (gift.holder === actor.memberId) return { ok: false, reason: "own-gift" };
      const blocked = stealBlock(board, gift);
      if (blocked) return { ok: false, reason: blocked };
      const locked = gift.stealCount + 1 >= board.rules.stealLimit;
      return {
        ok: true,
        events: [{ type: "GiftStolen", memberId: actor.memberId, fromMemberId: gift.holder, giftNumber: gift.number, locked, at }],
      };
    }
    case "TakeFreeGift": {
      if (board.turnHolder !== actor.memberId) return { ok: false, reason: "not-your-turn" };
      if (board.pendingPick) return { ok: false, reason: "pick-already-pending" };
      const gift = board.gifts.find((g) => g.number === command.giftNumber);
      if (!gift) return { ok: false, reason: "unknown-gift" };
      if (!gift.opened) return { ok: false, reason: "gift-not-opened" };
      if (gift.holder !== null) return { ok: false, reason: "gift-not-free" };
      // The next turn starts here, as at a confirmation: the order resumes after whoever began this turn.
      const next = board.waiting[0];
      return {
        ok: true,
        events: [{ type: "FreeGiftTaken", memberId: actor.memberId, giftNumber: gift.number, at }, next === undefined ? { type: "RegularTurnsEnded", at } : turnStart(board.waiting, next, at)],
      };
    }
    case "PickForPlayer": {
      const memberId = board.turnHolder;
      if (!memberId || !board.doubleMissed) return { ok: false, reason: "not-double-missed" };
      const unopened = board.gifts.filter((g) => !g.opened);
      let gift: BoardGift | undefined;
      let seed: string | null = null;
      if ("seed" in command.choice) {
        seed = command.choice.seed.trim();
        if (seed === "") return { ok: false, reason: "seed-required" };
        gift = shuffleWithSeed(unopened, seed)[0];
        if (!gift) return { ok: false, reason: "no-unopened-gifts" };
      } else {
        const { giftNumber } = command.choice;
        gift = board.gifts.find((g) => g.number === giftNumber);
        if (!gift) return { ok: false, reason: "unknown-gift" };
        if (gift.opened) return { ok: false, reason: "gift-already-opened" };
      }
      return { ok: true, events: [{ type: "GiftPicked", memberId, giftNumber: gift.number, byHost: { seed }, at }] };
    }
    case "MoveTurn": {
      const holder = board.turnHolder;
      if (!holder) return { ok: false, reason: "not-in-turn-order" };
      const line = [holder, ...board.waiting.filter((id) => id !== holder)];
      const from = line.indexOf(command.memberId);
      if (from === -1) return { ok: false, reason: "not-in-turn-order" };
      if (!isInteger(command.position, 0, line.length - 1)) return { ok: false, reason: "invalid-position" };
      if (command.position === from) return { ok: false, reason: "no-changes" };
      // A pending pick belongs to whoever is up, so the front of the line cannot change until it is confirmed.
      if (board.pendingPick && (from === 0 || command.position === 0)) return { ok: false, reason: "pick-already-pending" };
      line.splice(from, 1);
      line.splice(command.position, 0, command.memberId);
      const [next, ...waiting] = line as [string, ...string[]];
      if (next === holder) return { ok: true, events: [{ type: "TurnMoved", memberId: command.memberId, waiting, at }] };
      // The new holder stays in the waiting list until their turn-start event takes them out of it.
      return { ok: true, events: [{ type: "TurnMoved", memberId: command.memberId, waiting: line, at }, turnStart(line, next, at)] };
    }
    case "SetGiftHolder": {
      if (!board.draw) return { ok: false, reason: "not-drawn" };
      const gift = board.gifts.find((g) => g.number === command.giftNumber);
      if (!gift) return { ok: false, reason: "unknown-gift" };
      const memberId = command.memberId;
      if (memberId !== null && !isPlayer(board, memberId)) return { ok: false, reason: "not-a-player" };
      if (board.pendingPick?.giftNumber === gift.number) return { ok: false, reason: "pick-already-pending" };
      if (memberId === gift.holder) return { ok: false, reason: "no-changes" };
      if (memberId !== null && board.gifts.some((g) => g.holder === memberId && g.number !== gift.number)) {
        return { ok: false, reason: "member-already-holds-gift" };
      }
      return { ok: true, events: [{ type: "GiftHolderSet", giftNumber: gift.number, memberId, fromMemberId: gift.holder, at }] };
    }
    case "SetGiftLock": {
      if (!board.draw) return { ok: false, reason: "not-drawn" };
      const gift = board.gifts.find((g) => g.number === command.giftNumber);
      if (!gift) return { ok: false, reason: "unknown-gift" };
      if (!gift.opened) return { ok: false, reason: "gift-not-opened" };
      if (gift.locked === command.locked) return { ok: false, reason: "no-changes" };
      return { ok: true, events: [{ type: "GiftLockSet", giftNumber: gift.number, locked: command.locked, at }] };
    }
    case "SetTurn": {
      if (!board.draw) return { ok: false, reason: "not-drawn" };
      const holder = board.turnHolder;
      if (!holder) return { ok: false, reason: "not-in-turn-order" };
      if (!isPlayer(board, command.memberId)) return { ok: false, reason: "not-a-player" };
      if (command.memberId === holder) return { ok: false, reason: "no-changes" };
      // A pending pick belongs to whoever is up: take it back first (undo) before handing the turn elsewhere.
      if (board.pendingPick) return { ok: false, reason: "pick-already-pending" };
      // Whoever was up has not lost their turn: they go next.
      const line = [command.memberId, holder, ...board.waiting.filter((id) => id !== command.memberId)];
      return { ok: true, events: [{ type: "TurnSet", memberId: command.memberId, waiting: line, at }, turnStart(line, command.memberId, at)] };
    }
    case "AddPlayer": {
      const memberId = command.memberId.trim();
      if (memberId === "") return { ok: false, reason: "member-required" };
      if (!board.draw) return { ok: false, reason: "not-drawn" };
      if (isPlayer(board, memberId)) return { ok: false, reason: "already-a-player" };
      if (!board.turnHolder) return { ok: false, reason: "no-turn-under-way" };
      const position = command.position ?? board.waiting.length;
      if (!isInteger(position, 0, board.waiting.length)) return { ok: false, reason: "invalid-position" };
      const waiting = [...board.waiting];
      waiting.splice(position, 0, memberId);
      return { ok: true, events: [{ type: "PlayerAdded", memberId, waiting, at }] };
    }
    case "RemovePlayer": {
      if (!board.draw) return { ok: false, reason: "not-drawn" };
      if (!isPlayer(board, command.memberId)) return { ok: false, reason: "not-a-player" };
      const events: GameEvent[] = [{ type: "PlayerRemoved", memberId: command.memberId, at }];
      if (board.turnHolder === command.memberId) {
        const next = board.waiting[0];
        events.push(next === undefined ? { type: "RegularTurnsEnded", at } : turnStart(board.waiting, next, at));
      }
      return { ok: true, events };
    }
    case "Undo": {
      const step = board.lastStep;
      if (!step) return { ok: false, reason: "nothing-to-undo" };
      if (actor.role === "helper") {
        if (step.hostOnly) return { ok: false, reason: "host-only-step" };
        if (new Date(step.at) < undoLimit(board.rules, now)) return { ok: false, reason: "undo-limit-reached" };
      }
      return { ok: true, events: [{ type: "StepUndone", kind: step.kind, undoneBy: actor.memberId, role: actor.role === "host" ? "host" : "helper", at }] };
    }
    case "ConfirmPick": {
      const pick = board.pendingPick;
      if (!pick) return { ok: false, reason: "no-pending-pick" };
      const events: GameEvent[] = [
        { type: "PickConfirmed", memberId: pick.memberId, giftNumber: pick.giftNumber, confirmedBy: actor.memberId, photoKey: command.photoKey, at },
      ];
      // The next turn starts here, at confirmation, and not when the pick was made. After a chain of steals the line is
      // untouched, so the order resumes after the player whose regular turn began it.
      const next = board.waiting[0];
      events.push(next === undefined ? { type: "RegularTurnsEnded", at } : turnStart(board.waiting, next, at));
      return { ok: true, events };
    }
  }
}

// --- The working-day clock --------------------------------------------------

/** The wall-clock reading of an instant in a timezone, held in the UTC fields of a Date. */
function toWallTime(instant: Date, timezone: string): Date {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  }).formatToParts(instant);
  const read = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === type)!.value);
  return new Date(Date.UTC(read("year"), read("month") - 1, read("day"), read("hour"), read("minute"), read("second")));
}

/** The instant at which a timezone's clocks show this wall time. */
function fromWallTime(wall: Date, timezone: string): Date {
  const offset = (instant: number) => toWallTime(new Date(instant), timezone).getTime() - instant;
  const first = wall.getTime() - offset(wall.getTime());
  return new Date(wall.getTime() - offset(first));
}

function atTimeOfDay(day: Date, time: TimeOfDay): Date {
  const [hours, minutes] = time.split(":").map(Number) as [number, number];
  return new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), hours, minutes));
}

function nextWorkingDay(day: Date, rules: Rules): Date {
  const next = new Date(day);
  do next.setUTCDate(next.getUTCDate() + 1);
  while (!rules.workingDays.includes(next.getUTCDay() as Weekday));
  return next;
}

/** The first working time at or after this wall time: itself when it falls within working hours. */
function workingTimeFrom(wall: Date, rules: Rules): Date {
  if (rules.workingDays.includes(wall.getUTCDay() as Weekday)) {
    if (wall < atTimeOfDay(wall, rules.workingHours.start)) return atTimeOfDay(wall, rules.workingHours.start);
    if (wall < atTimeOfDay(wall, rules.workingHours.end)) return wall;
  }
  return atTimeOfDay(nextWorkingDay(wall, rules), rules.workingHours.start);
}

/**
 * How far back a helper may undo: the start of today's working hours, in the game's timezone. Today is the calendar day
 * of `now`, working day or not, so before work begins (or on a day off) nothing is within a helper's reach.
 */
export function undoLimit(rules: Rules, now: Date): Date {
  return fromWallTime(atTimeOfDay(toWallTime(now, rules.timezone), rules.workingHours.start), rules.timezone);
}

export type TurnClock = { reminderAt: Date; deadline: Date };

/**
 * When the current turn's reminder and deadline fall, or null when no clock is running. The turn counts from the first
 * working time at or after it began. The deadline is the end of the work day the set number of working days after that
 * one, so it depends only on dates and never drifts with the minute a check happened to run; the reminder is on the first
 * working morning after the day it began counting.
 */
export function turnClock(board: Board): TurnClock | null {
  const rules = board.turnRules;
  if (!rules || !board.turnStartedAt || !board.turnClockRunning) return null;
  const start = workingTimeFrom(toWallTime(new Date(board.turnStartedAt), rules.timezone), rules);
  const reminderDay = nextWorkingDay(start, rules);
  let day = reminderDay;
  for (let i = 1; i < rules.deadlineWorkingDays; i++) day = nextWorkingDay(day, rules);
  return {
    reminderAt: fromWallTime(atTimeOfDay(reminderDay, rules.reminderTime), rules.timezone),
    deadline: fromWallTime(atTimeOfDay(day, rules.workingHours.end), rules.timezone),
  };
}

/**
 * What the clock has made due by `now`: a reminder, a push to the end of the order, or a second-miss flag. It needs no
 * actor or version, and is safe to run at any time and any number of times: once its events are in the history it
 * returns nothing for them again. However late it runs, it pushes at most one player, whose successor starts afresh.
 * `reminderLeadMs` lets a check that will not come round again for a day record a reminder slightly early; it never
 * brings a deadline forward.
 */
export function clockEvents(history: readonly GameEvent[], now: Date, { reminderLeadMs = 0 } = {}): GameEvent[] {
  const board = deriveBoard(history);
  const clock = turnClock(board);
  const memberId = board.turnHolder;
  if (!clock || !memberId || board.doubleMissed) return [];
  const at = now.toISOString();
  if (now >= clock.deadline) {
    if (board.misses[memberId]) return [{ type: "TurnDoubleMissed", memberId, at }];
    const line = [...board.waiting, memberId];
    return [{ type: "TurnPushed", memberId, at }, turnStart(line, line[0]!, at)];
  }
  if (now.getTime() >= clock.reminderAt.getTime() - reminderLeadMs && !board.reminded) return [{ type: "ReminderDue", memberId, at }];
  return [];
}
