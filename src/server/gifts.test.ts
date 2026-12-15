import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { gameEvents, games, hostSessions, hosts, memberSessions, members } from "@/db/schema";
import { createTestDeps, jsonRequest } from "../../tests/support";
import { SESSION_COOKIE } from "./accounts";
import { createGame, getHostGame } from "./handlers";
import { runDraw } from "./draw";
import { heic, jpeg, png, webp } from "../../tests/photo-fixtures";
import { removePlayer } from "./host-edits";
import { hostGameHome } from "./host-games";
import { getGiftPhoto, listGifts, listMyGifts, registerGift, setGiftAltText } from "./gifts";
import { appointHelper, getMe, MEMBER_COOKIE } from "./members";
import { hashToken } from "./passwords";
import { MAX_PHOTO_BYTES, PHOTO_URL_MS } from "./gift-photos";

const START = new Date("2026-12-08T09:00:00Z");
let clock = START;
const { deps: baseDeps, photos, close } = createTestDeps();
const deps = { ...baseDeps, now: () => clock };

let hostId: string;
let gameId: string;
let hostCookie: string;
let ada: Seat; // a person who brings gifts
let bob: Seat; // a person
let helper: Seat; // a person and a helper
let cy: Seat; // a person with no gift, so not a player, and not a helper
let dee: Seat; // invited and has taken the link but not chosen a name: not in the game

type Seat = { id: string; cookie: string; name: string };

beforeEach(async () => {
  clock = START;
  photos.reset();
  await deps.db.execute(sql`TRUNCATE hosts CASCADE`);
  ({ hostId, cookie: hostCookie } = await insertHost("host@example.com"));
  gameId = await newGame(hostId);
  ada = await seat(gameId, "Ada");
  bob = await seat(gameId, "Bob");
  helper = await seat(gameId, "Hana");
  cy = await seat(gameId, "Cy");
  dee = await invitation(gameId, "Dee");
  await makeHelper(helper);
});

afterAll(() => close());

async function insertHost(email: string) {
  const [host] = await deps.db
    .insert(hosts)
    .values({ email, passwordHash: "unused", emailVerifiedAt: new Date() })
    .returning({ id: hosts.id });
  const token = `host-token-${email}`;
  await deps.db.insert(hostSessions).values({ hostId: host!.id, tokenHash: hashToken(token), expiresAt: new Date("2027-01-01") });
  return { hostId: host!.id, cookie: `${SESSION_COOKIE}=${token}` };
}

async function newGame(host: string): Promise<string> {
  const response = await createGame(deps, host, jsonRequest("/api/games", "POST", { name: "Office exchange" }));
  return (await response.json()).id;
}

async function seat(game: string, name: string): Promise<Seat> {
  const [member] = await deps.db
    .insert(members)
    .values({ gameId: game, displayName: name, displayNameKey: name.toLowerCase(), claimedAt: new Date() })
    .returning({ id: members.id });
  const token = `member-token-${game}-${name}`;
  await deps.db.insert(memberSessions).values({ memberId: member!.id, tokenHash: hashToken(token), expiresAt: new Date("2027-06-01") });
  return { id: member!.id, cookie: `${MEMBER_COOKIE}=${token}`, name };
}

/** Someone who has used their invite link but not yet chosen a name. They hold a session, but are not a person in the game. */
async function invitation(game: string, name: string): Promise<Seat> {
  const [member] = await deps.db.insert(members).values({ gameId: game, claimedAt: new Date() }).returning({ id: members.id });
  const token = `member-token-${game}-${name}`;
  await deps.db.insert(memberSessions).values({ memberId: member!.id, tokenHash: hashToken(token), expiresAt: new Date("2027-06-01") });
  return { id: member!.id, cookie: `${MEMBER_COOKIE}=${token}`, name };
}

async function makeHelper(who: Seat, game = gameId, host = hostId) {
  const me = await (await getMe(deps, withCookie(who.cookie, "/api/me", "GET"))).json();
  const response = await appointHelper(
    deps,
    host,
    game,
    jsonRequest(`/api/games/${game}/helpers`, "POST", { version: me.game.board.version, memberId: who.id }),
  );
  expect(response.status).toBe(200);
}

