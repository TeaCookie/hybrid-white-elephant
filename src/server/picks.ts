import { randomUUID } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import {
  decide,
  deriveBoard,
  isFinalSwapRejection,
  isStealRejection,
  FINAL_SWAP_REJECTION_MESSAGES,
  STEAL_REJECTION_MESSAGES,
  type Actor,
  type Command,
} from "@/engine";
import { games } from "@/db/schema";
import { runClock } from "./clock";
import { dashboardFor } from "./dashboard";
import type { Deps } from "./deps";
import { displayNames } from "./draw";
import { MAX_PHOTO_BYTES, photoExtension, sniffPhotoType } from "./gift-photos";
import { staffAccess } from "./gifts";
import { appendEvents } from "./handlers";
import { json, readObject, UUID } from "./http";
import { currentMember } from "./members";
import { sendEventEmails } from "./event-emails";
import { sendTurnEmails } from "./turn-emails";

/** Room for the form's own framing around the largest photo. */
const MAX_BODY_BYTES = MAX_PHOTO_BYTES + 256 * 1024;

/**
 * A player picks an unopened gift on their turn. The pick is held as pending until a helper or the host opens and
 * confirms it. The player sends the game version they were looking at; if the game has moved on, nothing happens and
 * the latest dashboard comes back instead.
 */
export function pickGift(deps: Deps, request: Request, gameId: string): Promise<Response> {
  return giftAction(deps, request, gameId, "PickGift");
}

/**
 * A player steals an opened, unlocked gift on their turn. It passes to them at once and the player it was taken from is
 * up. A refusal comes with a plain-language message saying why. Stale versions are handled as for a pick.
 */
export function stealGift(deps: Deps, request: Request, gameId: string): Promise<Response> {
  return giftAction(deps, request, gameId, "StealGift");
}

/**
 * A player takes a gift that has been opened but nobody holds (an open that was undone) on their turn. It is a free pick:
 * no steal is counted and no steal rule applies. It passes to them at once and the next turn starts. Stale versions are
 * handled as for a pick.
 */
export function takeFreeGift(deps: Deps, request: Request, gameId: string): Promise<Response> {
  return giftAction(deps, request, gameId, "TakeFreeGift");
}

/**
 * The player whose final swap it is either trades for the gift they name (`{ version, giftNumber }`) or keeps what they
 * have (`{ version, pass: true }`). A refused swap says why in plain language. Stale versions are handled as for a pick.
 */
export function passOrMakeFinalSwap(deps: Deps, request: Request, gameId: string): Promise<Response> {
  return turnAction(deps, request, gameId, ({ giftNumber, pass }) => {
    if (pass === true && giftNumber === undefined) return { type: "PassFinalSwap" };
    if (pass === undefined && typeof giftNumber === "number" && Number.isInteger(giftNumber)) return { type: "FinalSwap", giftNumber };
    return "invalid-choice";
  });
}

/** An action on the one gift the body names in `giftNumber`. */
function giftAction(deps: Deps, request: Request, gameId: string, type: "PickGift" | "StealGift" | "TakeFreeGift"): Promise<Response> {
  return turnAction(
    deps,
    request,
    gameId,
    ({ giftNumber }) => (typeof giftNumber === "number" && Number.isInteger(giftNumber) ? { type, giftNumber } : "unknown-gift"),
    type,
  );
}

/** The plain-language reason that goes with a refused steal or final swap. Other refusals carry only their code. */
function explain(type: Command["type"] | undefined, reason: string): { message?: string } {
  if (type === "StealGift" && isStealRejection(reason)) return { message: STEAL_REJECTION_MESSAGES[reason] };
  if ((type === "FinalSwap" || type === "PassFinalSwap") && isFinalSwapRejection(reason)) return { message: FINAL_SWAP_REJECTION_MESSAGES[reason] };
  return {};
}

/**
 * One thing a member does on their own turn or final swap: checks who is asking, decides, and saves the events. `toCommand` turns the
 * body into a command, or names why it cannot; `attempted` says what was being tried when it cannot, for the message.
 */
async function turnAction(
  deps: Deps,
  request: Request,
  gameId: string,
  toCommand: (body: Record<string, unknown>) => Command | string,
  attempted?: Command["type"],
): Promise<Response> {
  if (!UUID.test(gameId)) return json({ error: "not-found" }, 404);
  const me = await currentMember(deps, request);
  if (!me) return json({ error: "not-signed-in" }, 401);
  if (me.gameId !== gameId) return json({ error: "not-found" }, 404);
  // A seat with no name is an invitation, not a player.
  if (me.displayName === null) return json({ error: "name-required" }, 403);

  const body = await readObject(request);
  if (!body) return json({ error: "invalid-json" }, 400);
  const version = body.version;
  if (typeof version !== "number" || !Number.isInteger(version) || version < 0) {
    return json({ error: "invalid-version" }, 400);
  }
  const command = toCommand(body);
  const refusal = (reason: string) =>
    json({ error: reason, ...explain(typeof command === "string" ? attempted : command.type, reason) }, 422);
  if (typeof command === "string") return refusal(command);

  const outcome = await deps.db.transaction(async (tx) => {
    // Locking the game's row makes everything that changes this game take turns, so each action sees the last one's events.
    const [game] = await tx
      .select({ id: games.id })
      .from(games)
      .where(and(eq(games.id, gameId), isNull(games.endedAt)))
      .for("update");
    if (!game) return { kind: "not-found" } as const;

    const history = await runClock(tx, gameId, deps.now());
    const actor: Actor = { memberId: me.id, role: deriveBoard(history).helpers.includes(me.id) ? "helper" : "player" };
    const decision = decide({ history, command, version, actor, now: deps.now() });
    const names = await displayNames(tx, gameId);
    const viewer = { memberId: me.id, role: actor.role };
    if (!decision.ok) return { kind: "rejected", decision, names, history, viewer } as const;

    const saved = await appendEvents(tx, gameId, history, decision.events);
    return { kind: "saved", board: deriveBoard(saved), names, before: history, after: saved, viewer } as const;
  });

  if (outcome.kind === "not-found") return json({ error: "not-found" }, 404);
  // Even a refused action may have saved what the clock had made due.
  await sendTurnEmails(deps, gameId);
  if (outcome.kind === "saved") await sendEventEmails(deps, gameId, outcome.before, outcome.after);
  if (outcome.kind === "rejected") {
    const { decision, names, history, viewer } = outcome;
    if (decision.reason === "stale-version") {
      return json({ error: decision.reason, dashboard: dashboardFor(deps, gameId, decision.board, history, names, viewer) }, 409);
    }
    return refusal(decision.reason);
  }
  return json({ id: gameId, dashboard: dashboardFor(deps, gameId, outcome.board, outcome.after, outcome.names, outcome.viewer) });
}

