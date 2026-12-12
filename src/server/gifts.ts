import { randomUUID } from "node:crypto";
import { and, asc, eq, isNotNull, isNull, or } from "drizzle-orm";
import { decide, deriveBoard, openedGiftPhotos, registeredGifts, type Actor, type GameEvent, type RegisteredGift } from "@/engine";
import { gameEvents, games, members } from "@/db/schema";
import { currentHost } from "./accounts";
import type { Deps } from "./deps";
import { MAX_PHOTO_BYTES, photoExtension, PHOTO_URL_MS, sniffPhotoType } from "./gift-photos";
import { loadHistory, rejection } from "./handlers";
import { json, readObject, UUID } from "./http";
import { currentMember } from "./members";
import { photoUrlSignature, verifyPhotoUrlSignature } from "./member-crypto";

/** Room for the form's own framing around the largest photo. */
const MAX_BODY_BYTES = MAX_PHOTO_BYTES + 256 * 1024;

type Access = Actor;

/**
 * Who is asking about a game, from either session: the host who owns it, or a member of it. Anyone else gets 401 when
 * signed out and 404 otherwise, so another game looks the same as one that does not exist.
 */
export async function accessTo(deps: Deps, request: Request, gameId: string, activeOnly: boolean): Promise<Access | Response> {
  if (!UUID.test(gameId)) return json({ error: "not-found" }, 404);
  const [host, member] = await Promise.all([currentHost(deps, request), currentMember(deps, request)]);
  if (!host && !member) return json({ error: "not-signed-in" }, 401);

  const [game] = await deps.db
    .select({ hostId: games.hostId, endedAt: games.endedAt })
    .from(games)
    .where(and(eq(games.id, gameId), isNull(games.purgedAt)));
  if (!game || (activeOnly && game.endedAt !== null)) return json({ error: "not-found" }, 404);

  if (host && game.hostId === host.id) {
    const [hostSeat] = await deps.db.select({ id: members.id }).from(members).where(and(eq(members.gameId, gameId), eq(members.hostId, host.id)));
    return { role: "host", memberId: host.id, ...(hostSeat ? { hostMemberId: hostSeat.id } : {}) };
  }
  if (member && member.gameId === gameId) {
    const board = deriveBoard(await loadHistory(deps.db, gameId));
    return { role: board.helpers.includes(member.id) ? "helper" : "player", memberId: member.id };
  }
  return json({ error: "not-found" }, 404);
}

/** Like `accessTo`, but only for the host and helpers, who do the physical work. */
export async function staffAccess(deps: Deps, request: Request, gameId: string, activeOnly: boolean): Promise<Access | Response> {
  const access = await accessTo(deps, request, gameId, activeOnly);
  if (access instanceof Response) return access;
  return access.role === "player" ? json({ error: "not-permitted" }, 403) : access;
}

/**
 * What every member may see of a gift: its label, its alt text and a 15-minute link to its photo. Never who brought it.
 * `expires` is when the photo link stops working; it defaults to 15 minutes from now.
 */
export function giftView(
  deps: Deps,
  gameId: string,
  gift: { number: number; label: string; altText: string },
  expires = deps.now().getTime() + PHOTO_URL_MS,
) {
  const sig = photoUrlSignature(deps.emailKeys, gameId, gift.number, expires);
  return {
    number: gift.number,
    label: gift.label,
    altText: gift.altText,
    photoUrl: `/api/games/${gameId}/gifts/${gift.number}/photo?exp=${expires}&sig=${sig}`,
    photoExpiresAt: new Date(expires).toISOString(),
  };
}

/** A 15-minute link to the photo taken when a gift was opened. Only for a gift opened with a photo. */
export function openedPhotoView(deps: Deps, gameId: string, giftNumber: number, expires = deps.now().getTime() + PHOTO_URL_MS) {
  const sig = photoUrlSignature(deps.emailKeys, gameId, giftNumber, expires, "opened");
  return `/api/games/${gameId}/gifts/${giftNumber}/photo?kind=opened&exp=${expires}&sig=${sig}`;
}

/** The link to an opened gift's photo, or null while it is wrapped or its photo is still to follow. */
export function openedPhotoUrl(deps: Deps, gameId: string, gift: { number: number; opened: boolean; photoToFollow: boolean }, expires: number) {
  return gift.opened && !gift.photoToFollow ? openedPhotoView(deps, gameId, gift.number, expires) : null;
}

/** A member as views name them. The name is null once they have left and it has been deleted. */
export function personFrom(names: Map<string, string | null>) {
  return (memberId: string) => ({ memberId, displayName: names.get(memberId) ?? null });
}

/**
 * The host or a helper registers one wrapped gift: a photo, who brought it, and optionally alt text. The label
 * ("Gift 7") is assigned here, in order. The photo goes to private storage under a random key; the game's event log
 * records only the key.
 */
