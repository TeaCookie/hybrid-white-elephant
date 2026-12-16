import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { hostSessions, hosts, memberSessions, members } from "@/db/schema";
import { createTestDeps, jsonRequest } from "../../tests/support";
import { jpeg, png } from "../../tests/photo-fixtures";
import { SESSION_COOKIE } from "./accounts";
import { getDashboard } from "./dashboard";
import { runDraw } from "./draw";
import { getGiftPhoto, registerGift } from "./gifts";
import { createGame, getHostGame } from "./handlers";
import { appointHelper, MEMBER_COOKIE } from "./members";
import { hashToken } from "./passwords";
import { confirmPick, pickGift, stealGift } from "./picks";

const START = new Date("2026-12-08T09:00:00Z");
const { deps, photos, close } = createTestDeps(START);

type Seat = { id: string; cookie: string; name: string };

let hostId: string;
let hostCookie: string;
let gameId: string;
let ada: Seat; // a player once a gift is registered for them
let bob: Seat; // likewise
let hana: Seat; // likewise
let cy: Seat; // does not play; the helper

/** Ada, Bob and Hana in draw order, once the game has been started. */
let order: Seat[];

beforeEach(async () => {
  photos.reset();
  await deps.db.execute(sql`TRUNCATE hosts CASCADE`);
  ({ hostId, cookie: hostCookie } = await insertHost("host@example.com"));
  gameId = await newGame(hostId);
  ada = await seat(gameId, "Ada");
  bob = await seat(gameId, "Bob");
  hana = await seat(gameId, "Hana");
  cy = await seat(gameId, "Cy");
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

function withCookie(cookie: string | null, url: string, method: string, body?: BodyInit): Request {
  const headers: Record<string, string> = {};
  if (cookie) headers.cookie = cookie;
  return new Request(`http://localhost${url}`, { method, headers, body });
}

async function hostVersion(): Promise<number> {
  return (await (await getHostGame(deps, hostId, gameId)).json()).board.version;
}

/** Registers three gifts, appoints Cy as the helper, runs the draw and records the draw order as seats. */
async function startGame(seed = "sleigh-bells") {
  for (const bringer of [ada, bob, hana]) {
    const form = new FormData();
    form.set("photo", new File([jpeg() as BlobPart], "gift.jpg", { type: "image/jpeg" }));
    form.set("broughtBy", bringer.id);
    const response = await registerGift(deps, withCookie(hostCookie, `/api/games/${gameId}/gifts`, "POST", form), gameId);
    expect(response.status).toBe(201);
  }
  const appointed = await appointHelper(
    deps,
    hostId,
    gameId,
    jsonRequest(`/api/games/${gameId}/helpers`, "POST", { version: await hostVersion(), memberId: cy.id }),
  );
  expect(appointed.status).toBe(200);
  const drawn = await runDraw(deps, hostId, gameId, jsonRequest(`/api/games/${gameId}/draw`, "POST", { seed, version: await hostVersion() }));
  expect(drawn.status).toBe(200);
  const seats = [ada, bob, hana];
  order = (await drawn.json()).draw.order.map((p: { memberId: string }) => seats.find((s) => s.id === p.memberId)!);
}

type Dashboard = {
  viewer: { memberId: string; role: string };
  version: number;
  upNow: { memberId: string; displayName: string | null } | null;
  pendingPick: { memberId: string; displayName: string | null; giftNumber: number } | null;
  turnClockRunning: boolean;
  turnStartedAt: string | null;
  gifts: {
    number: number;
    photoUrl: string;
    opened: boolean;
    pending: boolean;
    holder: { memberId: string; displayName: string | null } | null;
    photoToFollow: boolean;
    openedPhotoUrl: string | null;
    stealCount: number;
    locked: boolean;
    steal: { allowed: true } | { allowed: false; reason: string; message: string } | null;
  }[];
};

async function dashboard(cookie: string | null = ada.cookie): Promise<Dashboard> {
  const response = await getDashboard(deps, withCookie(cookie, `/api/games/${gameId}/dashboard`, "GET"), gameId);
  expect(response.status).toBe(200);
  return response.json();
}

/** A player picks a gift, based on the game as it stands unless a version is given. */
async function pick(who: Seat, giftNumber: unknown, version?: number) {
  const based = version ?? (await dashboard(who.cookie)).version;
  return pickGift(deps, withCookie(who.cookie, `/api/games/${gameId}/picks`, "POST", JSON.stringify({ giftNumber, version: based })), gameId);
}

describe("picking a gift", () => {
  it("shows the player's pick as pending on the board, with the turn still theirs", async () => {
    await startGame();
    const first = order[0]!;

    const response = await pick(first, 2);

    expect(response.status).toBe(200);
    const board = await dashboard();
    expect(board.pendingPick).toEqual({ memberId: first.id, displayName: first.name, giftNumber: 2 });
    expect(board.gifts.find((g) => g.number === 2)).toMatchObject({ pending: true, opened: false, holder: null });
    expect(board.gifts.filter((g) => g.pending)).toHaveLength(1);
    expect(board.upNow?.memberId).toBe(first.id);
  });
});

describe("who may pick, and when", () => {
  it("refuses someone who is not signed in as a member, a host's own session included", async () => {
    await startGame();
    const version = (await dashboard()).version;
    const body = JSON.stringify({ giftNumber: 1, version });

    const nobody = await pickGift(deps, withCookie(null, `/api/games/${gameId}/picks`, "POST", body), gameId);
    const hostOnly = await pickGift(deps, withCookie(hostCookie, `/api/games/${gameId}/picks`, "POST", body), gameId);

    expect(nobody.status).toBe(401);
    expect(hostOnly.status).toBe(401);
    expect((await dashboard()).pendingPick).toBeNull();
  });

  it("treats a member of another game, and a game that does not exist, as not found", async () => {
    await startGame();
    const { hostId: otherHost } = await insertHost("other@example.com");
    const otherGame = await newGame(otherHost);
    const stranger = await seat(otherGame, "Stranger");
    const body = JSON.stringify({ giftNumber: 1, version: 0 });

    const wrongGame = await pickGift(deps, withCookie(stranger.cookie, `/api/games/${gameId}/picks`, "POST", body), gameId);
    const missing = await pickGift(deps, withCookie(stranger.cookie, "/api/games/not-a-game/picks", "POST", body), "not-a-game");

    expect(wrongGame.status).toBe(404);
    expect(missing.status).toBe(404);
    expect((await dashboard()).pendingPick).toBeNull();
  });

  it("refuses a pick from a player whose turn it is not, and changes nothing", async () => {
    await startGame();
    const before = await dashboard();

    const response = await pick(order[1]!, 1);

    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: "not-your-turn" });
    expect(await dashboard()).toEqual(before);
  });

  it("refuses the helper, who is not playing, because it is never their turn", async () => {
    await startGame();

    const response = await pick(cy, 1);

    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: "not-your-turn" });
  });

  it("refuses a second pick while the first is still pending", async () => {
    await startGame();
    expect((await pick(order[0]!, 1)).status).toBe(200);

    const response = await pick(order[0]!, 2);

    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: "pick-already-pending" });
    expect((await dashboard()).pendingPick?.giftNumber).toBe(1);
  });

  it("refuses a gift that is not in the game, however the number is written", async () => {
    await startGame();
    for (const giftNumber of [9, 0, 1.5, "1", null]) {
      const response = await pick(order[0]!, giftNumber);
      expect(response.status).toBe(422);
      expect(await response.json()).toEqual({ error: "unknown-gift" });
    }
    expect((await dashboard()).pendingPick).toBeNull();
  });

  it("refuses a request without a usable game version or body", async () => {
    await startGame();
    const first = order[0]!;
    const send = (body: string) => pickGift(deps, withCookie(first.cookie, `/api/games/${gameId}/picks`, "POST", body), gameId);

    expect((await send("not json")).status).toBe(400);
    expect((await send(JSON.stringify({ giftNumber: 1 }))).status).toBe(400);
    expect((await send(JSON.stringify({ giftNumber: 1, version: -1 }))).status).toBe(400);
    expect((await send(JSON.stringify({ giftNumber: 1, version: "3" }))).status).toBe(400);
  });

  it("refuses a pick based on an old version, and returns the latest dashboard with who is up and any pending pick", async () => {
    await startGame();
    const seen = (await dashboard()).version;
    expect((await pick(order[0]!, 3, seen)).status).toBe(200);

    const stale = await pick(order[0]!, 1, seen);

    expect(stale.status).toBe(409);
    const body = await stale.json();
    expect(body.error).toBe("stale-version");
    expect(body.dashboard.version).toBe(seen + 1);
    expect(body.dashboard.pendingPick).toEqual({ memberId: order[0]!.id, displayName: order[0]!.name, giftNumber: 3 });
    expect(body.dashboard.upNow.memberId).toBe(order[0]!.id);
  });

  it("never shows who brought a gift, even in the answer to a pick", async () => {
    await startGame();

    const text = await (await pick(order[0]!, 1)).text();

    expect(text).not.toMatch(/broughtBy/i);
    expect(text).not.toContain("photoKey");
  });
});

