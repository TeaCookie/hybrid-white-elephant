import { and, eq, isNull } from "drizzle-orm";
import { games } from "@/db/schema";

/**
 * Matches this game when it belongs to this host and has not been purged. A purged game is only a stub in the host's
 * list; to everything else it looks the same as a game that does not exist.
 */
export function ownGame(hostId: string, gameId: string) {
  return and(eq(games.id, gameId), eq(games.hostId, hostId), isNull(games.purgedAt));
}
