import { and, eq, sql } from "drizzle-orm";
import { games, type EmailKind } from "@/db/schema";
import type { Deps } from "./deps";
import { EMAIL_DEFAULTS, emailEnabled } from "./email-policy";
import { json, readObject, UUID } from "./http";

const KINDS = Object.keys(EMAIL_DEFAULTS) as EmailKind[];

function view(stored: Record<string, boolean>) {
  return { flags: Object.fromEntries(KINDS.map((kind) => [kind, emailEnabled(stored, kind)])) };
}

const ownGame = (hostId: string, gameId: string) => and(eq(games.id, gameId), eq(games.hostId, hostId));

/** Which types of email the host's game sends. */
export async function getEmailFlags(deps: Deps, hostId: string, gameId: string): Promise<Response> {
  if (!UUID.test(gameId)) return json({ error: "not-found" }, 404);
  const [game] = await deps.db.select({ flags: games.emailFlags }).from(games).where(ownGame(hostId, gameId));
  return game ? json(view(game.flags)) : json({ error: "not-found" }, 404);
}

/** The host switches types of email on or off: `{ flags: { reminder: false } }`. Types not named are left as they were. */
export async function setEmailFlags(deps: Deps, hostId: string, gameId: string, request: Request): Promise<Response> {
  if (!UUID.test(gameId)) return json({ error: "not-found" }, 404);
  const body = await readObject(request);
  if (!body) return json({ error: "invalid-json" }, 400);
  const flags = body.flags;
  const entries = flags && typeof flags === "object" && !Array.isArray(flags) ? Object.entries(flags) : [];
  if (entries.length === 0 || entries.some(([kind, on]) => !KINDS.includes(kind as EmailKind) || typeof on !== "boolean")) {
    return json({ error: "invalid-flags" }, 422);
  }
  // Merged in one statement, so two changes made at once both survive.
  const [game] = await deps.db
    .update(games)
    .set({ emailFlags: sql`${games.emailFlags} || ${JSON.stringify(Object.fromEntries(entries))}::text::jsonb` })
    .where(ownGame(hostId, gameId))
    .returning({ flags: games.emailFlags });
  return game ? json(view(game.flags)) : json({ error: "not-found" }, 404);
}
