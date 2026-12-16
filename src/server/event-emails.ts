import { deriveBoard, type Board, type GameEvent } from "@/engine";
import { members, type EmailKind } from "@/db/schema";
import type { Deps } from "./deps";
import { describeError } from "./handlers";
import { sendToHost, sendToMember } from "./member-mail";
import { personIn } from "./seats";

type Member = typeof members.$inferSelect;

/** Who holds what, and whose turn it is: what an undo can change for a player. */
function standing(board: Board, memberId: string): string {
  const held = board.gifts.filter((g) => g.holder === memberId).map((g) => g.number);
  return JSON.stringify([held, board.turnHolder === memberId, board.pendingPick?.memberId === memberId]);
}

/**
 * Sends the emails that the events just saved call for: "your gift was stolen", "photo needed" (to the helpers and the
 * host), an undo correction and "game ended". Each type is off unless the host has turned it on, and a send is held
 * back, never the other way round, when the day's budget is short, so none can crowd out a sign-in code or a turn email.
 *
 * `before` is the game's log as it was when the action began and `after` the log with its new events. Only the new events
 * are looked at, and each email is sent at most once per event and person. Call it only after the change is committed.
 * It never throws: the action that led here has already happened.
 */
export async function sendEventEmails(deps: Deps, gameId: string, before: readonly GameEvent[], after: readonly GameEvent[]): Promise<void> {
  const added = after.slice(before.length);
  if (added.length === 0) return;
  try {
    // Only people in the game get its emails. An invitation that has not been given a name is not in it, so it hears
    // nothing: not that the game ended, and not that anyone's place changed.
    const roster = await deps.db.select().from(members).where(personIn(gameId));
    const member = (id: string) => roster.find((m) => m.id === id);
    const name = (id: string) => member(id)?.displayName ?? "Someone";
    const board = deriveBoard(after);
    const earlier = deriveBoard(before);
    const game = board.name ?? "the white elephant exchange";
    const giftLabel = (number: number) => board.gifts.find((g) => g.number === number)?.label ?? `Gift ${number}`;
    const app = deps.baseUrl;

    const each = async (to: Member[], kind: EmailKind, key: string, subject: string, body: (m: Member) => string) => {
      for (const m of to) {
        try {
          await sendToMember(deps, m, kind, subject, body(m), { dedupeKey: `${key}:${m.id}` });
        } catch (error) {
          console.error(`event-emails: could not send ${kind}`, describeError(error));
        }
      }
    };

    // A gift that now needs its photo: opened with a placeholder, or handed over by the host while still wrapped. An undo
    // only restores what was already so, and says nothing new.
    if (!added.some((e) => e.type === "StepUndone")) {
      const needing = board.gifts.filter((g) => g.photoToFollow && !earlier.gifts.find((e) => e.number === g.number)?.photoToFollow);
      const at = String(after.length);
      for (const gift of needing) {
        const subject = `Photo needed for ${gift.label} in ${game}`;
        const text = `${gift.label} in "${game}" has been opened without a photo. Please photograph it and add the photo.\n\n${app}`;
        const helpers = roster.filter((m) => board.helpers.includes(m.id));
        await each(helpers, "photo-needed", `photo-needed:${gift.number}:${at}`, subject, () => text);
        try {
          await sendToHost(deps, gameId, "photo-needed", subject, text, { dedupeKey: `photo-needed:${gift.number}:${at}:host` });
        } catch (error) {
          console.error("event-emails: could not send photo-needed to the host", describeError(error));
        }
      }
    }

    for (const [index, event] of added.entries()) {
      const key = String(before.length + index + 1);
      if (event.type === "GiftStolen") {
        const victim = member(event.fromMemberId);
        if (victim) {
          await each([victim], "gift-stolen", `gift-stolen:${key}`, `Your gift was stolen in ${game}`, () =>
            `${name(event.memberId)} has stolen ${giftLabel(event.giftNumber)} from you in "${game}". It is your turn now: pick or steal a gift.\n\n${app}`,
          );
        }
      } else if (event.type === "StepUndone") {
        // Whoever took the step back knows already; everyone else whose place in the game changed is told.
        const affected = roster.filter((m) => m.id !== event.undoneBy && standing(earlier, m.id) !== standing(board, m.id));
        await each(affected, "undo-correction", `undo-correction:${key}`, `Correction in ${game}`, () =>
          `A step in "${game}" (${event.kind}) has been undone, so things have changed for you. Please check the game before you act.\n\n${app}`,
        );
      } else if (event.type === "GameEnded") {
        await each(roster, "game-ended", `game-ended`, `The game has ended: ${game}`, () =>
          `"${game}" has ended. See who brought each gift and who went home with what.\n\n${app}`,
        );
      }
    }
  } catch (error) {
    console.error("event-emails: could not send", describeError(error));
  }
}
