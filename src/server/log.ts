import { eq } from "drizzle-orm";
import type { GameEvent, StepKind } from "@/engine";
import { games } from "@/db/schema";
import { accessTo } from "./gifts";
import type { Deps } from "./deps";
import { displayNames } from "./draw";
import { loadHistory } from "./handlers";
import { json } from "./http";

/** One line of a game's log, in plain language. `seq` is its place in the log, counting from 1. */
export type LogEntry = { seq: number; at: string; type: GameEvent["type"]; text: string };

const STEP_NAMES: Record<StepKind, string> = {
  pick: "a pick",
  confirm: "an open",
  steal: "a steal",
  "free-pick": "a free pick",
  push: "a push to the end of the line",
  move: "a move in the turn order",
  "set-holder": "a change of who holds a gift",
  "set-lock": "a change to a gift's lock",
  "set-turn": "a change of whose turn it is",
  "add-player": "a player being added",
  "remove-player": "a player being removed",
  swap: "a final swap",
  "swap-pass": "a passed final swap",
};

/**
 * The game's log as people read it: every pick, open, steal, push, undo and direct edit by the host, the players added or
 * removed and the gifts added after the draw. It is built from the event log alone, so nothing that happened can be left
 * out of it, and it never says who brought a gift or where a photo is kept. Reminders, alt text and the turn starts that
 * follow another entry are left out as noise. `hostId` is the host's account, which no seat carries a name for.
 */
export function buildLog(history: readonly GameEvent[], names: Map<string, string | null>, hostId: string): LogEntry[] {
  const labels = new Map<number, string>();
  const withdrawn = new Set<number>();
  let drawn = false;
  const who = (id: string) => (id === hostId ? "The host" : (names.get(id) ?? "A former player"));
  const label = (number: number) => labels.get(number) ?? `Gift ${number}`;
  const entries: LogEntry[] = [];

  history.forEach((event, index) => {
    let text: string | null = null;
    switch (event.type) {
      case "GameCreated":
        text = `The game "${event.name}" was created.`;
        break;
      case "RulesChanged":
        text = `The rules were changed (version ${event.ruleVersion}).`;
        break;
      case "HelperAppointed":
        text = `${who(event.memberId)} was appointed a helper.`;
        break;
      case "GiftRegistered":
        labels.set(event.number, event.label);
        text = drawn ? `${event.label} was added after the draw.` : `${event.label} was added.`;
        break;
      case "DrawRun":
        drawn = true;
        text = event.overridden ? "The draw was run, with fewer gifts than players." : "The draw was run.";
        break;
      case "GiftPicked":
        text = event.byHost
          ? `The host picked ${label(event.giftNumber)} for ${who(event.memberId)}.`
          : `${who(event.memberId)} picked ${label(event.giftNumber)}.`;
        break;
      case "PickConfirmed":
        text = `${who(event.confirmedBy)} opened ${label(event.giftNumber)} for ${who(event.memberId)}.`;
        break;
      case "GiftStolen":
        text = `${who(event.memberId)} stole ${label(event.giftNumber)} from ${who(event.fromMemberId)}.${event.locked ? " It is now locked." : ""}`;
        break;
      case "FreeGiftTaken":
        text = `${who(event.memberId)} took ${label(event.giftNumber)} as a free pick.`;
        break;
      case "TurnPushed":
        text = `${who(event.memberId)} missed their deadline and went to the end of the line.`;
        break;
      case "TurnDoubleMissed":
        text = `${who(event.memberId)} missed their deadline again. The host was told.`;
        break;
      case "TurnMoved":
        text = `The host moved ${who(event.memberId)} in the turn order.`;
        break;
      case "TurnSet":
        text = `The host set the turn to ${who(event.memberId)}.`;
        break;
      case "GiftHolderSet":
        text = `The host set ${label(event.giftNumber)}'s holder to ${event.memberId ? who(event.memberId) : "nobody"} (it was ${event.fromMemberId ? who(event.fromMemberId) : "nobody"}).`;
        break;
      case "GiftLockSet":
        text = `The host ${event.locked ? "locked" : "unlocked"} ${label(event.giftNumber)}.`;
        break;
      case "PlayerAdded":
        text = `The host added ${who(event.memberId)} to the game after the draw.`;
        break;
      case "PlayerRemoved":
        text = event.self ? `${who(event.memberId)} left the game.` : `The host removed ${who(event.memberId)} from the game.`;
        break;
      case "GiftWithdrawn":
        // Recorded again when a player the host removed later leaves; said once unless an undo came between.
        if (withdrawn.has(event.giftNumber)) break;
        withdrawn.add(event.giftNumber);
        text = `${label(event.giftNumber)} was withdrawn from the game.`;
        break;
      case "StepUndone":
        withdrawn.clear();
        text = `${event.role === "host" ? "The host" : `${who(event.undoneBy)} (helper)`} undid ${STEP_NAMES[event.kind]}.`;
        break;
      case "FinalSwapMade":
        text = `${who(event.memberId)} swapped ${label(event.ownGiftNumber)} for ${who(event.withMemberId)}'s ${label(event.giftNumber)} in the final swap.`;
        break;
      case "FinalSwapPassed":
        text = `${who(event.memberId)} passed on the final swap.`;
        break;
      case "UnclaimedGiftOpened":
        text = `${who(event.openedBy)} opened the unclaimed ${label(event.giftNumber)}.`;
        break;
      case "GameEnded":
        text = "The host ended the game.";
        break;
      case "RegularTurnsEnded":
        text = "All the regular turns are done.";
        break;
      default:
        break;
    }
    if (text !== null) entries.push({ seq: index + 1, at: event.at, type: event.type, text });
  });
  return entries;
}

/** The game's log, oldest first, for the host and every member of the game. */
export async function getLog(deps: Deps, request: Request, gameId: string): Promise<Response> {
  const access = await accessTo(deps, request, gameId, false);
  if (access instanceof Response) return access;
  const [history, names, [game]] = await Promise.all([
    loadHistory(deps.db, gameId),
    displayNames(deps.db, gameId),
    deps.db.select({ hostId: games.hostId }).from(games).where(eq(games.id, gameId)),
  ]);
  if (!game) return json({ error: "not-found" }, 404);
  return json({ entries: buildLog(history, names, game.hostId) }, 200, { "cache-control": "no-store" });
}
