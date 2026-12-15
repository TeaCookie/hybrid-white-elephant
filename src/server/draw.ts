import { randomBytes } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { decide, deriveBoard, drawBlock, registeredGifts, type GameEvent } from "@/engine";
import { gameEvents, games, members } from "@/db/schema";
import type { Deps } from "./deps";
import { loadHistory, rejection } from "./handlers";
import { json, readObject, UUID } from "./http";
import { sendTurnEmails } from "./turn-emails";

type Reader = Parameters<typeof loadHistory>[0];

/** One player's place in the draw order. Position 1 goes first; positions never change once the draw has run. */
export type DrawPosition = { position: number; memberId: string; displayName: string | null };

/** The display name of every seat in a game, by member id. A seat that has since been removed has no name. */
export async function displayNames(db: Reader, gameId: string): Promise<Map<string, string | null>> {
  const rows = await db.select({ id: members.id, displayName: members.displayName }).from(members).where(eq(members.gameId, gameId));
  return new Map(rows.map((row) => [row.id, row.displayName]));
}

/** The draw order with each player's position and name, for screens. Never carries an email address. */
export function drawPositions(order: readonly string[], names: Map<string, string | null>): DrawPosition[] {
  return order.map((memberId, index) => ({ position: index + 1, memberId, displayName: names.get(memberId) ?? null }));
}

/**
 * Who the draw would include now (`ready`: they play and have a display name, which for most means they took their
 * seat), and how many it would leave out only for want of a name (`unnamed`: they play and have taken their seat or
 * had a gift registered). The draw waits for the latter, since it cannot be run again to include them. A player the
 * host has removed keeps their seat but does not play.
 */
async function drawPlayers(db: Reader, gameId: string, history: GameEvent[]): Promise<{ ready: string[]; unnamed: number }> {
  const { removedPlayers } = deriveBoard(history);
  const bringers = new Set(registeredGifts(history).map((gift) => gift.broughtBy));
  const seats = (
    await db
      .select({ id: members.id, displayName: members.displayName, claimedAt: members.claimedAt })
      .from(members)
      .where(and(eq(members.gameId, gameId), eq(members.plays, true), isNull(members.removedAt)))
  ).filter((seat) => !removedPlayers.includes(seat.id));
  return {
    ready: seats.filter((seat) => seat.displayName !== null).map((seat) => seat.id),
    unnamed: seats.filter((seat) => seat.displayName === null && (seat.claimedAt !== null || bringers.has(seat.id))).length,
  };
}

/**
 * What the host's draw screen shows: how many players and gifts there are, why the draw is blocked if it is (the same
 * answer `runDraw` would give), the version to draw from, and the seed once it has run (when `players` is the number
 * who were drawn). `unnamed` comes with the "unnamed-players" block.
 */
export async function getDrawStatus(deps: Deps, hostId: string, gameId: string): Promise<Response> {
  if (!UUID.test(gameId)) return json({ error: "not-found" }, 404);
  const [game] = await deps.db
    .select({ id: games.id })
    .from(games)
    .where(and(eq(games.id, gameId), eq(games.hostId, hostId), isNull(games.endedAt)));
  if (!game) return json({ error: "not-found" }, 404);

  const history = await loadHistory(deps.db, gameId);
  const board = deriveBoard(history);
  const now = board.draw ? null : await drawPlayers(deps.db, gameId, history);
  const players = board.draw ? board.draw.order.length : now!.ready.length;
  const unnamed = now?.unnamed ?? 0;
  const blocked = board.draw ? null : unnamed > 0 ? ("unnamed-players" as const) : drawBlock(board, players);

  return json(
    {
      version: board.version,
      players,
      gifts: board.gifts.length,
      blocked,
      ...(unnamed > 0 ? { unnamed } : {}),
      seed: board.draw?.seed ?? null,
    },
    200,
    { "cache-control": "no-store" },
  );
}

/**
 * The host runs the draw: a shuffle of the players that sets the turn order, driven by a seed that is shown to
 * everyone. The players are the members who play and have chosen a display name; while anyone who plays is missing one
 * they should have (see `drawPlayers`), the draw is refused. The host may
 * supply the seed; otherwise one is made here. The draw is blocked when there are fewer gifts than players unless the
 * host knowingly overrides, and it can only run once, so the draw positions it records never change.
 */
export async function runDraw(deps: Deps, hostId: string, gameId: string, request: Request): Promise<Response> {
  if (!UUID.test(gameId)) return json({ error: "not-found" }, 404);
  const body = await readObject(request);
  if (!body) return json({ error: "invalid-json" }, 400);
  const version = body.version;
  if (typeof version !== "number" || !Number.isInteger(version) || version < 0) {
    return json({ error: "invalid-version" }, 400);
  }
  if (body.seed !== undefined && typeof body.seed !== "string") return json({ error: "invalid-seed" }, 422);
  const seed = body.seed ?? randomBytes(8).toString("hex");
  const overrideShortGifts = body.overrideShortGifts === true;

  const outcome = await deps.db.transaction(async (tx) => {
    // Locking the game's row makes the draw and anything else that changes the game take turns.
    const [game] = await tx
      .select({ id: games.id })
      .from(games)
      .where(and(eq(games.id, gameId), eq(games.hostId, hostId), isNull(games.endedAt)))
      .for("update");
    if (!game) return { kind: "not-found" } as const;

    const history = await loadHistory(tx, gameId);
    const { ready: players, unnamed } = await drawPlayers(tx, gameId, history);

    const decision = decide({
      history,
      command: { type: "RunDraw", seed, players, overrideShortGifts },
      version,
      actor: { memberId: hostId, role: "host" },
      now: deps.now(),
    });
    // Refusals about who is asking, or what they were looking at, come first: they say nothing about the players.
    const aboutPlayers = decision.ok || decision.reason === "no-players" || decision.reason === "fewer-gifts-than-players";
    if (aboutPlayers && unnamed > 0) return { kind: "unnamed", unnamed } as const;
    if (!decision.ok) {
      return { kind: "rejected", decision, gifts: deriveBoard(history).gifts.length, players: players.length } as const;
    }

    await tx.insert(gameEvents).values(
      decision.events.map((event, index) => ({ gameId, seq: history.length + index + 1, type: event.type, payload: event })),
    );
    return { kind: "drawn", board: deriveBoard([...history, ...decision.events]), names: await displayNames(tx, gameId) } as const;
  });

  if (outcome.kind === "not-found") return json({ error: "not-found" }, 404);
  if (outcome.kind === "unnamed") return json({ error: "unnamed-players", unnamed: outcome.unnamed }, 422);
  if (outcome.kind === "rejected") {
    const { decision } = outcome;
    // The screen that blocks the draw says how many gifts and players there are.
    if (decision.reason === "fewer-gifts-than-players") {
      return json({ error: decision.reason, gifts: outcome.gifts, players: outcome.players }, 422);
    }
    return rejection(decision);
  }

  await sendTurnEmails(deps, gameId);
  const { board, names } = outcome;
  const draw = board.draw;
  if (!draw) throw new Error("draw missing from its own history");
  return json({
    id: gameId,
    board,
    draw: { seed: draw.seed, overridden: draw.overridden, order: drawPositions(draw.order, names) },
  });
}