function withCookie(cookie: string | null, url: string, method: string, body?: BodyInit, json = false): Request {
  const headers: Record<string, string> = {};
  if (cookie) headers.cookie = cookie;
  if (json) headers["content-type"] = "application/json";
  return new Request(`http://localhost${url}`, { method, headers, body });
}

function photoForm(fields: { photo?: Uint8Array | null; type?: string; broughtBy?: string; altText?: string }) {
  const form = new FormData();
  if (fields.photo !== null) {
    form.set("photo", new File([(fields.photo ?? jpeg()) as BlobPart], "gift.jpg", { type: fields.type ?? "image/jpeg" }));
  }
  if (fields.broughtBy !== undefined) form.set("broughtBy", fields.broughtBy);
  if (fields.altText !== undefined) form.set("altText", fields.altText);
  return form;
}

function register(cookie: string | null, fields: Parameters<typeof photoForm>[0], game = gameId) {
  return registerGift(deps, withCookie(cookie, `/api/games/${game}/gifts`, "POST", photoForm(fields)), game);
}

async function registered(cookie = hostCookie, fields: Parameters<typeof photoForm>[0] = { broughtBy: ada.id }) {
  const response = await register(cookie, fields);
  expect(response.status).toBe(201);
  return (await response.json()).gift as { number: number; label: string; altText: string; photoUrl: string };
}

function list(cookie: string | null, game = gameId) {
  return listGifts(deps, withCookie(cookie, `/api/games/${game}/gifts`, "GET"), game);
}

function mine(cookie: string | null) {
  return listMyGifts(deps, withCookie(cookie, "/api/me/gifts", "GET"));
}

function fetchPhoto(cookie: string | null, photoUrl: string) {
  const url = new URL(photoUrl, "http://localhost");
  const [, , , game, , number] = url.pathname.split("/");
  return getGiftPhoto(deps, withCookie(cookie, url.pathname + url.search, "GET"), game!, number!);
}

function setAlt(cookie: string | null, number: number, altText: unknown, game = gameId) {
  return setGiftAltText(
    deps,
    withCookie(cookie, `/api/games/${game}/gifts/${number}`, "PATCH", JSON.stringify({ altText }), true),
    game,
    String(number),
  );
}

