import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { gameEvents, hostSessions, hosts, memberSessions, members } from "@/db/schema";
import { createTestDeps, jsonRequest } from "../../tests/support";
import { jpeg } from "../../tests/photo-fixtures";
import { SESSION_COOKIE } from "./accounts";
import { getDashboard } from "./dashboard";
import { runDraw } from "./draw";
import { registerGift } from "./gifts";
import { createGame, getHostGame } from "./handlers";
import { appointHelper, MEMBER_COOKIE } from "./members";
import { hashToken } from "./passwords";
import { confirmPick, pickGift, stealGift, takeFreeGift } from "./picks";
import { getLog } from "./log";
import { addPlayer, removePlayer, setGiftHolder, setGiftLock, setTurn } from "./host-edits";
import { getUndoStatus, undoStep } from "./undo";

const START = new Date("2026-12-08T09:00:00Z");
const { deps: fixed, photos, close } = createTestDeps(START);
let now = START;
const deps = { ...fixed, now: () => now };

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
  now = START;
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
  version: number;
  upNow: { memberId: string; displayName: string | null } | null;
  pendingPick: { memberId: string; displayName: string | null; giftNumber: number } | null;
  turnClockRunning: boolean;
  turnStartedAt: string | null;
  turnDeadline: string | null;
  upNext: { memberId: string }[];
  doubleMissed?: { memberId: string };
  gifts: {
    number: number;
    photoUrl: string;
    opened: boolean;
    pending: boolean;
    holder: { memberId: string; displayName: string | null } | null;
    photoToFollow: boolean;
    freePick: boolean;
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

async function asHost(handler: typeof setTurn | typeof addPlayer, body: Record<string, unknown>, host = hostId) {
  const version = (await dashboard(hostCookie)).version;
  return handler(deps, host, gameId, jsonRequest(`/api/games/${gameId}/x`, "POST", { version, ...body }));
}

async function asHostOn(handler: typeof setGiftHolder | typeof setGiftLock, body: Record<string, unknown>, giftNumber: number) {
  const version = (await dashboard(hostCookie)).version;
  return handler(deps, hostId, gameId, String(giftNumber), jsonRequest(`/api/games/${gameId}/gifts/${giftNumber}`, "POST", { version, ...body }));
}

async function asHostRemoving(memberId: string) {
  const version = (await dashboard(hostCookie)).version;
  return removePlayer(deps, hostId, gameId, memberId, jsonRequest(`/api/games/${gameId}/players/${memberId}`, "DELETE", { version }));
}

async function confirm(who: Seat, version?: number) {
  const form = new FormData();
  form.set("version", String(version ?? (await dashboard(who.cookie)).version));
  form.set("placeholder", "true");
  return confirmPick(deps, withCookie(who.cookie, `/api/games/${gameId}/picks/confirm`, "POST", form), gameId);
}

async function steal(who: Seat, giftNumber: number) {
  const version = (await dashboard(who.cookie)).version;
  return stealGift(deps, withCookie(who.cookie, `/api/games/${gameId}/steals`, "POST", JSON.stringify({ giftNumber, version })), gameId);
}

async function take(who: Seat, giftNumber: number) {
  const version = (await dashboard(who.cookie)).version;
  return takeFreeGift(deps, withCookie(who.cookie, `/api/games/${gameId}/turn/take`, "POST", JSON.stringify({ giftNumber, version })), gameId);
}

async function undo(who: Seat | "host", version?: number) {
  const cookie = who === "host" ? hostCookie : who.cookie;
  const based = version ?? (await dashboard(cookie)).version;
  return undoStep(deps, withCookie(cookie, `/api/games/${gameId}/undo`, "POST", JSON.stringify({ version: based })), gameId);
}

/** The first player picks gift 1 and the helper opens it, so the second player is up. */
async function firstOpens() {
  expect((await pick(order[0]!, 1)).status).toBe(200);
  expect((await confirm(cy)).status).toBe(200);
}

describe("undo", () => {
  it("takes back an open: the gift stays revealed with nobody holding it, and its picker is up again", async () => {
    await startGame();
    await firstOpens();

    const response = await undo(cy);

    expect(response.status).toBe(200);
    const view: Dashboard = (await response.json()).dashboard;
    expect(view.upNow?.memberId).toBe(order[0]!.id);
    expect(view.gifts[0]).toMatchObject({ opened: true, holder: null, freePick: true });
    expect(view.upNext.map((p) => p.memberId)).toEqual([order[1]!.id, order[2]!.id]);
  });

  it("takes back a steal and lets the host undo again, back to the start", async () => {
    await startGame();
    await firstOpens();
    expect((await steal(order[1]!, 1)).status).toBe(200);

    expect((await undo("host")).status).toBe(200);
    expect((await dashboard()).gifts[0]).toMatchObject({ holder: { memberId: order[0]!.id }, stealCount: 0 });
    expect((await undo("host")).status).toBe(200);
    expect((await undo("host")).status).toBe(200);
    // Once unwrapped a gift stays revealed, even with the pick that led to it taken back.
    expect((await dashboard()).gifts[0]).toMatchObject({ opened: true, holder: null, freePick: true });
    const empty = await undo("host");
    expect(empty.status).toBe(422);
    expect(await empty.json()).toEqual({ error: "nothing-to-undo" });
  });

  it("is refused to players, and to a stale version with the latest dashboard", async () => {
    await startGame();
    await firstOpens();
    expect((await undo(order[1]!)).status).toBe(403);
    const stale = await undo("host", 1);
    expect(stale.status).toBe(409);
    expect((await stale.json()).dashboard.upNow.memberId).toBe(order[1]!.id);
  });

  it("stops a helper at the start of today's working hours but not the host", async () => {
    await startGame();
    await firstOpens();
    now = new Date("2026-12-09T09:30:00Z");

    const helper = await undo(cy);
    expect(helper.status).toBe(422);
    expect(await helper.json()).toEqual({ error: "undo-limit-reached" });
    expect((await undo("host")).status).toBe(200);
  });

  it("refuses a helper the host's own edits", async () => {
    await startGame();
    await firstOpens();
    await asHost(setTurn, { memberId: order[2]!.id });

    const response = await undo(cy);

    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: "host-only-step" });
  });

  it("reports what undo would do, and how far back a helper can go", async () => {
    await startGame();
    await firstOpens();

    const status = await (await getUndoStatus(deps, withCookie(cy.cookie, `/api/games/${gameId}/undo`, "GET"), gameId)).json();

    expect(status).toMatchObject({ canUndo: true, lastStep: { kind: "confirm", hostOnly: false }, helperLimit: "2026-12-08T09:00:00.000Z" });
    expect((await getUndoStatus(deps, withCookie(order[0]!.cookie, `/api/games/${gameId}/undo`, "GET"), gameId)).status).toBe(403);
  });
});