/** What a helper or the host sends to confirm: a photo of the opened gift, or the photo-to-follow placeholder. */
type Confirmation = { photo?: Uint8Array | null; placeholder?: boolean; version?: number; photoType?: string };

async function confirm(cookie: string | null, options: Confirmation = {}, game = gameId) {
  const form = new FormData();
  form.set("version", String(options.version ?? (await dashboard()).version));
  if (options.photo !== null) {
    const photo = options.photo ?? jpeg();
    form.set("photo", new File([photo as BlobPart], "opened.jpg", { type: options.photoType ?? "image/jpeg" }));
  }
  if (options.placeholder) form.set("placeholder", "true");
  return confirmPick(deps, withCookie(cookie, `/api/games/${game}/picks/confirm`, "POST", form), game);
}

describe("confirming a pick", () => {
  it("opens the gift for the picker with its photo, and starts the next player's turn", async () => {
    await startGame();
    const [first, second] = order as [Seat, Seat, Seat];
    expect((await pick(first, 2)).status).toBe(200);

    const response = await confirm(cy.cookie);

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.dashboard.pendingPick).toBeNull();
    expect(body.dashboard.upNow).toEqual({ memberId: second.id, displayName: second.name });
    expect(body.dashboard.gifts.find((g: { number: number }) => g.number === 2)).toMatchObject({
      opened: true,
      pending: false,
      holder: { memberId: first.id, displayName: first.name },
      photoToFollow: false,
    });
    // The same board a poll returns; only who is asking differs (the helper confirmed, Ada polls).
    const polled = await dashboard();
    expect(polled).toEqual({ ...body.dashboard, viewer: polled.viewer });
    expect(photos.keys().filter((key) => key.startsWith(`games/${gameId}/opened/`))).toHaveLength(1);
  });

  it("accepts a photo-to-follow placeholder from the host and from a helper, and stores no photo", async () => {
    await startGame();
    const [first, second] = order as [Seat, Seat, Seat];

    expect((await pick(first, 1)).status).toBe(200);
    const byHost = await confirm(hostCookie, { photo: null, placeholder: true });
    expect(byHost.status).toBe(200);

    expect((await pick(second, 3)).status).toBe(200);
    const byHelper = await confirm(cy.cookie, { photo: null, placeholder: true });
    expect(byHelper.status).toBe(200);

    const board = await dashboard();
    expect(board.gifts.find((g) => g.number === 1)).toMatchObject({ opened: true, holder: { memberId: first.id }, photoToFollow: true });
    expect(board.gifts.find((g) => g.number === 3)).toMatchObject({ opened: true, holder: { memberId: second.id }, photoToFollow: true });
    expect(board.gifts.find((g) => g.number === 1)?.openedPhotoUrl ?? null).toBeNull();
    expect(photos.keys().filter((key) => key.includes("/opened/"))).toEqual([]);
  });
});

