import { and, eq, isNull } from "drizzle-orm";
import { clockEvents, type GameEvent } from "@/engine";
import type { Db } from "@/db/client";
import { games } from "@/db/schema";
import type { Deps } from "./deps";
import { appendEvents, loadHistory } from "./handlers";
import { sendTurnEmails } from "./turn-emails";

type Transaction = Parameters<Parameters<Db["transaction"]>[0]>[0];

/**
 * Saves whatever the working-day clock has made due and returns the history including it. The caller must hold the
 * lock on the game's row: that is what stops two checks at once from both applying the same push.
 */
export async function runClock(tx: Transaction, gameId: string, now: Date, options?: { reminderLeadMs?: number }): Promise<GameEvent[]> {
  const history = await loadHistory(tx, gameId);
  const due = clockEvents(history, now, options);
  if (due.length === 0) return history;
  return appendEvents(tx, gameId, history, due);
}

/** Locks an active game and runs its clock. Null when the game has ended or does not exist. */
export function runClockLocked(db: Db, gameId: string, now: Date, options?: { reminderLeadMs?: number }): Promise<GameEvent[] | null> {
  return db.transaction(async (tx) => {
    const [game] = await tx
      .select({ id: games.id })
      .from(games)
      .where(and(eq(games.id, gameId), isNull(games.endedAt)))
      .for("update");
    return game ? runClock(tx, gameId, now, options) : null;
  });
}

/**
 * The lazy check for readers: the game's history, after applying anything now due. The game is locked only when there
 * is something to apply, so ordinary polls never wait on each other. An ended game's clock no longer runs.
 */
export async function checkClock(deps: Deps, gameId: string): Promise<GameEvent[]> {
  const { db } = deps;
  const now = deps.now();
  const history = await loadHistory(db, gameId);
  if (clockEvents(history, now).length === 0) return history;
  const updated = (await runClockLocked(db, gameId, now)) ?? history;
  await sendTurnEmails(deps, gameId);
  return updated;
}
