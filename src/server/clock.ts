import { and, eq, isNull } from "drizzle-orm";
import { clockEvents, type GameEvent } from "@/engine";
import type { Db } from "@/db/client";
import { gameEvents, games } from "@/db/schema";
import { loadHistory } from "./handlers";

type Transaction = Parameters<Parameters<Db["transaction"]>[0]>[0];

/**
 * Saves whatever the working-day clock has made due and returns the history including it. The caller must hold the
 * lock on the game's row: that is what stops two checks at once from both applying the same push.
 */
export async function runClock(tx: Transaction, gameId: string, now: Date): Promise<GameEvent[]> {
  const history = await loadHistory(tx, gameId);
  const due = clockEvents(history, now);
  if (due.length === 0) return history;
  await tx.insert(gameEvents).values(due.map((event, index) => ({ gameId, seq: history.length + index + 1, type: event.type, payload: event })));
  return [...history, ...due];
}

/**
 * The lazy check for readers: the game's history, after applying anything now due. The game is locked only when there
 * is something to apply, so ordinary polls never wait on each other. An ended game's clock no longer runs.
 */
export async function checkClock(db: Db, gameId: string, now: Date): Promise<GameEvent[]> {
  const history = await loadHistory(db, gameId);
  if (clockEvents(history, now).length === 0) return history;
  return db.transaction(async (tx) => {
    const [game] = await tx
      .select({ id: games.id })
      .from(games)
      .where(and(eq(games.id, gameId), isNull(games.endedAt)))
      .for("update");
    return game ? runClock(tx, gameId, now) : history;
  });
}