describe("what a confirmation must carry", () => {
  const opened = () => photos.keys().filter((key) => key.includes("/opened/"));

  async function withPendingPick() {
    await startGame();
    expect((await pick(order[0]!, 1)).status).toBe(200);
    return dashboard();
  }

  it("needs either a photo or the placeholder, and changes nothing without one", async () => {
    const before = await withPendingPick();

    const response = await confirm(cy.cookie, { photo: null });

    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: "photo-required" });
    expect(await dashboard()).toEqual(before);
  });

  it("does not take a photo and the placeholder together", async () => {
    const before = await withPendingPick();

    const response = await confirm(cy.cookie, { placeholder: true });

    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: "photo-and-placeholder" });
    expect(await dashboard()).toEqual(before);
    expect(opened()).toEqual([]);
  });

  it("treats an empty file as no photo", async () => {
    const before = await withPendingPick();

    const response = await confirm(cy.cookie, { photo: new Uint8Array(0) });

    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: "photo-required" });
    expect(await dashboard()).toEqual(before);
  });

  it("accepts only JPEG or WebP, judged by the file's own bytes", async () => {
    const before = await withPendingPick();

    const response = await confirm(cy.cookie, { photo: png(), photoType: "image/jpeg" });

    expect(response.status).toBe(415);
    expect(await response.json()).toEqual({ error: "unsupported-photo-type" });
    expect(await dashboard()).toEqual(before);
    expect(opened()).toEqual([]);
  });

  it("refuses a photo over the size limit", async () => {
    const before = await withPendingPick();
    const tooBig = new Uint8Array(4 * 1024 * 1024 + 1);
    tooBig.set(jpeg());

    const response = await confirm(cy.cookie, { photo: tooBig });

    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({ error: "photo-too-large" });
    expect(await dashboard()).toEqual(before);
    expect(opened()).toEqual([]);
  });

  it("needs the game version the confirmer was looking at", async () => {
    await withPendingPick();
    const send = (version?: string) => {
      const form = new FormData();
      if (version !== undefined) form.set("version", version);
      form.set("photo", new File([jpeg() as BlobPart], "opened.jpg", { type: "image/jpeg" }));
      return confirmPick(deps, withCookie(cy.cookie, `/api/games/${gameId}/picks/confirm`, "POST", form), gameId);
    };

    expect((await send()).status).toBe(400);
    expect((await send("-1")).status).toBe(400);
    expect((await send("soon")).status).toBe(400);
    expect(opened()).toEqual([]);
  });

  it("does not keep the photo when there was no pick to confirm", async () => {
    await startGame();

    const response = await confirm(cy.cookie);

    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: "no-pending-pick" });
    expect(opened()).toEqual([]);
  });
});

