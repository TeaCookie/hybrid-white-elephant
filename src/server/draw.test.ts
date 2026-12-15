import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { shuffleWithSeed } from "@/engine";
import { games, hostSessions, hosts, memberSessions, members } from "@/db/schema";
import { createTestDeps, jsonRequest } from "../../tests/support";
import { SESSION_COOKIE } from "./accounts";
import { createGame, getHostGame } from "./handlers";
import { jpeg } from "../../tests/photo-fixtures";
import { registerGift } from "./gifts";
import { MEMBER_COOKIE, renameMember, setDisplayName } from "./members";
import { hashToken } from "./passwords";
import { getDrawStatus, runDraw } from "./draw";
import { removePlayer } from "./host-edits";

const START = new Date("2026-12-08T09:00:00Z");
const { deps, photos, close } = createTestDeps(START);

let hostId: string;
let hostCookie: string;
let gameId: string;
let ada: Seat; // plays
let bob: Seat; // plays
let hana: Seat; // plays
let cy: Seat; // does not play
let dee: Seat; // invited to play, but has not taken the seat

type Seat = { id: string; cookie: string; name: string };

beforeEach(async () => {
  photos.reset();
  await deps.db.execute(sql`TRUNCATE hosts CASCADE`);
  ({ hostId, cookie: hostCookie } = await insertHost("host@example.com"));
  gameId = await newGame(hostId);
  ada = await seat(gameId, "Ada");
  bob = await seat(gameId, "Bob");
  hana = await seat(gameId, "Hana");
  cy = await seat(gameId, "Cy", { plays: false });
  dee = await seat(gameId, "Dee", { named: false, claimed: false });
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

async function seat(game: string, name: string, options: { plays?: boolean; named?: boolean; claimed?: boolean } = {}): Promise<Seat> {
  const named = options.named ?? true;
  const [member] = await deps.db
    .insert(members)
    .values({
      gameId: game,
      plays: options.plays ?? true,
      displayName: named ? name : null,
      displayNameKey: named ? name.toLowerCase() : null,
      claimedAt: (options.claimed ?? true) ? new Date() : null,
    })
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

/** Registers `count` gifts, each brought by someone who plays. */
async function registerGifts(count: number, game = gameId, cookie = hostCookie) {
  const bringers = [ada, bob, hana];
  for (let i = 0; i < count; i++) {
    const form = new FormData();
    form.set("photo", new File([jpeg() as BlobPart], "gift.jpg", { type: "image/jpeg" }));
    form.set("broughtBy", bringers[i % bringers.length]!.id);
    const response = await registerGift(deps, withCookie(cookie, `/api/games/${game}/gifts`, "POST", form), game);
    expect(response.status).toBe(201);
  }
}

async function boardVersion(game = gameId, host = hostId): Promise<number> {
  return (await (await getHostGame(deps, host, game)).json()).board.version;
}

/** The host runs the draw, based on the game as it stands unless a version is given. */
async function draw(body: { seed?: unknown; overrideShortGifts?: unknown; version?: number } = {}, game = gameId, host = hostId) {
  const version = body.version ?? (await boardVersion(game, host));
  return runDraw(deps, host, game, jsonRequest(`/api/games/${game}/draw`, "POST", { ...body, version }));
}

type DrawBody = {
  draw: {
    seed: string;
    overridden: boolean;
    order: { position: number; memberId: string; displayName: string | null }[];
  };
  board: { turnHolder: string | null; draw: { seed: string; order: string[] } | null };
};

describe("running the draw", () => {
  it("shuffles the players who have taken a seat and chosen a name, and starts the first turn", async () => {
    await registerGifts(3);

    const response = await draw({ seed: "sleigh-bells" });

    expect(response.status).toBe(200);
    const body: DrawBody = await response.json();
    expect(body.draw.seed).toBe("sleigh-bells");
    expect(body.draw.overridden).toBe(false);
    // Ada, Bob and Hana play and have names. Cy does not play, and Dee has not joined.
    expect(body.draw.order.map((p) => p.position)).toEqual([1, 2, 3]);
    expect(body.draw.order.map((p) => p.memberId).sort()).toEqual([ada.id, bob.id, hana.id].sort());
    expect(body.draw.order.map((p) => p.displayName).sort()).toEqual(["Ada", "Bob", "Hana"]);
    expect(body.board.turnHolder).toBe(body.draw.order[0]!.memberId);
    expect(body.board.draw?.order).toEqual(body.draw.order.map((p) => p.memberId));
  });

  it("can be reproduced from the seed that is shown", async () => {
    await registerGifts(3);

    const body: DrawBody = await (await draw({ seed: "sleigh-bells" })).json();

    expect(body.draw.order.map((p) => p.memberId)).toEqual(shuffleWithSeed([ada.id, bob.id, hana.id].sort(), "sleigh-bells"));
  });

  it("picks a seed itself when the host does not give one, and shows it", async () => {
    await registerGifts(3);

    const body: DrawBody = await (await draw()).json();

    expect(body.draw.seed).toMatch(/^[0-9a-f]{16}$/);
    expect(body.board.draw?.seed).toBe(body.draw.seed);
  });

  it("is blocked when there are fewer gifts than players, and says how many of each", async () => {
    await registerGifts(2);

    const response = await draw({ seed: "s" });

    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: "fewer-gifts-than-players", gifts: 2, players: 3 });
    expect((await (await getHostGame(deps, hostId, gameId)).json()).board.draw).toBeNull();
  });

  it("goes ahead with fewer gifts when the host knowingly overrides, and records it", async () => {
    await registerGifts(2);

    const response = await draw({ seed: "s", overrideShortGifts: true });

    expect(response.status).toBe(200);
    expect(((await response.json()) as DrawBody).draw.overridden).toBe(true);
  });

  it("is fine with spare gifts", async () => {
    await registerGifts(5);

    const body: DrawBody = await (await draw({ seed: "s" })).json();

    expect(body.draw.overridden).toBe(false);
  });

  it("cannot be run twice: the first order stands", async () => {
    await registerGifts(3);
    const first: DrawBody = await (await draw({ seed: "first" })).json();

    const again = await draw({ seed: "second" });

    expect(again.status).toBe(422);
    expect(await again.json()).toEqual({ error: "already-drawn" });
    const board = (await (await getHostGame(deps, hostId, gameId)).json()).board;
    expect(board.draw.seed).toBe("first");
    expect(board.draw.order).toEqual(first.draw.order.map((p) => p.memberId));
  });

  it("refuses a draw with nobody to draw", async () => {
    await deps.db.update(members).set({ plays: false }).where(eq(members.gameId, gameId));
    await registerGiftEvents();

    const response = await draw({ seed: "s" });

    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: "no-players" });
  });

  it("refuses a draw based on an old version of the game, and returns the latest board", async () => {
    await registerGifts(3);
    const stale = (await boardVersion()) - 1;

    const response = await draw({ seed: "s", version: stale });

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: "stale-version", board: { version: stale + 1 } });
  });

  it("refuses a blank or oversized seed, and a seed that is not text", async () => {
    await registerGifts(3);

    expect(await (await draw({ seed: "   " })).json()).toEqual({ error: "seed-required" });
    expect(await (await draw({ seed: "x".repeat(101) })).json()).toEqual({ error: "seed-too-long" });
    const wrongType = await draw({ seed: 42 });
    expect(wrongType.status).toBe(422);
    expect(await wrongType.json()).toEqual({ error: "invalid-seed" });
  });

  it("needs the game version and a JSON body", async () => {
    const noVersion = await runDraw(deps, hostId, gameId, jsonRequest(`/api/games/${gameId}/draw`, "POST", { seed: "s" }));
    expect(noVersion.status).toBe(400);
    expect(await noVersion.json()).toEqual({ error: "invalid-version" });

    const notJson = await runDraw(deps, hostId, gameId, new Request(`http://localhost/api/games/${gameId}/draw`, { method: "POST", body: "nope" }));
    expect(notJson.status).toBe(400);
    expect(await notJson.json()).toEqual({ error: "invalid-json" });
  });

  it("is only for the host of that game: another host's game, an unknown game and a bad id all look missing", async () => {
    await registerGifts(3);
    const other = await insertHost("other@example.com");

    const theirs = await draw({ seed: "s", version: await boardVersion() }, gameId, other.hostId);
    expect(theirs.status).toBe(404);
    expect((await draw({ seed: "s", version: 0 }, "00000000-0000-4000-8000-000000000000")).status).toBe(404);
    expect((await draw({ seed: "s", version: 0 }, "not-a-uuid")).status).toBe(404);
    expect((await (await getHostGame(deps, hostId, gameId)).json()).board.draw).toBeNull();
  });

  it("is refused once the game has ended", async () => {
    await registerGifts(3);
    await deps.db.update(games).set({ endedAt: new Date() }).where(eq(games.id, gameId));

    expect((await draw({ seed: "s" })).status).toBe(404);
  });
});

