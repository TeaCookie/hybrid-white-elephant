import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { hostSessions, hosts, memberSessions, members } from "@/db/schema";
import { createTestDeps, jsonRequest } from "../../tests/support";
import { SESSION_COOKIE } from "./accounts";
import { createGame, getHostGame } from "./handlers";
import { jpeg } from "../../tests/photo-fixtures";
import { getGiftPhoto, registerGift, setGiftAltText } from "./gifts";
import { MEMBER_COOKIE } from "./members";
import { hashToken } from "./passwords";
import { runDraw } from "./draw";
import { getDashboard } from "./dashboard";

const START = new Date("2026-12-08T09:00:00Z");
const MINUTE = 60 * 1000;
let clock = START;
const { deps: baseDeps, photos, close } = createTestDeps(START);
const deps = { ...baseDeps, now: () => clock };

let hostId: string;
let hostCookie: string;
let gameId: string;
let ada: Seat;
let bob: Seat;
let hana: Seat;
let cy: Seat; // does not play

type Seat = { id: string; cookie: string; name: string };

beforeEach(async () => {
  clock = START;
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

function withCookie(cookie: string | null, url: string, method: string, body?: BodyInit, json = false): Request {
  const headers: Record<string, string> = {};
  if (cookie) headers.cookie = cookie;
  if (json) headers["content-type"] = "application/json";
  return new Request(`http://localhost${url}`, { method, headers, body });
}

async function registerGifts(count: number) {
  const bringers = [ada, bob, hana];
  for (let i = 0; i < count; i++) {
    const form = new FormData();
    form.set("photo", new File([jpeg() as BlobPart], "gift.jpg", { type: "image/jpeg" }));
    form.set("broughtBy", bringers[i % bringers.length]!.id);
    if (i === 0) form.set("altText", "A tall red box");
    const response = await registerGift(deps, withCookie(hostCookie, `/api/games/${gameId}/gifts`, "POST", form), gameId);
    expect(response.status).toBe(201);
  }
}

async function runTheDraw(seed = "sleigh-bells") {
  const version = (await (await getHostGame(deps, hostId, gameId)).json()).board.version;
  const response = await runDraw(deps, hostId, gameId, jsonRequest(`/api/games/${gameId}/draw`, "POST", { seed, version }));
  expect(response.status).toBe(200);
  return response.json();
}

function dashboard(cookie: string | null, game = gameId) {
  return getDashboard(deps, withCookie(cookie, `/api/games/${game}/dashboard`, "GET"), game);
}

type Dashboard = {
  id: string;
  name: string;
  version: number;
  drawn: boolean;
  limited: boolean;
  viewer: { memberId: string; role: string };
  joined: { memberId: string; displayName: string | null }[];
  participants: { memberId: string; displayName: string | null }[];
  helpers: string[];
  seed: string | null;
  upNow: { memberId: string; displayName: string | null } | null;
  turnList: { position: number; memberId: string; displayName: string | null; upNow: boolean }[];
  gifts: {
    number: number;
    label: string;
    altText: string;
    photoUrl: string;
    photoExpiresAt: string;
    opened: boolean;
    holder: { memberId: string; displayName: string | null } | null;
    locked: boolean;
  }[];
};

async function read(cookie: string | null = ada.cookie): Promise<Dashboard> {
  const response = await dashboard(cookie);
  expect(response.status).toBe(200);
  return response.json();
}

describe("the dashboard before the draw", () => {
  it("shows the gifts with photo, label and alt text, and says nothing has been drawn", async () => {
    await registerGifts(2);

    const board = await read();

    expect(board).toMatchObject({ id: gameId, name: "Office exchange", drawn: false, seed: null, upNow: null, turnList: [] });
    expect(board.gifts.map((g) => [g.number, g.label, g.altText])).toEqual([
      [1, "Gift 1", "A tall red box"],
      [2, "Gift 2", ""],
    ]);
    expect(board.gifts[0]!.photoUrl).toMatch(new RegExp(`^/api/games/${gameId}/gifts/1/photo\\?exp=\\d+&sig=`));
  });

  it("shows every gift as unopened, unheld and unlocked, because nobody has picked yet", async () => {
    await registerGifts(2);

    const { gifts } = await read();

    expect(gifts.map((g) => [g.opened, g.holder, g.locked])).toEqual([
      [false, null, false],
      [false, null, false],
    ]);
  });
});

describe("the dashboard after the draw", () => {
  it("shows the seed, the turn list in draw order with names, and who is up now", async () => {
    await registerGifts(3);
    const drawn = await runTheDraw("sleigh-bells");

    const board = await read();

    expect(board.drawn).toBe(true);
    expect(board.seed).toBe("sleigh-bells");
    expect(board.turnList.map((p) => p.position)).toEqual([1, 2, 3]);
    expect(board.turnList.map(({ position, memberId, displayName }) => ({ position, memberId, displayName }))).toEqual(drawn.draw.order);
    expect(board.turnList.map((p) => p.displayName).sort()).toEqual(["Ada", "Bob", "Hana"]);
    const first = drawn.draw.order[0];
    expect(board.upNow).toEqual({ memberId: first.memberId, displayName: first.displayName });
    expect(board.turnList.filter((p) => p.upNow).map((p) => p.memberId)).toEqual([first.memberId]);
  });

  it("is the same for the host and a player, with who is asking and who has joined named", async () => {
    await registerGifts(3);
    await runTheDraw();

    const [forHost, forPlayer] = await Promise.all([read(hostCookie), read(bob.cookie)]);

    // The same board either way; only who is asking differs.
    expect({ ...forPlayer, viewer: forHost.viewer }).toEqual(forHost);
    expect(forHost.limited).toBe(false);
    expect(forHost.viewer.role).toBe("host");
    // The host's place in a list is their seat, which is also among those who have joined.
    expect(forHost.joined.map((p: { memberId: string }) => p.memberId)).toContain(forHost.viewer.memberId);
    expect(forHost.joined.map((p: { displayName: string | null }) => p.displayName)).toEqual(expect.arrayContaining(["Ada", "Bob", "Cy", "Hana"]));
    expect(forHost.participants.map((p: { displayName: string | null }) => p.displayName).sort()).toEqual(["Ada", "Bob", "Hana"]);
    expect(forPlayer.viewer).toEqual({ memberId: bob.id, role: "player" });
    expect(forPlayer.helpers).toEqual([]);
  });

  // The accepted participation decision (2026-12-08): before a first gift, a member sees only the game name and
  // who is taking part — no gift pool, holders, turn state or seed, enforced here on the server, not in the UI.
  it("gives someone who does not play only the game name and who is taking part", async () => {
    await registerGifts(3);
    await runTheDraw();

    const forSpectator = await read(cy.cookie);
    const text = JSON.stringify(forSpectator);

    expect(forSpectator.limited).toBe(true);
    expect(forSpectator.name).toBe("Office exchange");
    expect(forSpectator.viewer).toEqual({ memberId: cy.id, role: "player" });
    expect(forSpectator.participants.map((p: { displayName: string | null }) => p.displayName).sort()).toEqual(["Ada", "Bob", "Hana"]);
    expect(forSpectator.joined.map((p: { displayName: string | null }) => p.displayName)).toEqual(expect.arrayContaining(["Ada", "Bob", "Cy", "Hana"]));
    expect(text).not.toMatch(/Gift \d|photoUrl|turnList|upNow|seed|holder/i);
  });

  it("keeps the original draw positions while turns move on", async () => {
    await registerGifts(3);
    await runTheDraw();
    const before = await read();

    // Hand the turn to someone else the way the turn flow will: by appending TurnStarted.
    await deps.db.execute(sql`
      INSERT INTO game_events (game_id, seq, type, payload)
      SELECT ${gameId}, count(*) + 1, 'TurnStarted',
             jsonb_build_object('type', 'TurnStarted', 'memberId', ${before.turnList[2]!.memberId}::text, 'at', ${START.toISOString()}::text)
      FROM game_events WHERE game_id = ${gameId}`);
    const after = await read();

    expect(after.upNow?.memberId).toBe(before.turnList[2]!.memberId);
    expect(after.turnList.map((p) => [p.position, p.memberId])).toEqual(before.turnList.map((p) => [p.position, p.memberId]));
    expect(after.turnList.filter((p) => p.upNow).map((p) => p.position)).toEqual([3]);
  });
});

describe("what the dashboard never shows", () => {
  it("leaves out who brought each gift, photo storage keys and email addresses, for everyone", async () => {
    await registerGifts(3);
    await runTheDraw();

    for (const cookie of [hostCookie, ada.cookie, cy.cookie]) {
      const text = JSON.stringify(await read(cookie));
      expect(text).not.toMatch(/broughtBy|photoKey|games\/[0-9a-f-]+\/gifts\/[0-9a-f-]+\.jpg|email|@/i);
    }
  });
});

describe("who may open the dashboard", () => {
  it("is for the host and the members of that game", async () => {
    expect((await dashboard(hostCookie)).status).toBe(200);
    expect((await dashboard(ada.cookie)).status).toBe(200);
    expect((await dashboard(cy.cookie)).status).toBe(200);
  });

  it("asks anyone signed out to sign in", async () => {
    const response = await dashboard(null);
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "not-signed-in" });
  });

  it("makes another game, another host's game, an unknown game and a bad id all look missing", async () => {
    const other = await insertHost("other@example.com");
    const otherGame = await newGame(other.hostId);
    const stranger = await seat(otherGame, "Stranger");

    expect((await dashboard(stranger.cookie)).status).toBe(404);
    expect((await dashboard(other.cookie)).status).toBe(404);
    expect((await dashboard(ada.cookie, "00000000-0000-4000-8000-000000000000")).status).toBe(404);
    expect((await dashboard(ada.cookie, "not-a-uuid")).status).toBe(404);
  });
});

