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
import { pickGift } from "./picks";
import { moveTurn, pickForPlayer } from "./turns";

const START = new Date("2026-12-08T09:00:00Z");
const { deps: fixed, photos, close } = createTestDeps(START);
let now = START;
const deps = { ...fixed, now: () => now };

type Seat = { id: string; cookie: string; name: string };

let hostId: string;
let hostCookie: string;
let gameId: string;
let ada: Seat; // plays
let bob: Seat; // plays
let hana: Seat; // plays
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
  cy = await seat(gameId, "Cy", { plays: false });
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

async function seat(game: string, name: string, options: { plays?: boolean } = {}): Promise<Seat> {
  const [member] = await deps.db
    .insert(members)
    .values({ gameId: game, plays: options.plays ?? true, displayName: name, displayNameKey: name.toLowerCase(), claimedAt: new Date() })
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

const AFTER_DOUBLE_MISS = new Date("2026-12-17T17:00:00Z");
// START is Tuesday 9:00, so the first deadline is the end of Wednesday.
const WEDNESDAY = new Date("2026-12-09T17:00:00Z");
// A push at the end of Wednesday starts the next turn counting on Thursday, so it is due at the end of Friday.
const FRIDAY = new Date("2026-12-11T17:00:00Z");

async function pushes() {
  const rows = await deps.db.select().from(gameEvents);
  return rows.filter((row) => row.type === "TurnPushed").length;
}

async function asHost(handler: typeof moveTurn, body: Record<string, unknown>, host = hostId) {
  const version = (await dashboard(hostCookie)).version;
  return handler(deps, host, gameId, jsonRequest(`/api/games/${gameId}/turn`, "POST", { version, ...body }));
}

/** One player left to miss: the draw has run and every deadline up to a second miss has passed. */
async function doubleMiss() {
  await startGame();
  for (const day of ["09", "11", "15", "17"]) {
    now = new Date(`2026-12-${day}T17:00:00Z`);
    await dashboard();
  }
}

describe("the working-day clock", () => {
  it("applies a push on a dashboard poll", async () => {
    await startGame();
    now = WEDNESDAY;

    const view = await dashboard();

    expect(view.upNow?.memberId).toBe(order[1]!.id);
    expect(view.upNext.map((p) => p.memberId)).toEqual([order[2]!.id, order[0]!.id]);
    expect(view.turnDeadline).toBe(FRIDAY.toISOString());
  });

  it("never applies a push twice when polls arrive together", async () => {
    await startGame();
    now = WEDNESDAY;

    await Promise.all(Array.from({ length: 8 }, () => dashboard()));

    expect(await pushes()).toBe(1);
  });

  it("applies a push before a late player's action, which comes back stale", async () => {
    await startGame();
    const version = (await dashboard()).version;
    now = WEDNESDAY;

    const response = await pick(order[0]!, 1, version);

    expect(response.status).toBe(409);
    expect((await response.json()).dashboard.upNow.memberId).toBe(order[1]!.id);
    expect(await pushes()).toBe(1);
  });

  it("tells only the host about a second miss", async () => {
    await doubleMiss();

    expect((await dashboard(hostCookie)).doubleMissed?.memberId).toBe(order[0]!.id);
    expect(await dashboard(ada.cookie)).not.toHaveProperty("doubleMissed");
    expect(await dashboard(cy.cookie)).not.toHaveProperty("doubleMissed");
  });
});

describe("the host picking for a player", () => {
  it.each([[{ giftNumber: 2 }], [{ random: true }]])("leaves the pick pending (%o)", async (choice) => {
    await doubleMiss();
    now = AFTER_DOUBLE_MISS;

    const response = await asHost(pickForPlayer, choice);

    expect(response.status).toBe(200);
    const view: Dashboard = (await response.json()).dashboard;
    expect(view.pendingPick?.memberId).toBe(order[0]!.id);
    expect(view).not.toHaveProperty("doubleMissed");
    expect(view.turnDeadline).toBeNull();
  });

  it("is refused before a second miss, for a vague choice, and for another host", async () => {
    await startGame();
    expect((await asHost(pickForPlayer, { giftNumber: 1 })).status).toBe(422);
    expect(await (await asHost(pickForPlayer, {})).json()).toEqual({ error: "invalid-choice" });
    const other = await insertHost("other@example.com");
    expect((await asHost(pickForPlayer, { random: true }, other.hostId)).status).toBe(404);
  });
});

describe("the host moving a turn", () => {
  it("shows the new line on the dashboard", async () => {
    await startGame();

    const response = await asHost(moveTurn, { memberId: order[2]!.id, position: 0 });

    expect(response.status).toBe(200);
    const view = await dashboard();
    expect(view.upNow?.memberId).toBe(order[2]!.id);
    expect(view.upNext.map((p) => p.memberId)).toEqual([order[0]!.id, order[1]!.id]);
  });

  it("rejects a stale version with the latest dashboard", async () => {
    await startGame();

    const response = await asHost(moveTurn, { memberId: order[2]!.id, position: 0, version: 1 });

    expect(response.status).toBe(409);
    expect((await response.json()).dashboard.upNow.memberId).toBe(order[0]!.id);
  });
});
