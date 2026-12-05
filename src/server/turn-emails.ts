import { and, eq, isNull } from "drizzle-orm";
import { deriveBoard, turnClock, type Board } from "@/engine";
import { games, members } from "@/db/schema";
import type { Deps } from "./deps";
import { describeError, loadHistory } from "./handlers";
import { mayEmail, sendToMember } from "./member-mail";

/** "Wednesday 9 December at 17:00 (UTC)", read on the clocks of the game's timezone. */
function formatDeadline(instant: Date, timezone: string): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone,
    weekday: "long",
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(instant);
  const read = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)!.value;
  return `${read("weekday")} ${read("day")} ${read("month")} at ${read("hour")}:${read("minute")} (${timezone})`;
}

/**
 * Sends whichever emails the current turn still owes its holder: "it's your turn", and the reminder once the clock has
 * recorded it. It works from the saved log and each email is sent at most once per turn, so it is safe to call after
 * any change and any number of times. One that could not go (type off, budget used up, provider down) is tried again
 * on the next call, for as long as the turn lasts. Call it only after the change is committed. It never throws: the
 * action that led here has already happened.
 */
export async function sendTurnEmails(deps: Deps, gameId: string): Promise<boolean> {
  try {
    const [game] = await deps.db
      .select({ id: games.id })
      .from(games)
      .where(and(eq(games.id, gameId), isNull(games.endedAt)));
    if (!game) return true;
    await sendDue(deps, gameId, deriveBoard(await loadHistory(deps.db, gameId)));
    return true;
  } catch (error) {
    console.error("turn-emails: could not send", describeError(error));
    return false;
  }
}

async function sendDue(deps: Deps, gameId: string, board: Board): Promise<void> {
  const clock = turnClock(board);
  // No clock means nobody is being waited on: there is no turn, or its pick is waiting to be opened.
  if (!clock || !board.turnHolder || !board.turnRules || board.doubleMissed) return;
  const [member] = await deps.db
    .select()
    .from(members)
    .where(and(eq(members.id, board.turnHolder), eq(members.gameId, gameId), isNull(members.removedAt)));
  if (!member) return;

  const name = board.name ?? "the white elephant exchange";
  const by = formatDeadline(clock.deadline, board.turnRules.timezone);
  const how = `Open the app on a device you have signed in on, or use the link in your invite email: ${deps.baseUrl}`;
  // A reminder says everything the turn email would, so when one can go it is the only email worth sending.
  if (board.reminded && (await mayEmail(deps, deps.db, gameId, "reminder"))) {
    await sendToMember(
      deps,
      member,
      "reminder",
      `Reminder: your turn in ${name}`,
      `It is still your turn in "${name}". Pick or steal a gift by ${by}.\n\n${how}`,
      { dedupeKey: `reminder:${board.turnVersion}` },
    );
    return;
  }
  await sendToMember(
    deps,
    member,
    "your-turn",
    `It's your turn in ${name}`,
    `It's your turn in "${name}". Pick or steal a gift by ${by}.\n\n${how}`,
    { dedupeKey: `your-turn:${board.turnVersion}` },
  );
}