describe("what the host sees before running the draw", () => {
  const status = async (game = gameId, host = hostId) => getDrawStatus(deps, host, game);

  it("counts the players the draw would include and the gifts, with the version to draw from", async () => {
    await registerGifts(3);

    const response = await status();

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    // Ada, Bob and Hana. Cy does not play, and Dee has not joined.
    expect(await response.json()).toEqual({
      version: await boardVersion(),
      players: 3,
      gifts: 3,
      blocked: null,
      seed: null,
    });
  });

  it("says why the draw is blocked when there are fewer gifts than players", async () => {
    await registerGifts(2);

    expect(await (await status()).json()).toMatchObject({ players: 3, gifts: 2, blocked: "fewer-gifts-than-players" });
  });

  it("says why the draw is blocked when nobody can be drawn", async () => {
    await deps.db.update(members).set({ plays: false }).where(eq(members.gameId, gameId));

    expect(await (await status()).json()).toMatchObject({ players: 0, blocked: "no-players" });
  });

  it("gives the seed once the draw has run", async () => {
    await registerGifts(3);
    expect((await draw({ seed: "sleigh-bells" })).status).toBe(200);

    expect(await (await status()).json()).toMatchObject({ seed: "sleigh-bells", players: 3, blocked: null });
  });

  it("looks missing for another host, an unknown or bad id, and an ended game", async () => {
    const other = await insertHost("other@example.com");

    expect((await status(gameId, other.hostId)).status).toBe(404);
    expect((await status("00000000-0000-4000-8000-000000000000")).status).toBe(404);
    expect((await status("not-a-uuid")).status).toBe(404);
    await deps.db.update(games).set({ endedAt: new Date() }).where(eq(games.id, gameId));
    expect((await status()).status).toBe(404);
  });
});

