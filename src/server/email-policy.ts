import type { EmailKind } from "@/db/schema";

/** Whether each type of email is sent when the host has not said otherwise. Every new kind needs an entry. */
export const EMAIL_DEFAULTS: Record<EmailKind, boolean> = {
  invite: true,
  "sign-in-code": true,
  "new-link": true,
  "your-turn": true,
  reminder: true,
  // Implemented but off in v1. Each is sent only once the host turns it on, and always after the turn emails in the budget.
  "gift-stolen": false,
  "photo-needed": false,
  "undo-correction": false,
  "game-ended": false,
};

/** The email provider's free daily allowance, shared by every game. */
export const DAILY_SEND_LIMIT = 100;
/** Kept free for sign-in codes: nothing else may use this part of the allowance. */
export const SIGN_IN_CODE_RESERVE = 20;
/** Kept free, beyond the codes' share, for "it's your turn". */
export const YOUR_TURN_RESERVE = 20;

/** How many emails may already have gone today for one more of this kind to go. Sign-in codes are never held back. */
export function sendCeiling(kind: EmailKind): number {
  if (kind === "sign-in-code") return Infinity;
  if (kind === "your-turn") return DAILY_SEND_LIMIT - SIGN_IN_CODE_RESERVE;
  return DAILY_SEND_LIMIT - SIGN_IN_CODE_RESERVE - YOUR_TURN_RESERVE;
}

export function emailEnabled(flags: Record<string, boolean>, kind: EmailKind): boolean {
  return flags[kind] ?? EMAIL_DEFAULTS[kind];
}

/** The UTC day containing this instant, which is the day the provider's allowance runs on. */
export function utcDay(now: Date): { date: string; start: Date; end: Date } {
  const date = now.toISOString().slice(0, 10);
  const start = new Date(`${date}T00:00:00.000Z`);
  return { date, start, end: new Date(start.getTime() + 24 * 60 * 60 * 1000) };
}