describe("registering a gift with a photo", () => {
  it("lets the host register a gift: it gets an automatic label and is stored privately", async () => {
    const response = await register(hostCookie, { broughtBy: ada.id, altText: "Red box with a bow" });

    expect(response.status).toBe(201);
    const { gift } = await response.json();
    expect(gift).toMatchObject({ number: 1, label: "Gift 1", altText: "Red box with a bow" });
    expect(photos.keys()).toHaveLength(1);
    expect(photos.keys()[0]).toContain(gameId);
  });

  async function roster() {
    const home = await (await hostGameHome(deps, hostId, gameId)).json();
    return {
      playing: home.players.map((p: { displayName: string }) => p.displayName).sort(),
      notPlaying: home.withoutGift.map((p: { displayName: string }) => p.displayName).sort(),
    };
  }

  it("makes anyone, the host included, a player only when their first gift is registered", async () => {
    const [hostSeat] = await deps.db.select().from(members).where(eq(members.hostId, hostId));
    // The host is a person from the start, and so is offered when tagging who brought a gift, but plays only with a gift.
    expect((await (await list(hostCookie)).json()).players.map((player: { id: string }) => player.id)).toContain(hostSeat!.id);
    expect(await roster()).toEqual({ playing: [], notPlaying: ["Cy", "Hana", "Host", "Ada", "Bob"].sort() });

    expect((await register(hostCookie, { broughtBy: hostSeat!.id })).status).toBe(201);
    expect((await register(hostCookie, { broughtBy: cy.id })).status).toBe(201);

    expect(await roster()).toEqual({ playing: ["Cy", "Host"], notPlaying: ["Ada", "Bob", "Hana"] });
  });

  it("never shows an invitation that has no name as a person, a player or a choice", async () => {
    await register(hostCookie, { broughtBy: ada.id });

    expect(JSON.stringify(await roster())).not.toContain("Dee");
    const { players } = await (await list(hostCookie)).json();
    expect(players.map((p: { id: string }) => p.id)).not.toContain(dee.id);
    expect(players.every((p: { displayName: unknown }) => typeof p.displayName === "string")).toBe(true);
    const me = await (await getMe(deps, withCookie(helper.cookie, "/api/me", "GET"))).json();
    expect(me.members.map((m: { id: string }) => m.id)).not.toContain(dee.id);
  });

  it("shows someone who has no name yet nothing of the game, only that they must choose one", async () => {
    await register(hostCookie, { broughtBy: ada.id });

    expect(await (await getMe(deps, withCookie(dee.cookie, "/api/me", "GET"))).json()).toEqual({
      memberId: dee.id,
      displayName: null,
      needsDisplayName: true,
    });
    const refused = await list(dee.cookie);
    expect(refused.status).toBe(403);
    expect(await refused.json()).toEqual({ error: "name-required" });
    expect((await mine(dee.cookie)).status).toBe(403);
  });

  it("appends someone to the end of the line when their first gift is registered after the draw, by a helper too", async () => {
    await registered(hostCookie, { broughtBy: ada.id });
    await registered(hostCookie, { broughtBy: bob.id });
    await registered(hostCookie, { broughtBy: helper.id });
    const before = await (await getHostGame(deps, hostId, gameId)).json();
    expect((await runDraw(deps, hostId, gameId, jsonRequest("/draw", "POST", { seed: "late-join", version: before.board.version }))).status).toBe(200);
    const [hostSeat] = await deps.db.select().from(members).where(eq(members.hostId, hostId));

    // A helper brings Cy in, and the host brings themselves in; each is one player with one place at the end.
    expect((await register(helper.cookie, { broughtBy: cy.id })).status).toBe(201);
    expect((await register(hostCookie, { broughtBy: hostSeat!.id })).status).toBe(201);

    const after = (await (await getHostGame(deps, hostId, gameId)).json()).board;
    expect(after.draw.order.slice(3).sort()).toEqual([cy.id, hostSeat!.id].sort());
    expect(after.waiting.slice(-2).sort()).toEqual([cy.id, hostSeat!.id].sort());
    // More gifts from people already playing add to the pool, never another turn.
    expect((await register(hostCookie, { broughtBy: cy.id })).status).toBe(201);
    expect((await register(hostCookie, { broughtBy: ada.id })).status).toBe(201);
    const later = (await (await getHostGame(deps, hostId, gameId)).json()).board;
    expect(later.draw.order).toEqual(after.draw.order);
    expect(later.waiting).toEqual(after.waiting);
  });

  it("cannot be undone into a gift with no turn: bringing someone in is not a step of its own", async () => {
    await registered(hostCookie, { broughtBy: ada.id });
    await registered(hostCookie, { broughtBy: bob.id });
    await registered(hostCookie, { broughtBy: helper.id });
    const before = await (await getHostGame(deps, hostId, gameId)).json();
    await runDraw(deps, hostId, gameId, jsonRequest("/draw", "POST", { seed: "no-undo", version: before.board.version }));
    await registered(hostCookie, { broughtBy: cy.id });

    expect((await (await getHostGame(deps, hostId, gameId)).json()).board.lastStep).toBeNull();
  });

  it("will not take a gift for someone the host has removed from the game", async () => {
    await registered(hostCookie, { broughtBy: ada.id });
    await registered(hostCookie, { broughtBy: bob.id });
    const board = (await (await getHostGame(deps, hostId, gameId)).json()).board;
    await runDraw(deps, hostId, gameId, jsonRequest("/draw", "POST", { seed: "two", version: board.version }));
    const drawn = (await (await getHostGame(deps, hostId, gameId)).json()).board;
    const removal = await removePlayer(deps, hostId, gameId, bob.id, jsonRequest(`/x`, "POST", { version: drawn.version }));
    expect(removal.status).toBe(200);

    const refused = await register(hostCookie, { broughtBy: bob.id });
    expect(refused.status).toBe(422);
    expect((await refused.json()).error).toBe("unknown-member");
  });

  it("lets a helper register gifts, numbering them in order", async () => {
    await registered(hostCookie);
    const second = await registered(helper.cookie, { broughtBy: bob.id });
    expect(second.label).toBe("Gift 2");
    expect((await registered(hostCookie, { broughtBy: ada.id, photo: webp(), type: "image/webp" })).label).toBe("Gift 3");
  });

  it("numbers gifts registered at the same moment without repeating a label", async () => {
    const responses = await Promise.all(
      [0, 1, 2, 3, 4].map(() => register(helper.cookie, { broughtBy: ada.id })),
    );
    expect(responses.map((r) => r.status)).toEqual([201, 201, 201, 201, 201]);
    const labels = (await Promise.all(responses.map(async (r) => (await r.json()).gift.label))).sort();
    expect(labels).toEqual(["Gift 1", "Gift 2", "Gift 3", "Gift 4", "Gift 5"]);
  });

  it("accepts the photo formats a phone sends after resizing: JPEG (iPhone and Android) and WebP", async () => {
    expect((await register(hostCookie, { broughtBy: ada.id, photo: jpeg(), type: "image/jpeg" })).status).toBe(201);
    expect((await register(hostCookie, { broughtBy: ada.id, photo: webp(), type: "image/webp" })).status).toBe(201);
  });

  it("goes by the file's bytes, not the type it claims", async () => {
    expect((await register(hostCookie, { broughtBy: ada.id, photo: webp(), type: "image/jpeg" })).status).toBe(201);
    expect((await register(hostCookie, { broughtBy: ada.id, photo: jpeg(), type: "application/octet-stream" })).status).toBe(201);
  });

  it("refuses files that are not JPEG or WebP, and stores nothing", async () => {
    for (const [photo, type] of [
      [heic(), "image/heic"],
      [png(), "image/png"],
      [png(), "image/jpeg"],
      [new TextEncoder().encode("<script>alert(1)</script>"), "image/jpeg"],
    ] as const) {
      const response = await register(hostCookie, { broughtBy: ada.id, photo, type });
      expect(response.status).toBe(415);
      expect((await response.json()).error).toBe("unsupported-photo-type");
    }
    expect(photos.keys()).toEqual([]);
  });

  it("refuses a photo that is missing, empty or too big", async () => {
    const missing = await register(hostCookie, { broughtBy: ada.id, photo: null });
    expect(missing.status).toBe(422);
    expect((await missing.json()).error).toBe("photo-required");

    expect((await register(hostCookie, { broughtBy: ada.id, photo: new Uint8Array() })).status).toBe(422);

    const huge = jpeg(MAX_PHOTO_BYTES);
    const tooBig = await register(hostCookie, { broughtBy: ada.id, photo: huge });
    expect(tooBig.status).toBe(413);
    expect((await tooBig.json()).error).toBe("photo-too-large");
    expect(photos.keys()).toEqual([]);
  });

  it("refuses a body that is not a form", async () => {
    const response = await registerGift(deps, withCookie(hostCookie, `/api/games/${gameId}/gifts`, "POST", "{}", true), gameId);
    expect(response.status).toBe(400);
  });

  it("tags only a person in this game as having brought the gift", async () => {
    const other = await newGame((await insertHost("other@example.com")).hostId);
    const stranger = await seat(other, "Zed");

    // Dee has not chosen a name, so is not in the game yet: tagging her would make a player nobody can see.
    for (const broughtBy of [dee.id, stranger.id, "not-a-uuid", ""]) {
      const response = await register(hostCookie, { broughtBy });
      expect(response.status, broughtBy).toBe(422);
      expect((await response.json()).error).toBe("unknown-member");
    }
    expect(photos.keys()).toEqual([]);
  });

  it("does not tag someone who has removed themselves", async () => {
    await deps.db.update(members).set({ removedAt: START }).where(eq(members.id, bob.id));
    expect((await register(hostCookie, { broughtBy: bob.id })).status).toBe(422);
  });

  it("rejects over-long alt text and cleans up the photo it had already stored", async () => {
    const response = await register(hostCookie, { broughtBy: ada.id, altText: "x".repeat(501) });
    expect(response.status).toBe(422);
    expect((await response.json()).error).toBe("alt-text-too-long");
    expect(photos.keys()).toEqual([]);
  });

  it("is refused to players, to signed-out visitors and to hosts of other games", async () => {
    expect((await register(ada.cookie, { broughtBy: ada.id })).status).toBe(403);
    expect((await register(cy.cookie, { broughtBy: ada.id })).status).toBe(403);
    expect((await register(null, { broughtBy: ada.id })).status).toBe(401);

    const otherHost = await insertHost("other@example.com");
    expect((await register(otherHost.cookie, { broughtBy: ada.id })).status).toBe(404);
    expect(photos.keys()).toEqual([]);
  });

  it("is refused to a helper of another game", async () => {
    const otherHost = await insertHost("other@example.com");
    const otherGame = await newGame(otherHost.hostId);
    const otherHelper = await seat(otherGame, "Hana");
    await makeHelper(otherHelper, otherGame, otherHost.hostId);

    expect((await register(otherHelper.cookie, { broughtBy: ada.id })).status).toBe(404);
  });

  it("is refused once the game has ended or for an unknown game", async () => {
    await deps.db.update(games).set({ endedAt: START }).where(eq(games.id, gameId));
    expect((await register(hostCookie, { broughtBy: ada.id })).status).toBe(404);
    expect((await register(hostCookie, { broughtBy: ada.id }, "nope")).status).toBe(404);
  });

  it("stores the gift in the game's event log without the photo bytes", async () => {
    await registered(hostCookie, { broughtBy: ada.id });
    const events = await deps.db.select().from(gameEvents).where(eq(gameEvents.gameId, gameId));
    const event = events.find((e) => e.type === "GiftRegistered")!.payload as Record<string, unknown>;
    expect(event).toMatchObject({ number: 1, label: "Gift 1", broughtBy: ada.id });
    expect(JSON.stringify(event).length).toBeLessThan(1000);
  });
});