describe("polling the dashboard", () => {
  it("is never cached, so each poll sees the current game", async () => {
    const response = await dashboard(ada.cookie);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("moves its version on and shows changes at the next poll", async () => {
    await registerGifts(1);
    const first = await read();

    const changed = await setGiftAltText(
      deps,
      withCookie(hostCookie, `/api/games/${gameId}/gifts/1`, "PATCH", JSON.stringify({ altText: "Now with a bow" }), true),
      gameId,
      "1",
    );
    expect(changed.status).toBe(200);
    const second = await read();

    expect(second.version).toBe(first.version + 1);
    expect(second.gifts[0]!.altText).toBe("Now with a bow");
    expect(first.gifts[0]!.altText).toBe("A tall red box");
  });

  it("hands out the same photo links for several polls in a row, so phones do not reload every photo each time", async () => {
    await registerGifts(2);
    const first = await read();

    clock = new Date(START.getTime() + 2 * MINUTE);
    const soon = await read();
    expect(soon.gifts.map((g) => g.photoUrl)).toEqual(first.gifts.map((g) => g.photoUrl));

    clock = new Date(START.getTime() + 6 * MINUTE);
    const later = await read();
    expect(later.gifts.map((g) => g.photoUrl)).not.toEqual(first.gifts.map((g) => g.photoUrl));
  });

  it("never hands out a photo link that lasts longer than 15 minutes, or that is about to run out", async () => {
    await registerGifts(1);

    for (const minutes of [0, 1, 4.9, 5, 7, 9.9, 10, 12]) {
      clock = new Date(START.getTime() + minutes * MINUTE);
      const { gifts } = await read();
      const remaining = new Date(gifts[0]!.photoExpiresAt).getTime() - clock.getTime();
      expect(remaining, `at +${minutes} minutes`).toBeLessThanOrEqual(15 * MINUTE);
      expect(remaining, `at +${minutes} minutes`).toBeGreaterThanOrEqual(10 * MINUTE);
    }
  });

  it("gives photo links that work for a member of the game", async () => {
    await registerGifts(1);
    const { gifts } = await read();

    const url = new URL(gifts[0]!.photoUrl, "http://localhost");
    const [, , , game, , number] = url.pathname.split("/");
    const response = await getGiftPhoto(deps, withCookie(ada.cookie, url.pathname + url.search, "GET"), game!, number!);

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/jpeg");
  });
});