describe("who may confirm a pick", () => {
  it("refuses a player, even one with a pick pending, and anyone not signed in", async () => {
    await startGame();
    const [first, second] = order as [Seat, Seat, Seat];
    expect((await pick(first, 1)).status).toBe(200);
    const before = await dashboard();

    const byPicker = await confirm(first.cookie, { placeholder: true, photo: null });
    const byOtherPlayer = await confirm(second.cookie, { placeholder: true, photo: null });
    const byNobody = await confirm(null, { placeholder: true, photo: null });

    expect(byPicker.status).toBe(403);
    expect(await byPicker.json()).toEqual({ error: "not-permitted" });
    expect(byOtherPlayer.status).toBe(403);
    expect(byNobody.status).toBe(401);
    expect(await dashboard()).toEqual(before);
  });

  it("treats a helper from another game as not found", async () => {
    await startGame();
    expect((await pick(order[0]!, 1)).status).toBe(200);
    const { hostId: otherHost } = await insertHost("other@example.com");
    const otherGame = await newGame(otherHost);
    const stranger = await seat(otherGame, "Stranger");

    const response = await confirm(stranger.cookie, { placeholder: true, photo: null });

    expect(response.status).toBe(404);
  });

  it("never lets the active player confirm their own pick, even when they are a helper", async () => {
    await startGame();
    const first = order[0]!;
    // The player who is up is also appointed a helper.
    const appointed = await appointHelper(
      deps,
      hostId,
      gameId,
      jsonRequest(`/api/games/${gameId}/helpers`, "POST", { version: await hostVersion(), memberId: first.id }),
    );
    expect(appointed.status).toBe(200);
    expect((await pick(first, 1)).status).toBe(200);
    const before = await dashboard();

    const own = await confirm(first.cookie, { placeholder: true, photo: null });

    expect(own.status).toBe(422);
    expect(await own.json()).toEqual({ error: "self-oversight" });
    expect(await dashboard()).toEqual(before);
    expect(photos.keys().filter((key) => key.includes("/opened/"))).toEqual([]);

    // Someone else can still confirm it.
    expect((await confirm(cy.cookie, { placeholder: true, photo: null })).status).toBe(200);
  });

  it("never lets the host confirm their own pick when they are also playing, signed in as both", async () => {
    await startGame();
    const first = order[0]!;
    expect((await pick(first, 1)).status).toBe(200);
    const before = await dashboard();
    // One browser holding the host's session and the player's seat, as when the host plays too.
    const hostAndPlayer = `${hostCookie}; ${first.cookie}`;

    const own = await confirm(hostAndPlayer, { placeholder: true, photo: null });

    expect(own.status).toBe(422);
    expect(await own.json()).toEqual({ error: "self-oversight" });
    expect(await dashboard()).toEqual(before);
    // The same host, not signed in to that seat, can still confirm it.
    expect((await confirm(hostCookie, { placeholder: true, photo: null })).status).toBe(200);
  });

  it("refuses a second confirmation of the same pick from a stale screen, and returns the latest dashboard", async () => {
    await startGame();
    const [first, second] = order as [Seat, Seat, Seat];
    expect((await pick(first, 1)).status).toBe(200);
    const seenByBoth = (await dashboard()).version;
    expect((await confirm(cy.cookie, { version: seenByBoth })).status).toBe(200);

    const late = await confirm(hostCookie, { version: seenByBoth });

    expect(late.status).toBe(409);
    const body = await late.json();
    expect(body.error).toBe("stale-version");
    expect(body.dashboard.pendingPick).toBeNull();
    expect(body.dashboard.upNow.memberId).toBe(second.id);
    expect(body.dashboard.gifts.find((g: { number: number }) => g.number === 1)).toMatchObject({ opened: true, holder: { memberId: first.id } });
    // The late photo was not kept: only the first confirmation's photo is stored.
    expect(photos.keys().filter((key) => key.includes("/opened/"))).toHaveLength(1);
  });
});