describe("brought-by is hidden from players", () => {
  it("never appears in what a player is sent", async () => {
    await registered(hostCookie, { broughtBy: ada.id });

    const gifts = await mine(bob.cookie);
    expect(gifts.status).toBe(200);
    const body = JSON.stringify(await gifts.json());
    expect(body).not.toContain(ada.id);
    expect(body).not.toContain("Ada");
    expect(body).not.toMatch(/broughtBy|brought/i);
  });

  it("is hidden even from the player who brought it, and it is absent from the board", async () => {
    await registered(hostCookie, { broughtBy: ada.id });

    expect(JSON.stringify(await (await mine(ada.cookie)).json())).not.toMatch(/brought/i);
    const me = JSON.stringify(await (await getMe(deps, withCookie(bob.cookie, "/api/me", "GET"))).json());
    expect(me).toContain("Gift 1");
    expect(me).not.toMatch(/brought/i);
    expect(me).not.toContain("photoKey");
    expect(me).not.toContain(photos.keys()[0]!);
  });

  it("is hidden from helpers, who only see the label, alt text and photo", async () => {
    await registered(hostCookie, { broughtBy: ada.id });
    const { gifts } = await (await list(helper.cookie)).json();
    const body = JSON.stringify(gifts);
    expect(body).toContain("Gift 1");
    expect(body).not.toMatch(/brought/i);
    expect(body).not.toContain("Ada");
    expect(body).not.toContain(ada.id);
  });

  it("is shown to the host, who can see who brought each gift", async () => {
    await registered(hostCookie, { broughtBy: ada.id });
    await registered(hostCookie, { broughtBy: bob.id });

    const { gifts } = await (await list(hostCookie)).json();
    expect(gifts.map((g: { broughtBy: unknown }) => g.broughtBy)).toEqual([
      { id: ada.id, displayName: "Ada" },
      { id: bob.id, displayName: "Bob" },
    ]);
  });

  it("lists the people in the game for the host and helpers to choose from: named, whether or not they play yet", async () => {
    for (const cookie of [hostCookie, helper.cookie]) {
      const { players } = await (await list(cookie)).json();
      expect(players.map((p: { displayName: string }) => p.displayName).sort()).toEqual(["Ada", "Bob", "Cy", "Hana", "Host"]);
      expect(Object.keys(players[0]).sort()).toEqual(["displayName", "host", "id"]);
    }
  });

  it("keeps the gift list from players who are not helpers", async () => {
    expect((await list(ada.cookie)).status).toBe(403);
    expect((await list(null)).status).toBe(401);
  });
});

