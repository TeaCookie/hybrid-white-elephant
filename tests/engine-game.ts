import { decide, deriveBoard, DEFAULT_RULES, type Actor, type Command, type GameEvent } from "../src/engine";

// 2026-12-08 is a Tuesday; the default rules run 09:00 to 17:00, Monday to Friday, in UTC.
export const MORNING = "2026-12-08T10:00:00.000Z";

export const host: Actor = { memberId: "host-1", role: "host" };
export const helper: Actor = { memberId: "helper-1", role: "helper" };
export const ann: Actor = { memberId: "p-ann", role: "player" };
export const bo: Actor = { memberId: "p-bo", role: "player" };
export const cy: Actor = { memberId: "p-cy", role: "player" };

/** Three gifts, drawn in the order ann, bo, cy, with ann up and helper-1 appointed. */
export function drawnGame(): GameEvent[] {
  const gifts: GameEvent[] = [1, 2, 3].map((n) => ({
    type: "GiftRegistered",
    number: n,
    label: `Gift ${n}`,
    broughtBy: "p-ann",
    photoKey: `k${n}`,
    altText: "",
    at: MORNING,
  }));
  return [
    { type: "GameCreated", name: "Office exchange", at: MORNING, rules: DEFAULT_RULES },
    { type: "HelperAppointed", memberId: "helper-1", at: MORNING },
    ...gifts,
    { type: "DrawRun", seed: "s", order: ["p-ann", "p-bo", "p-cy"], overridden: false, at: MORNING },
    { type: "TurnStarted", memberId: "p-ann", at: MORNING },
  ];
}

/** Decides a command against the history as it stands and returns the history with the new events, or throws if refused. */
export function play(history: GameEvent[], command: Command, actor: Actor, at = MORNING): GameEvent[] {
  const decision = decide({ history, command, version: deriveBoard(history).version, actor, now: new Date(at) });
  if (!decision.ok) throw new Error(`refused: ${decision.reason}`);
  return [...history, ...decision.events];
}

/** The reason a command is refused against the history as it stands. */
export function refusal(history: GameEvent[], command: Command, actor: Actor, at = MORNING) {
  const decision = decide({ history, command, version: deriveBoard(history).version, actor, now: new Date(at) });
  if (decision.ok) throw new Error("expected a refusal");
  return decision.reason;
}

/** Ann picked gift 1 and it was opened and confirmed; bo is up. */
export function annHoldsGift1(): GameEvent[] {
  let h = drawnGame();
  h = play(h, { type: "PickGift", giftNumber: 1 }, ann);
  return play(h, { type: "ConfirmPick", photoKey: "opened-1" }, helper);
}

