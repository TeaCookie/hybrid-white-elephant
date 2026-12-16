import { randomBytes } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { decide, deriveBoard, type Command } from "@/engine";
import type { Db } from "@/db/client";
import { games, members } from "@/db/schema";
import { runClock } from "./clock";
import { dashboardFor } from "./dashboard";
import type { Deps } from "./deps";
import { displayNames } from "./draw";
import { appendEvents } from "./handlers";
import { json, readObject, UUID } from "./http";
import { sendEventEmails } from "./event-emails";
import { sendTurnEmails } from "./turn-emails";

/**
 * The host picks a gift for a player who missed twice. The form is `{ version, giftNumber }` for a chosen gift or
 * `{ version, random: true }` for a random one. The pick is then pending until it is opened and confirmed.
 */
export function pickForPlayer(deps: Deps, hostId: string, gameId: string, request: Request): Promise<Response> {
  return hostTurnAction(deps, hostId, gameId, request, (body) => {
    const { giftNumber, random } = body;
    if (random === true && giftNumber === undefined) return { type: "PickForPlayer", choice: { seed: randomBytes(8).toString("hex") } };
    if (random === undefined && typeof giftNumber === "number" && Number.isInteger(giftNumber)) {
      return { type: "PickForPlayer", choice: { giftNumber } };
    }
    return "invalid-choice";
  });
}

/** The host moves a player within what is left of the turn order: `{ version, memberId, position }`, where position 0 is up now. */
export function moveTurn(deps: Deps, hostId: string, gameId: string, request: Request): Promise<Response> {
  return hostTurnAction(deps, hostId, gameId, request, ({ memberId, position }) => {
    if (typeof memberId !== "string") return "not-in-turn-order";
    if (typeof position !== "number") return "invalid-position";
    return { type: "MoveTurn", memberId, position };
  });
}

export type Transaction = Parameters<Parameters<Db["transaction"]>[0]>[0];

/**
 * One thing the host does to a game in progress: applies anything the clock has made due, decides, and saves. The body
 * carries the game version the host was looking at. `toCommand` turns the rest of the body into a command, or names why
 * it cannot. `check` looks at the database, with the game locked, for what the log alone cannot say (does this seat
 * exist?) and returns an error code to refuse with, or null. `onSaved` writes whatever else must change along with the log.
 */
export async function hostTurnAction(
  deps: Deps,
  hostId: string,
  gameId: string,
  request: Request,
  toCommand: (body: Record<string, unknown>) => Command | string,
  check?: (tx: Transaction, command: Command) => Promise<string | null>,
  onSaved?: (tx: Transaction) => Promise<unknown>,
): Promise<Response> {
  if (!UUID.test(gameId)) return json({ error: "not-found" }, 404);
  const body = await readObject(request);
  if (!body) return json({ error: "invalid-json" }, 400);
  const version = body.version;
  if (typeof version !== "number" || !Number.isInteger(version) || version < 0) {
    return json({ error: "invalid-version" }, 400);
  }
  const command = toCommand(body);

  const outcome = await deps.db.transaction(async (tx) => {
    const [game] = await tx
      .select({ id: games.id })
      .from(games)
      .where(and(eq(games.id, gameId), eq(games.hostId, hostId), isNull(games.endedAt)))
      .for("update");
    if (!game) return { kind: "not-found" } as const;
    if (typeof command === "string") return { kind: "invalid", error: command } as const;
    const problem = await check?.(tx, command);
    if (problem) return { kind: "invalid", error: problem } as const;

    const history = await runClock(tx, gameId, deps.now());
    const decision = decide({ history, command, version, actor: { memberId: hostId, role: "host" }, now: deps.now() });
    const names = await displayNames(tx, gameId);
    // The host acts through their seat, as on a poll: their place in a list is the seat's id, not the account's.
    const [hostSeat] = await tx.select({ id: members.id }).from(members).where(and(eq(members.gameId, gameId), eq(members.hostId, hostId)));
    const viewer = { memberId: hostSeat?.id ?? hostId, role: "host" };
    if (!decision.ok) return { kind: "rejected", decision, names, history, viewer } as const;

    const saved = await appendEvents(tx, gameId, history, decision.events);
    await onSaved?.(tx);
    return { kind: "saved", board: deriveBoard(saved), names, before: history, after: saved, viewer } as const;
  });

  if (outcome.kind === "not-found") return json({ error: "not-found" }, 404);
  // Even a refused action may have saved what the clock had made due.
  await sendTurnEmails(deps, gameId);
  if (outcome.kind === "saved") await sendEventEmails(deps, gameId, outcome.before, outcome.after);
  if (outcome.kind === "invalid") return json({ error: outcome.error }, 422);
  if (outcome.kind === "rejected") {
    const { decision, names, history, viewer } = outcome;
    if (decision.reason === "stale-version") {
      return json({ error: decision.reason, dashboard: dashboardFor(deps, gameId, decision.board, history, names, viewer, true) }, 409);
    }
    return json({ error: decision.reason }, 422);
  }
  return json({ id: gameId, dashboard: dashboardFor(deps, gameId, outcome.board, outcome.after, outcome.names, outcome.viewer, true) });
}