export async function registerGift(deps: Deps, request: Request, gameId: string): Promise<Response> {
  const access = await staffAccess(deps, request, gameId, true);
  if (access instanceof Response) return access;

  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > MAX_BODY_BYTES) return json({ error: "photo-too-large" }, 413);
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return json({ error: "invalid-form" }, 400);
  }

  const file = form.get("photo");
  if (!(file instanceof File) || file.size === 0) return json({ error: "photo-required" }, 422);
  if (file.size > MAX_PHOTO_BYTES) return json({ error: "photo-too-large" }, 413);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = sniffPhotoType(bytes);
  if (!type) return json({ error: "unsupported-photo-type" }, 415);

  const rawBroughtBy = form.get("broughtBy");
  const broughtBy = typeof rawBroughtBy === "string" ? rawBroughtBy.trim() : "";
  if (!UUID.test(broughtBy)) return json({ error: "unknown-member" }, 422);
  const rawAlt = form.get("altText");
  const altText = typeof rawAlt === "string" ? rawAlt : undefined;

  const photoKey = `games/${gameId}/gifts/${randomUUID()}.${photoExtension(type)}`;
  await deps.photos.put(photoKey, bytes, type);

  let outcome;
  try {
    outcome = await deps.db.transaction(async (tx) => {
      // Locking the game's row makes registrations take turns, so two gifts never get the same number.
      const [game] = await tx
        .select({ id: games.id })
        .from(games)
        .where(and(eq(games.id, gameId), isNull(games.endedAt)))
        .for("update");
      if (!game) return { kind: "not-found" } as const;
      const [brought] = await tx
        .select({ id: members.id, plays: members.plays, hostId: members.hostId })
        .from(members)
        .where(and(eq(members.id, broughtBy), eq(members.gameId, gameId), isNull(members.removedAt)));
      if (!brought || (!brought.plays && brought.id !== access.hostMemberId)) return { kind: "unknown-member" } as const;

      const history = await loadHistory(tx, gameId);
      const decision = decide({
        history,
        command: { type: "RegisterGift", broughtBy, photoKey, altText },
        version: history.length,
        actor: access,
        now: deps.now(),
      });
      if (!decision.ok) return { kind: "rejected", decision } as const;

      let events = [...decision.events];
      const afterGift = [...history, ...events];
      // If the host joins after the turn order exists, append their one player entry to the remaining queue.
      if (brought.id === access.hostMemberId && !brought.plays && deriveBoard(afterGift).draw) {
        const joined = decide({
          history: afterGift,
          command: { type: "AddPlayer", memberId: brought.id },
          version: afterGift.length,
          actor: access,
          now: deps.now(),
        });
        if (!joined.ok) return { kind: "rejected", decision: joined } as const;
        events = [...events, ...joined.events];
      }
      await tx.insert(gameEvents).values(
        events.map((event, index) => ({ gameId, seq: history.length + index + 1, type: event.type, payload: event })),
      );
      // The host seat becomes a player only when the host registers their first gift.
      if (brought.id === access.hostMemberId && !brought.plays) {
        await tx.update(members).set({ plays: true }).where(eq(members.id, brought.id));
      }
      const gift = registeredGifts([...history, ...events]).find((g) => g.photoKey === photoKey);
      if (!gift) throw new Error("registered gift missing from its own history");
      return { kind: "saved", gift } as const;
    });
  } catch (error) {
    await deps.photos.delete(photoKey);
    throw error;
  }

  if (outcome.kind !== "saved") {
    await deps.photos.delete(photoKey);
    if (outcome.kind === "not-found") return json({ error: "not-found" }, 404);
    if (outcome.kind === "unknown-member") return json({ error: "unknown-member" }, 422);
    return rejection(outcome.decision);
  }
  return json({ gift: giftView(deps, gameId, outcome.gift) }, 201);
}

/**
 * The host's and helpers' view of a game's gifts, plus the playing members to choose from when tagging who brought one.
 * Only the host also sees who brought each gift.
 */
export async function listGifts(deps: Deps, request: Request, gameId: string): Promise<Response> {
  const access = await staffAccess(deps, request, gameId, false);
  if (access instanceof Response) return access;

  const history = await loadHistory(deps.db, gameId);
  const players = await deps.db
    .select({ id: members.id, displayName: members.displayName, host: isNotNull(members.hostId) })
    .from(members)
    .where(and(eq(members.gameId, gameId), isNull(members.removedAt), access.hostMemberId ? or(eq(members.plays, true), eq(members.id, access.hostMemberId)) : eq(members.plays, true)))
    .orderBy(asc(members.createdAt), asc(members.id));

  const names = new Map(players.map((p) => [p.id, p.displayName]));
  const gifts = giftsInPlay(history).map((gift) => ({
    ...giftView(deps, gameId, gift),
    ...(access.role === "host" ? { broughtBy: broughtByView(gift, names) } : {}),
  }));
  return json({ gifts, players });
}

