import { and, asc, eq, isNull, lte } from "drizzle-orm";
import { deriveBoard } from "@/engine";
import { emailSends, gameEvents, games, members } from "@/db/schema";
import type { Deps } from "./deps";
import { describeError, loadHistory } from "./handlers";

/** How long after its end a game keeps its data. */
const KEEP_MS = 7 * 24 * 60 * 60 * 1000;

type PurgeDeps = Pick<Deps, "db" | "photos" | "now">;

/**
 * Deletes everything about a game except the host's stub (its name and end date). Deleting a member deletes their
 * invite links, sign-in codes and sessions with them; the event log holds the rule versions. Photos go first, so a
 * game is only marked purged once they are gone, and a failure is retried by the next run.
 */
async function purgeGame(deps: PurgeDeps, gameId: string): Promise<void> {
  await deps.photos.deleteGame(gameId);
  await deps.db.transaction(async (tx) => {
    // Locked and checked again, so a second run at the same moment cannot overwrite the name with nothing.
    const [game] = await tx
      .select({ id: games.id })
      .from(games)
      .where(and(eq(games.id, gameId), isNull(games.purgedAt)))
      .for("update");
    if (!game) return;
    const { name } = deriveBoard(await loadHistory(tx, gameId));
    await tx.delete(gameEvents).where(eq(gameEvents.gameId, gameId));
    await tx.delete(members).where(eq(members.gameId, gameId));
    await tx.delete(emailSends).where(eq(emailSends.gameId, gameId));
    await tx.update(games).set({ purgedAt: deps.now(), stubName: name, emailFlags: {} }).where(eq(games.id, gameId));
  });
}

/** Purges every game that ended at least 7 days ago. One game's failure does not stop the others; returns how many failed. */
export async function purgeEndedGames(deps: PurgeDeps): Promise<number> {
  const due = await deps.db
    .select({ id: games.id })
    .from(games)
    .where(and(lte(games.endedAt, new Date(deps.now().getTime() - KEEP_MS)), isNull(games.purgedAt)))
    .orderBy(asc(games.endedAt));
  let failed = 0;
  for (const { id } of due) {
    try {
      await purgeGame(deps, id);
    } catch (error) {
      console.error("purge: a game failed", describeError(error));
      failed++;
    }
  }
  return failed;
}