describe("serving photos by short-lived signed URL", () => {
  it("gives each gift a signed URL that lasts 15 minutes", async () => {
    const gift = await registered();
    const url = new URL(gift.photoUrl, "http://localhost");

    expect(url.pathname).toBe(`/api/games/${gameId}/gifts/1/photo`);
    expect(Number(url.searchParams.get("exp"))).toBe(START.getTime() + 15 * 60 * 1000);
    expect(url.searchParams.get("sig")).toMatch(/^[\w-]{20,}$/);
    expect(PHOTO_URL_MS).toBe(15 * 60 * 1000);
    expect((gift as { photoExpiresAt?: string }).photoExpiresAt).toBe(new Date(START.getTime() + 15 * 60 * 1000).toISOString());
  });

  it("serves the photo to members of the game, the helpers and the host", async () => {
    const gift = await registered(hostCookie, { broughtBy: ada.id, photo: jpeg(40) });
    const expected = jpeg(40);

    for (const cookie of [ada.cookie, bob.cookie, cy.cookie, helper.cookie, hostCookie]) {
      const response = await fetchPhoto(cookie, gift.photoUrl);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("image/jpeg");
      expect(new Uint8Array(await response.arrayBuffer())).toEqual(expected);
    }
  });

  it("serves WebP as WebP and tells the browser not to guess or share it", async () => {
    const gift = await registered(hostCookie, { broughtBy: ada.id, photo: webp(), type: "image/webp" });
    const response = await fetchPhoto(bob.cookie, gift.photoUrl);

    expect(response.headers.get("content-type")).toBe("image/webp");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("cache-control")).toMatch(/\bprivate\b/);
    expect(response.headers.get("cache-control")).not.toMatch(/\bpublic\b/);
  });

  it("tells the browser to stop reusing a photo no later than its link expires", async () => {
    const gift = await registered();
    const maxAge = (response: Response) => Number(/max-age=(\d+)/.exec(response.headers.get("cache-control") ?? "")?.[1]);

    expect(maxAge(await fetchPhoto(bob.cookie, gift.photoUrl))).toBe(300);
    clock = new Date(START.getTime() + 14 * 60 * 1000 + 30 * 1000);
    expect(maxAge(await fetchPhoto(bob.cookie, gift.photoUrl))).toBe(30);
  });

  it("stops working after 15 minutes, and a fresh list gives a fresh URL", async () => {
    const gift = await registered();
    clock = new Date(START.getTime() + 15 * 60 * 1000 - 1);
    expect((await fetchPhoto(bob.cookie, gift.photoUrl)).status).toBe(200);

    clock = new Date(START.getTime() + 15 * 60 * 1000 + 1);
    const late = await fetchPhoto(bob.cookie, gift.photoUrl);
    expect(late.status).toBe(403);
    expect((await late.json()).error).toBe("invalid-link");

    const fresh = (await (await mine(bob.cookie)).json()).gifts[0].photoUrl;
    expect(fresh).not.toBe(gift.photoUrl);
    expect((await fetchPhoto(bob.cookie, fresh)).status).toBe(200);
  });

  it("refuses a URL whose signature, expiry or gift number was changed", async () => {
    await registered();
    const second = await registered(hostCookie, { broughtBy: bob.id });
    const url = new URL(second.photoUrl, "http://localhost");

    const badSig = new URL(url);
    badSig.searchParams.set("sig", "A".repeat(43));
    const longer = new URL(url);
    longer.searchParams.set("exp", String(Number(url.searchParams.get("exp")) + 60_000));
    const otherGift = new URL(url);
    otherGift.pathname = otherGift.pathname.replace("/gifts/2/", "/gifts/1/");
    const unsigned = new URL(url);
    unsigned.searchParams.delete("sig");

    for (const tampered of [badSig, longer, otherGift, unsigned]) {
      const response = await fetchPhoto(bob.cookie, tampered.pathname + tampered.search);
      expect(response.status, tampered.toString()).toBe(403);
    }
  });

  it("needs a signed-in member of that game, even with a valid signature", async () => {
    const gift = await registered();
    expect((await fetchPhoto(null, gift.photoUrl)).status).toBe(401);

    const otherHost = await insertHost("other@example.com");
    const otherGame = await newGame(otherHost.hostId);
    const outsider = await seat(otherGame, "Zed");
    expect((await fetchPhoto(outsider.cookie, gift.photoUrl)).status).toBe(404);
    expect((await fetchPhoto(otherHost.cookie, gift.photoUrl)).status).toBe(404);
  });

  it("stops serving to a member who has removed themselves", async () => {
    const gift = await registered();
    await deps.db.update(members).set({ removedAt: START }).where(eq(members.id, bob.id));
    expect((await fetchPhoto(bob.cookie, gift.photoUrl)).status).toBe(401);
  });

  it("answers the same for a gift whose photo has gone missing as for one that never existed", async () => {
    const gift = await registered();
    photos.reset();
    expect((await fetchPhoto(bob.cookie, gift.photoUrl)).status).toBe(404);
  });

  it("gives players the labels, alt text and signed URLs of every gift", async () => {
    await registered(hostCookie, { broughtBy: ada.id, altText: "Red box" });
    await registered(hostCookie, { broughtBy: bob.id });

    const { gifts } = await (await mine(cy.cookie)).json();
    expect(gifts).toHaveLength(2);
    expect(gifts[0]).toMatchObject({ number: 1, label: "Gift 1", altText: "Red box" });
    expect(gifts[1]).toMatchObject({ number: 2, label: "Gift 2", altText: "" });
    expect(Object.keys(gifts[0]).sort()).toEqual(["altText", "label", "number", "photoExpiresAt", "photoUrl"]);
    expect((await mine(null)).status).toBe(401);
  });

  it("never shows a player another game's gifts", async () => {
    await registered();
    const otherHost = await insertHost("other@example.com");
    const outsider = await seat(await newGame(otherHost.hostId), "Zed");
    expect((await (await mine(outsider.cookie)).json()).gifts).toEqual([]);
  });
});

