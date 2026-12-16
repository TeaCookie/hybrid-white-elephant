import { and, eq, isNull } from "drizzle-orm";
import { decide, deriveBoard, undoLimit, type Actor, type GameEvent } from "@/engine";
import { games } from "@/db/schema";
import { checkClock, runClock } from "./clock";
import { dashboardFor } from "./dashboard";
import type { Deps } from "./deps";
import { displayNames } from "./draw";
import { staffAccess } from "./gifts";
import { appendEvents } from "./handlers";
import { json, readObject } from "./http";
import { sendEventEmails } from "./event-emails";
import { sendTurnEmails } from "./turn-emails";

/**
 * The host or a helper takes back the most recent step: one at a time, last first. A helper can go back only as far as
 * the start of today's working hours, and cannot undo the host's own edits; the host has no limit. The form carries the
 * game version they were looking at, and the latest dashboard comes back with the answer. Nothing in the log is removed:
 * the undo is a new entry.
 */
export async function undoStep(deps: Deps, request: Request, gameId: string): Promise<Response> {
  const staff = await staffAccess(deps, request, gameId, true);
  if (staff instanceof Response) return staff;
  const body = await readObject(request);
  if (!body) return json({ error: "invalid-json" }, 400);
  const version = body.version;
  if (typeof version !== "number" || !Number.isInteger(version) || version < 0) {
    return json({ error: "invalid-version" }, 400);
  }

  const outcome = await deps.db.transaction(async (tx) => {
    const [game] = await tx
      .select({ id: games.id })
      .from(games)
      .where(and(eq(games.id, gameId), isNull(games.endedAt)))
      .for("update");
    if (!game) return { kind: "not-found" } as const;

    const history = await runClock(tx, gameId, deps.now());
    const decision = decide({ history, command: { type: "Undo" }, version, actor: staff, now: deps.now() });
    const names = await displayNames(tx, gameId);
    if (!decision.ok) return { kind: "rejected", decision, names, history } as const;

    const saved = await appendEvents(tx, gameId, history, decision.events);
    return { kind: "saved", board: deriveBoard(saved), names, before: history, after: saved } as const;
  });

  if (outcome.kind === "not-found") return json({ error: "not-found" }, 404);
  // The turn may have come back to someone, who is owed their email; and even a refusal may have saved what the clock made due.
  await sendTurnEmails(deps, gameId);
  if (outcome.kind === "saved") await sendEventEmails(deps, gameId, outcome.before, outcome.after);
  const forHost = staff.role === "host";
  // The host acts through their seat, as on a poll: their place in a list is the seat's id, not the account's.
  const viewer = { memberId: forHost ? (staff.hostMemberId ?? staff.memberId) : staff.memberId, role: staff.role };
  if (outcome.kind === "rejected") {
    const { decision, names, history } = outcome;
    if (decision.reason === "stale-version") {
      return json({ error: decision.reason, dashboard: dashboardFor(deps, gameId, decision.board, history, names, viewer, forHost) }, 409);
    }
    return json({ error: decision.reason }, 422);
  }
  return json({ id: gameId, dashboard: dashboardFor(deps, gameId, outcome.board, outcome.after, outcome.names, viewer, forHost) });
}

/**
 * What undo would do for whoever asks, for the screen that shows the undo button and its limit: the step it would take
 * back, whether this person may, why not if they may not, and how far back a helper can go (the start of today's
 * working hours). Staff only.
 */
export async function getUndoStatus(deps: Deps, request: Request, gameId: string): Promise<Response> {
  const staff = await staffAccess(deps, request, gameId, true);
  if (staff instanceof Response) return staff;
  const history = await checkClock(deps, gameId);
  return json(undoStatus(history, staff, deps.now()), 200, { "cache-control": "no-store" });
}

/** Asks the engine, without saving anything, whether this actor could undo right now. */
function undoStatus(history: readonly GameEvent[], actor: Actor, now: Date) {
  const board = deriveBoard(history);
  const decision = decide({ history, command: { type: "Undo" }, version: board.version, actor, now });
  return {
    version: board.version,
    lastStep: board.lastStep,
    canUndo: decision.ok,
    ...(decision.ok ? {} : { reason: decision.reason }),
    helperLimit: undoLimit(board.rules, now).toISOString(),
  };
}