describe("display names lock at the draw", () => {
  function chooseName(who: Seat, displayName: string) {
    const request = new Request("http://localhost/api/me/display-name", {
      method: "PUT",
      headers: { cookie: who.cookie, "content-type": "application/json" },
      body: JSON.stringify({ displayName }),
    });
    return setDisplayName(deps, request);
  }

  function hostRenames(who: Seat, displayName: string) {
    return renameMember(deps, hostId, gameId, who.id, jsonRequest(`/api/games/${gameId}/members/${who.id}`, "PATCH", { displayName }));
  }

  async function nameOf(who: Seat) {
    const [row] = await deps.db.select({ displayName: members.displayName }).from(members).where(eq(members.id, who.id));
    return row?.displayName;
  }

  it("lets players and the host change names before the draw", async () => {
    expect((await chooseName(ada, "Ada L.")).status).toBe(200);
    expect((await hostRenames(bob, "Bob B.")).status).toBe(200);
    expect(await nameOf(ada)).toBe("Ada L.");
    expect(await nameOf(bob)).toBe("Bob B.");
  });

  it("stops a player changing their own name once the draw has run", async () => {
    await registerGifts(3);
    expect((await draw({ seed: "s" })).status).toBe(200);

    const response = await chooseName(ada, "Someone Else");

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "names-locked" });
    expect(await nameOf(ada)).toBe("Ada");
  });

  it("stops the host renaming anyone once the draw has run", async () => {
    await registerGifts(3);
    expect((await draw({ seed: "s" })).status).toBe(200);

    const response = await hostRenames(bob, "Robert");

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "names-locked" });
    expect(await nameOf(bob)).toBe("Bob");
  });

  it("lets someone who has no name yet choose one after the draw, and locks it from then on", async () => {
    await registerGifts(3);
    expect((await draw({ seed: "s" })).status).toBe(200);

    expect((await chooseName(dee, "Dee")).status).toBe(200);
    expect((await chooseName(dee, "Deirdre")).status).toBe(409);
    expect(await nameOf(dee)).toBe("Dee");
  });

  it("still refuses an invalid name the way it always did", async () => {
    expect((await chooseName(ada, "   ")).status).toBe(422);
  });
});