describe("alt text", () => {
  it("can be added and changed by helpers and the host at any time, including mid-turn", async () => {
    await registered();

    expect((await setAlt(helper.cookie, 1, "A tall red box")).status).toBe(200);
    expect((await (await mine(bob.cookie)).json()).gifts[0].altText).toBe("A tall red box");

    expect((await setAlt(hostCookie, 1, "Red box, gold ribbon")).status).toBe(200);
    expect((await (await mine(bob.cookie)).json()).gifts[0].altText).toBe("Red box, gold ribbon");

    await deps.db
      .insert(gameEvents)
      .values({
        gameId,
        seq: (await deps.db.select().from(gameEvents).where(eq(gameEvents.gameId, gameId))).length + 1,
        type: "TurnStarted",
        payload: { type: "TurnStarted", memberId: bob.id, at: START.toISOString() },
      });
    expect((await setAlt(helper.cookie, 1, "Still a red box")).status).toBe(200);
  });

  it("returns the updated gift and can clear the text", async () => {
    await registered(hostCookie, { broughtBy: ada.id, altText: "Old" });
    const changed = await setAlt(helper.cookie, 1, "  New text  ");
    expect((await changed.json()).gift).toMatchObject({ number: 1, altText: "New text" });

    const cleared = await setAlt(helper.cookie, 1, "");
    expect((await cleared.json()).gift.altText).toBe("");
  });

  it("is refused to players and to signed-out visitors", async () => {
    await registered();
    expect((await setAlt(ada.cookie, 1, "x")).status).toBe(403);
    expect((await setAlt(null, 1, "x")).status).toBe(401);
    expect((await (await mine(bob.cookie)).json()).gifts[0].altText).toBe("");
  });

  it("is refused to staff of another game", async () => {
    await registered();
    const otherHost = await insertHost("other@example.com");
    expect((await setAlt(otherHost.cookie, 1, "x")).status).toBe(404);
  });

  it("rejects an unknown gift, text that is not a string, unchanged text and over-long text", async () => {
    await registered();
    const unknown = await setAlt(hostCookie, 9, "x");
    expect(unknown.status).toBe(422);
    expect((await unknown.json()).error).toBe("unknown-gift");

    expect((await setAlt(hostCookie, 1, 42)).status).toBe(422);
    expect((await setAlt(hostCookie, 1, "")).status).toBe(422);
    expect((await (await setAlt(hostCookie, 1, "x".repeat(501))).json()).error).toBe("alt-text-too-long");
  });

  it("rejects a gift number that is not a number", async () => {
    const response = await setGiftAltText(
      deps,
      withCookie(hostCookie, `/api/games/${gameId}/gifts/abc`, "PATCH", JSON.stringify({ altText: "x" }), true),
      gameId,
      "abc",
    );
    expect(response.status).toBe(404);
  });
});