describe("a free pick", () => {
  it("lets whoever is up take the revealed gift with no steal, then passes the turn", async () => {
    await startGame();
    await firstOpens();
    await undo(cy);

    const response = await take(order[0]!, 1);

    expect(response.status).toBe(200);
    const view: Dashboard = (await response.json()).dashboard;
    expect(view.gifts[0]).toMatchObject({ holder: { memberId: order[0]!.id }, stealCount: 0, freePick: false });
    expect(view.upNow?.memberId).toBe(order[1]!.id);
  });

  it("is refused out of turn and for a gift somebody holds; a steal of an unowned gift says why", async () => {
    await startGame();
    await firstOpens();
    await undo(cy);

    expect(await (await take(order[1]!, 1)).json()).toEqual({ error: "not-your-turn" });
    expect(await (await take(order[0]!, 2)).json()).toEqual({ error: "gift-not-opened" });
    expect((await pick(order[0]!, 2)).status).toBe(200);
    expect((await confirm(cy)).status).toBe(200);
    const unowned = await (await steal(order[1]!, 1)).json();
    expect(unowned).toMatchObject({ error: "gift-unowned", message: expect.stringContaining("free pick") });
    expect(await (await take(order[1]!, 2)).json()).toEqual({ error: "gift-not-free" });
  });
});