describe("a player who has joined without choosing a display name", () => {
  /** Eve takes her seat and stops before the name step. */
  const eveJoins = (options: { plays?: boolean } = {}) => seat(gameId, "Eve", { ...options, named: false });
  const status = async () => (await getDrawStatus(deps, hostId, gameId)).json();

  it("blocks the draw on the host's screen, saying how many there are", async () => {
    await registerGifts(3);
    await eveJoins();

    expect(await status()).toMatchObject({ players: 3, blocked: "unnamed-players", unnamed: 1 });
  });

  it("is refused by the server too, override or not", async () => {
    await registerGifts(3);
    await eveJoins();

    const response = await draw({ seed: "s", overrideShortGifts: true });

    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: "unnamed-players", unnamed: 1 });
    expect((await status()).seed).toBeNull();
  });

  it("is included, and counted against the gifts, once they choose a name", async () => {
    await registerGifts(3);
    const eve = await eveJoins();
    const request = withCookie(eve.cookie, "/api/me/display-name", "POST", JSON.stringify({ displayName: "Eve" }));
    expect((await setDisplayName(deps, request)).status).toBe(200);

    expect(await status()).toMatchObject({ players: 4, blocked: "fewer-gifts-than-players" });
  });

  it("blocks the draw when they have a gift registered, even before taking their seat", async () => {
    await registerGifts(3);
    const eve = await seat(gameId, "Eve", { named: false, claimed: false });
    const form = new FormData();
    form.set("photo", new File([jpeg() as BlobPart], "gift.jpg", { type: "image/jpeg" }));
    form.set("broughtBy", eve.id);
    expect((await registerGift(deps, withCookie(hostCookie, `/api/games/${gameId}/gifts`, "POST", form), gameId)).status).toBe(201);

    expect(await status()).toMatchObject({ blocked: "unnamed-players", unnamed: 1 });
    expect((await draw({ seed: "s" })).status).toBe(422);
  });

  it("does not hold up the draw if they do not play", async () => {
    await registerGifts(3);
    await eveJoins({ plays: false });

    expect((await draw({ seed: "s" })).status).toBe(200);
  });

  it("does not hold up the draw once the host has removed them", async () => {
    await registerGifts(3);
    const eve = await eveJoins();
    const removal = jsonRequest("/players", "DELETE", { version: await boardVersion() });
    expect((await removePlayer(deps, hostId, gameId, eve.id, removal)).status).toBe(200);

    expect((await draw({ seed: "s" })).status).toBe(200);
  });
});

describe("the database", () => {
  it("refuses a blank display name, however the row is written", async () => {
    for (const displayName of ["", "   ", "\t\n"]) {
      const write = deps.db.update(members).set({ displayName }).where(eq(members.id, ada.id));
      await expect(write).rejects.toMatchObject({ cause: { constraint_name: "members_display_name_not_blank" } });
    }
  });
});

/** Gifts without the photo flow, for the game that has no one who plays. */
async function registerGiftEvents() {
  const form = new FormData();
  form.set("photo", new File([jpeg() as BlobPart], "gift.jpg", { type: "image/jpeg" }));
  form.set("broughtBy", ada.id);
  // Ada no longer plays, so the host cannot tag her; turn her back on just for this registration.
  await deps.db.update(members).set({ plays: true }).where(eq(members.id, ada.id));
  const response = await registerGift(deps, withCookie(hostCookie, `/api/games/${gameId}/gifts`, "POST", form), gameId);
  expect(response.status).toBe(201);
  await deps.db.update(members).set({ plays: false }).where(eq(members.id, ada.id));
}