describe("the turn clock", () => {
  const realNow = deps.now;
  afterEach(() => {
    deps.now = realNow;
  });
  const at = (iso: string) => {
    deps.now = () => new Date(iso);
  };

  it("runs while the player is choosing, stops at the pick, and starts for the next player only at confirmation", async () => {
    await startGame();
    const [first, second] = order as [Seat, Seat, Seat];

    const choosing = await dashboard();
    expect(choosing).toMatchObject({ turnClockRunning: true, turnStartedAt: START.toISOString(), upNow: { memberId: first.id } });

    at("2026-12-08T10:00:00Z");
    expect((await pick(first, 1)).status).toBe(200);
    const pending = await dashboard();
    expect(pending).toMatchObject({ turnClockRunning: false, turnStartedAt: START.toISOString(), upNow: { memberId: first.id } });

    // Days may pass before anyone opens the gift. The next player's turn begins only when it is confirmed.
    at("2026-12-10T15:30:00Z");
    expect((await confirm(cy.cookie)).status).toBe(200);
    const next = await dashboard();
    expect(next).toMatchObject({
      turnClockRunning: true,
      turnStartedAt: "2026-12-10T15:30:00.000Z",
      upNow: { memberId: second.id },
      pendingPick: null,
    });
  });
});

describe("the photo of an opened gift", () => {
  async function fetchPhoto(cookie: string | null, url: string, number = 1) {
    return getGiftPhoto(deps, withCookie(cookie, url, "GET"), gameId, String(number));
  }

  it("is shown only once the gift is opened, and only when a photo was taken", async () => {
    await startGame();
    const [first, second] = order as [Seat, Seat, Seat];
    expect((await dashboard()).gifts.map((g) => g.openedPhotoUrl)).toEqual([null, null, null]);

    expect((await pick(first, 1)).status).toBe(200);
    expect((await dashboard()).gifts.find((g) => g.number === 1)?.openedPhotoUrl).toBeNull();
    expect((await confirm(cy.cookie)).status).toBe(200);
    expect((await pick(second, 2)).status).toBe(200);
    expect((await confirm(cy.cookie, { photo: null, placeholder: true })).status).toBe(200);

    const board = await dashboard();
    expect(board.gifts.find((g) => g.number === 1)?.openedPhotoUrl).toMatch(
      new RegExp(`^/api/games/${gameId}/gifts/1/photo\\?kind=opened&exp=\\d+&sig=`),
    );
    expect(board.gifts.find((g) => g.number === 2)?.openedPhotoUrl).toBeNull();
    expect(board.gifts.find((g) => g.number === 3)?.openedPhotoUrl).toBeNull();
  });

  it("is served to members of the game, apart from the wrapped photo the gift was registered with", async () => {
    await startGame();
    const opened = jpeg(40);
    expect((await pick(order[0]!, 1)).status).toBe(200);
    expect((await confirm(cy.cookie, { photo: opened })).status).toBe(200);
    const gift = (await dashboard()).gifts.find((g) => g.number === 1)! as Dashboard["gifts"][number] & { openedPhotoUrl: string };

    const openedResponse = await fetchPhoto(bob.cookie, gift.openedPhotoUrl);
    const wrappedResponse = await fetchPhoto(bob.cookie, gift.photoUrl);

    expect(openedResponse.status).toBe(200);
    expect(openedResponse.headers.get("content-type")).toBe("image/jpeg");
    expect(new Uint8Array(await openedResponse.arrayBuffer())).toEqual(opened);
    expect(wrappedResponse.status).toBe(200);
    expect(new Uint8Array(await wrappedResponse.arrayBuffer())).toEqual(jpeg());
  });

  it("is not served to anyone outside the game, or through a link that was altered", async () => {
    await startGame();
    expect((await pick(order[0]!, 1)).status).toBe(200);
    expect((await confirm(cy.cookie)).status).toBe(200);
    const gift = (await dashboard()).gifts.find((g) => g.number === 1)! as Dashboard["gifts"][number] & { openedPhotoUrl: string };
    const { hostId: otherHost } = await insertHost("other@example.com");
    const stranger = await seat(await newGame(otherHost), "Stranger");

    expect((await fetchPhoto(null, gift.openedPhotoUrl)).status).toBe(401);
    expect((await fetchPhoto(stranger.cookie, gift.openedPhotoUrl)).status).toBe(404);
    // The wrapped photo's signature does not open the opened photo, and the other way round.
    const wrappedSig = new URL(gift.photoUrl, "http://localhost").searchParams.get("sig");
    const swapped = gift.openedPhotoUrl.replace(/sig=[^&]+/, `sig=${wrappedSig}`);
    expect((await fetchPhoto(bob.cookie, swapped)).status).toBe(403);
    expect((await fetchPhoto(bob.cookie, gift.photoUrl.replace("/photo?", "/photo?kind=opened&"))).status).toBe(403);
    expect((await fetchPhoto(bob.cookie, gift.openedPhotoUrl.replace("kind=opened", "kind=secret"))).status).toBe(403);
  });

  it("has no link for a gift opened with a placeholder, and a forged link to it is refused", async () => {
    await startGame();
    expect((await pick(order[0]!, 1)).status).toBe(200);
    expect((await confirm(cy.cookie, { photo: null, placeholder: true })).status).toBe(200);
    // A well-formed, correctly signed link to a photo that does not exist yet finds nothing.
    const wrapped = (await dashboard()).gifts.find((g) => g.number === 1)! as Dashboard["gifts"][number];
    const forged = new URL(wrapped.photoUrl, "http://localhost");
    forged.searchParams.set("kind", "opened");

    expect((await fetchPhoto(bob.cookie, `${forged.pathname}${forged.search}`)).status).toBe(403);
  });
});

