import { timingSafeEqual } from "node:crypto";
import { and, asc, eq, isNull } from "drizzle-orm";
import { games } from "@/db/schema";
import { runClock } from "./clock";
import type { Deps } from "./deps";
import { describeError } from "./handlers";
import { json } from "./http";
import { sendTurnEmails } from "./turn-emails";

/**
 * How early the job may record a reminder. It runs once a day, at a time that can vary by an hour and that sits an hour
 * differently against local clocks across a daylight-saving change; without this, a run that came just before a game's
 * reminder time would next look after the deadline had passed.
 */
const REMINDER_LEAD_MS = 2 * 60 * 60 * 1000;

function authorised(secret: string | undefined, request: Request): boolean {
  if (!secret) return false;
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/**
 * The single daily scheduled job, which covers games nobody has looked at: for every active game it records the
 * reminder or sweeps the overdue turn, then sends what the current turn's holder is still owed. Running it again, or
 * twice at once, changes nothing more. One game's failure does not stop the others; any failure makes the answer a 500.
 */
export async function runDailyJob(deps: Deps, request: Request): Promise<Response> {
  if (!authorised(deps.cronSecret, request)) return json({ error: "not-authorised" }, 401);
  const active = await deps.db.select({ id: games.id }).from(games).where(isNull(games.endedAt)).orderBy(asc(games.createdAt));
  let failed = 0;
  for (const { id } of active) {
    try {
      await deps.db.transaction(async (tx) => {
        const [game] = await tx
          .select({ id: games.id })
          .from(games)
          .where(and(eq(games.id, id), isNull(games.endedAt)))
          .for("update");
        if (game) await runClock(tx, id, deps.now(), { reminderLeadMs: REMINDER_LEAD_MS });
      });
      if (!(await sendTurnEmails(deps, id))) failed++;
    } catch (error) {
      console.error("daily-job: a game failed", describeError(error));
      failed++;
    }
  }
  return json({ games: active.length, failed }, failed ? 500 : 200);
}