describe("the host's direct edits", () => {
  it("sets who holds a gift and locks it, shown on the dashboard", async () => {
    await startGame();
    await firstOpens();

    const holder = await asHostOn(setGiftHolder, { memberId: order[2]!.id }, 1);
    expect(holder.status).toBe(200);
    const locked = await asHostOn(setGiftLock, { locked: true }, 1);
    expect(locked.status).toBe(200);

    expect((await dashboard()).gifts[0]).toMatchObject({ opened: true, holder: { memberId: order[2]!.id }, locked: true });
    expect(await (await asHostOn(setGiftLock, { locked: "yes" }, 1)).json()).toEqual({ error: "invalid-lock" });
  });

  it("sets whose turn it is, with the player who was up going next", async () => {
    await startGame();

    const response = await asHost(setTurn, { memberId: order[2]!.id });

    expect(response.status).toBe(200);
    const view = await dashboard();
    expect(view.upNow?.memberId).toBe(order[2]!.id);
    expect(view.upNext.map((p) => p.memberId)).toEqual([order[0]!.id, order[1]!.id]);
  });

  it("is for the host alone: another host gets nothing, and a stale version gets the latest dashboard", async () => {
    await startGame();
    const other = await insertHost("other@example.com");
    expect((await asHost(setTurn, { memberId: order[2]!.id }, other.hostId)).status).toBe(404);
    const stale = await asHost(setTurn, { memberId: order[2]!.id, version: 1 });
    expect(stale.status).toBe(409);
  });
});

describe("players after the draw", () => {
  it("puts a removed player back at the end of the line, and takes them out again", async () => {
    await startGame();
    const last = order[1]!;

    // Poll as the host: the removed player may be Ada, who then sees only the limited board.
    expect((await asHostRemoving(last.id)).status).toBe(200);
    expect((await dashboard(hostCookie)).upNext.map((p) => p.memberId)).toEqual([order[2]!.id]);

    const added = await asHost(addPlayer, { memberId: last.id });
    expect(added.status).toBe(200);
    expect((await dashboard(hostCookie)).upNext.map((p) => p.memberId)).toEqual([order[2]!.id, last.id]);

    expect((await asHostRemoving(last.id)).status).toBe(200);
    expect((await dashboard(hostCookie)).upNext.map((p) => p.memberId)).toEqual([order[2]!.id]);
  });

  it("refuses a person with no gift, one from another game and a made-up one", async () => {
    await startGame();
    const otherGame = await newGame(hostId);
    const stranger = await seat(otherGame, "Eve");

    expect(await (await asHost(addPlayer, { memberId: cy.id })).json()).toEqual({ error: "unknown-member" });
    expect(await (await asHost(addPlayer, { memberId: stranger.id })).json()).toEqual({ error: "unknown-member" });
    expect(await (await asHost(addPlayer, { memberId: "nobody" })).json()).toEqual({ error: "unknown-member" });
  });

  it("returns a removed player's gift to the pool, free for the next player to take", async () => {
    await startGame();
    await firstOpens();

    expect((await asHostRemoving(order[0]!.id)).status).toBe(200);

    // Poll as the host: the removed player may be Ada, who then sees only the limited board.
    expect((await dashboard(hostCookie)).gifts[0]).toMatchObject({ opened: true, holder: null, freePick: true });
    expect((await take(order[1]!, 1)).status).toBe(200);
  });
});

describe("the log", () => {
  it("lists every step in plain language for the host and for players, without who brought a gift", async () => {
    await startGame();
    await firstOpens();
    await undo(cy);
    await asHostOn(setGiftLock, { locked: true }, 1);

    for (const cookie of [hostCookie, order[1]!.cookie]) {
      const response = await getLog(deps, withCookie(cookie, `/api/games/${gameId}/log`, "GET"), gameId);
      expect(response.status).toBe(200);
      const { entries } = await response.json();
      const text: string[] = entries.map((e: { text: string }) => e.text);
      expect(text).toEqual(
        expect.arrayContaining([
          "The draw was run.",
          `${order[0]!.name} picked Gift 1.`,
          `Cy opened Gift 1 for ${order[0]!.name}.`,
          "Cy (helper) undid an open.",
          "The host locked Gift 1.",
        ]),
      );
      expect(entries.map((e: { seq: number }) => e.seq)).toEqual([...entries.map((e: { seq: number }) => e.seq)].sort((a, b) => a - b));
      expect(JSON.stringify(entries)).not.toMatch(/broughtBy|photoKey/);
    }
  });

  it("is closed to someone who is not signed in, and to a member of another game", async () => {
    await startGame();
    expect((await getLog(deps, withCookie(null, `/api/games/${gameId}/log`, "GET"), gameId)).status).toBe(401);
    const otherGame = await newGame(hostId);
    const stranger = await seat(otherGame, "Eve");
    expect((await getLog(deps, withCookie(stranger.cookie, `/api/games/${gameId}/log`, "GET"), gameId)).status).toBe(404);
  });
});