/**
 * The host or a helper confirms the pending pick: the gift has been opened and photographed. The next player's turn
 * starts now. The person whose turn it is cannot confirm their own pick. The form carries the game version the
 * confirmer was looking at and the photo of the opened gift, or `placeholder=true` for a photo to follow.
 */
export function confirmPick(deps: Deps, request: Request, gameId: string): Promise<Response> {
  return openingAction(deps, request, gameId, (photoKey) => ({ type: "ConfirmPick", photoKey }), { allowPlaceholder: true });
}

/**
 * Something staff do on opening a gift: reads the form (`version` and `photo`), stores the photo, decides and saves.
 * The photo is kept only if the command is accepted. `toCommand` gets the stored photo's key, or null for a placeholder.
 */
export async function openingAction(
  deps: Deps,
  request: Request,
  gameId: string,
  toCommand: (photoKey: string | null) => Command,
  { allowPlaceholder = false } = {},
): Promise<Response> {
  const staff = await staffAccess(deps, request, gameId, true);
  if (staff instanceof Response) return staff;
  // A host who is also playing holds a seat in this game too. Their turn belongs to that seat, not to their host
  // account, so confirm as the seat; otherwise they could confirm their own pick.
  const seat = staff.role === "host" ? await currentMember(deps, request) : null;
  const access: Actor = seat && seat.gameId === gameId ? { ...staff, memberId: seat.id } : staff;
  // The host acts through their seat, as on a poll: their place in a list is the seat's id, not the account's.
  const viewer = { memberId: access.role === "host" ? (access.hostMemberId ?? access.memberId) : access.memberId, role: access.role };

  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > MAX_BODY_BYTES) return json({ error: "photo-too-large" }, 413);
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return json({ error: "invalid-form" }, 400);
  }
  const rawVersion = form.get("version");
  if (typeof rawVersion !== "string" || !/^\d{1,9}$/.test(rawVersion)) return json({ error: "invalid-version" }, 400);
  const version = Number(rawVersion);

  // The confirmer sends either a photo of the opened gift or the placeholder that says the photo will follow.
  const file = form.get("photo");
  const placeholder = allowPlaceholder && form.get("placeholder") === "true";
  // An empty file is no photo at all.
  const hasPhoto = file instanceof File && file.size > 0;
  if (hasPhoto && file.size > MAX_PHOTO_BYTES) return json({ error: "photo-too-large" }, 413);
  if (hasPhoto === placeholder) return json({ error: hasPhoto ? "photo-and-placeholder" : "photo-required" }, 422);

  let photoKey: string | null = null;
  if (hasPhoto) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const type = sniffPhotoType(bytes);
    if (!type) return json({ error: "unsupported-photo-type" }, 415);
    photoKey = `games/${gameId}/opened/${randomUUID()}.${photoExtension(type)}`;
    await deps.photos.put(photoKey, bytes, type);
  }
  const discardPhoto = async () => {
    if (photoKey) await deps.photos.delete(photoKey);
  };

  let outcome;
  try {
    outcome = await deps.db.transaction(async (tx) => {
      const [game] = await tx
        .select({ id: games.id })
        .from(games)
        .where(and(eq(games.id, gameId), isNull(games.endedAt)))
        .for("update");
      if (!game) return { kind: "not-found" } as const;

      const history = await runClock(tx, gameId, deps.now());
      const decision = decide({ history, command: toCommand(photoKey), version, actor: access, now: deps.now() });
      const names = await displayNames(tx, gameId);
      if (!decision.ok) return { kind: "rejected", decision, names, history } as const;

      const saved = await appendEvents(tx, gameId, history, decision.events);
      return { kind: "saved", board: deriveBoard(saved), names, before: history, after: saved } as const;
    });
  } catch (error) {
    await discardPhoto();
    throw error;
  }

  if (outcome.kind !== "not-found") await sendTurnEmails(deps, gameId);
  if (outcome.kind === "saved") await sendEventEmails(deps, gameId, outcome.before, outcome.after);
  if (outcome.kind !== "saved") {
    // Nothing was saved, so the photo that came with it is not kept.
    await discardPhoto();
    if (outcome.kind === "not-found") return json({ error: "not-found" }, 404);
    const { decision, names, history } = outcome;
    if (decision.reason === "stale-version") {
      return json({ error: decision.reason, dashboard: dashboardFor(deps, gameId, decision.board, history, names, viewer, staff.role === "host") }, 409);
    }
    return json({ error: decision.reason }, 422);
  }
  return json({ id: gameId, dashboard: dashboardFor(deps, gameId, outcome.board, outcome.after, outcome.names, viewer, staff.role === "host") });
}