describe("stealing a gift", () => {
  async function steal(who: Seat, giftNumber: unknown, version?: number) {
    const based = version ?? (await dashboard(who.cookie)).version;
    return stealGift(deps, withCookie(who.cookie, `/api/games/${gameId}/steals`, "POST", JSON.stringify({ giftNumber, version: based })), gameId);
  }

  /** The player picks the gift and the helper confirms it. */
  async function open(who: Seat, giftNumber: number) {
    expect((await pick(who, giftNumber)).status).toBe(200);
    const form = new FormData();
    form.set("version", String((await dashboard()).version));
    form.set("placeholder", "true");
    const response = await confirmPick(deps, withCookie(cy.cookie, `/api/games/${gameId}/picks/confirm`, "POST", form), gameId);
    expect(response.status).toBe(200);
  }

  const gift = (board: Dashboard, number: number) => board.gifts.find((g) => g.number === number)!;

  it("moves the gift at once, puts the stolen-from player up and then resumes the order", async () => {
    await startGame();
    const [first, second, third] = order as [Seat, Seat, Seat];
    await open(first, 1);
    expect(gift(await dashboard(), 1).steal).toEqual({ allowed: true });

    const response = await steal(second, 1);

    expect(response.status).toBe(200);
    const board = await dashboard();
    const action = (await response.json()).dashboard;
    // The same board a poll returns; only who is asking differs (the stealer acted, Ada polls).
    expect(action).toEqual({ ...board, viewer: action.viewer });
    expect(gift(board, 1)).toMatchObject({ holder: { memberId: second.id }, stealCount: 1, locked: false });
    expect(board.upNow?.memberId).toBe(first.id);
    expect(board.turnClockRunning).toBe(true);

    await open(first, 2);
    expect((await dashboard()).upNow?.memberId).toBe(third.id);
  });

  it("says in plain language why a steal is blocked, on the board and in the refusal, and changes nothing", async () => {
    await startGame();
    const [first, second] = order as [Seat, Seat];
    await open(first, 1);
    expect((await steal(second, 1)).status).toBe(200);
    const before = await dashboard();
    const message = "You can't steal this gift straight back from the player who just took it from you.";
    expect(gift(before, 1).steal).toEqual({ allowed: false, reason: "steal-back-not-allowed", message });
    expect(gift(before, 2).steal).toBeNull();

    const response = await steal(first, 1);

    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: "steal-back-not-allowed", message });
    expect(await dashboard()).toEqual(before);
  });

  it("explains refusals that are not about the rules too", async () => {
    await startGame();
    const response = await steal(order[0]!, 1);
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({
      error: "gift-not-opened",
      message: "This gift hasn't been opened yet, so it can't be stolen. You can pick it instead.",
    });
  });

  it("explains a gift number that is not one", async () => {
    await startGame();
    const response = await steal(order[0]!, "1");
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: "unknown-gift", message: "That gift isn't in this game." });
  });

  it("rejects a stale steal with the latest dashboard", async () => {
    await startGame();
    const [first, second] = order as [Seat, Seat];
    await open(first, 1);

    const response = await steal(second, 1, 0);

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "stale-version", dashboard: await dashboard(second.cookie) });
  });

  it("refuses someone who is not signed in as a member", async () => {
    await startGame();
    const body = JSON.stringify({ giftNumber: 1, version: 0 });
    const response = await stealGift(deps, withCookie(hostCookie, `/api/games/${gameId}/steals`, "POST", body), gameId);
    expect(response.status).toBe(401);
  });
});