/** The registered gifts that have not been withdrawn from the game. */
export function giftsInPlay(history: readonly GameEvent[]): RegisteredGift[] {
  const inPlay = new Set(deriveBoard(history).gifts.map((g) => g.number));
  return registeredGifts(history).filter((gift) => inPlay.has(gift.number));
}

function broughtByView(gift: RegisteredGift, names: Map<string, string | null>) {
  return { id: gift.broughtBy, displayName: names.get(gift.broughtBy) ?? null };
}

/** The signed-in member's own game's gifts, as players see them: labels, alt text and photos, never who brought them. */
export async function listMyGifts(deps: Deps, request: Request): Promise<Response> {
  const me = await currentMember(deps, request);
  if (!me) return json({ error: "not-signed-in" }, 401);
  const history = await loadHistory(deps.db, me.gameId);
  return json({ gifts: giftsInPlay(history).map((gift) => giftView(deps, me.gameId, gift)) });
}

/** The host or a helper adds, changes or clears a gift's alt text. Allowed at any time, even during someone's turn. */
export async function setGiftAltText(deps: Deps, request: Request, gameId: string, numberText: string): Promise<Response> {
  const access = await staffAccess(deps, request, gameId, false);
  if (access instanceof Response) return access;
  if (!/^\d{1,9}$/.test(numberText)) return json({ error: "not-found" }, 404);
  const giftNumber = Number(numberText);

  const body = await readObject(request);
  if (!body) return json({ error: "invalid-json" }, 400);
  if (typeof body.altText !== "string") return json({ error: "invalid-alt-text" }, 422);
  const altText = body.altText;

  const outcome = await deps.db.transaction(async (tx) => {
    const [game] = await tx.select({ id: games.id }).from(games).where(eq(games.id, gameId)).for("update");
    if (!game) return { kind: "not-found" } as const;
    const history = await loadHistory(tx, gameId);
    const decision = decide({
      history,
      command: { type: "SetGiftAltText", giftNumber, altText },
      version: history.length,
      actor: access,
      now: deps.now(),
    });
    if (!decision.ok) return { kind: "rejected", decision } as const;
    await tx.insert(gameEvents).values(
      decision.events.map((event, index) => ({ gameId, seq: history.length + index + 1, type: event.type, payload: event })),
    );
    const gift = registeredGifts([...history, ...decision.events]).find((g) => g.number === giftNumber);
    if (!gift) throw new Error("gift missing after its alt text changed");
    return { kind: "saved", gift } as const;
  });

  if (outcome.kind === "not-found") return json({ error: "not-found" }, 404);
  if (outcome.kind === "rejected") return rejection(outcome.decision);
  return json({ gift: giftView(deps, gameId, outcome.gift) });
}

/**
 * Serves a gift's photo, but only to a signed-in member of that game (or its host) holding a link that is still
 * inside its 15 minutes. The link's signature covers the game, the gift and the expiry, so none can be changed.
 */
export async function getGiftPhoto(deps: Deps, request: Request, gameId: string, numberText: string): Promise<Response> {
  const access = await accessTo(deps, request, gameId, false);
  if (access instanceof Response) return access;

  const params = new URL(request.url).searchParams;
  const expires = Number(params.get("exp"));
  const signature = params.get("sig") ?? "";
  const giftNumber = /^\d{1,9}$/.test(numberText) ? Number(numberText) : NaN;
  // No kind means the wrapped photo; the only other kind is the photo taken when the gift was opened.
  const kind = params.get("kind");
  const variant = kind === null ? "wrapped" : kind === "opened" ? "opened" : null;
  if (
    variant === null ||
    !Number.isSafeInteger(expires) ||
    expires <= deps.now().getTime() ||
    !Number.isInteger(giftNumber) ||
    !verifyPhotoUrlSignature(deps.emailKeys, gameId, giftNumber, expires, signature, variant)
  ) {
    return json({ error: "invalid-link" }, 403);
  }

  const history = await loadHistory(deps.db, gameId);
  const photoKey =
    variant === "opened"
      ? openedGiftPhotos(history).get(giftNumber)
      : registeredGifts(history).find((g) => g.number === giftNumber)?.photoKey;
  const bytes = photoKey ? await deps.photos.get(photoKey) : null;
  const type = bytes ? sniffPhotoType(bytes) : null;
  if (!bytes || !type) return json({ error: "not-found" }, 404);

  return new Response(Buffer.from(bytes), {
    headers: {
      "content-type": type,
      "content-length": String(bytes.byteLength),
      "x-content-type-options": "nosniff",
      // Never let the browser reuse the photo past the moment its link expires.
      "cache-control": `private, max-age=${Math.max(0, Math.min(300, Math.floor((expires - deps.now().getTime()) / 1000)))}`,
    },
  });
}
