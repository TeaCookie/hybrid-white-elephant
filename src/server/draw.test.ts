import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { shuffleWithSeed } from "@/engine";
import { games, hostSessions, hosts, memberInvites, memberSessions, members } from "@/db/schema";
import { createTestDeps, jsonRequest } from "../../tests/support";
import { SESSION_COOKIE } from "./accounts";
import { createGame, getHostGame, loadHistory } from "./handlers";
import { jpeg } from "../../tests/photo-fixtures";
import { registerGift } from "./gifts";
import { leaveSeat } from "./leaving";
import { claimInvite, MEMBER_COOKIE, renameMember, setDisplayName } from "./members";
import { hashToken } from "./passwords";
import { getDrawStatus, runDraw } from "./draw";
import { removePlayer } from "./host-edits";

const START = new Date("2026-12-08T09:00:00Z");
const { deps, photos, close } = createTestDeps(START);

let hostId: string;
let hostCookie: string;
let gameId: string;
let ada: Seat; // a person who can bring a gift
let bob: Seat; // a person who can bring a gift
let hana: Seat; // a person who can bring a gift
let cy: Seat; // a person in the game who never brings a gift, so never plays
let dee: Seat; // invited and has taken the link, but has not chosen a display name yet: not in the game

type Seat = { id: string; cookie: string; name: string };

beforeEach(async () => {
  photos.reset();
  await deps.db.execute(sql`TRUNCATE hosts CASCADE`);
  ({ hostId, cookie: hostCookie } = await insertHost("host@example.com"));
  gameId = await newGame(hostId);
  ada = await seat(gameId, "Ada");
  bob = await seat(gameId, "Bob");
  hana = await seat(gameId, "Hana");
  cy = await seat(gameId, "Cy");
  dee = await seat(gameId, "Dee", { named: false });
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

async function seat(game: string, name: string, options: { named?: boolean; claimed?: boolean } = {}): Promise<Seat> {
  const named = options.named ?? true;
  const [member] = await deps.db
    .insert(members)
    .values({
      gameId: game,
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

/** Registers `count` gifts, brought in turn by Ada, Bob and Hana. Each of them is a player once they have one. */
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
  it("shuffles the people who have a gift in the game, and starts the first turn", async () => {
    await registerGifts(3);

    const response = await draw({ seed: "sleigh-bells" });

    expect(response.status).toBe(200);
    const body: DrawBody = await response.json();
    expect(body.draw.seed).toBe("sleigh-bells");
    expect(body.draw.overridden).toBe(false);
    // Ada, Bob and Hana brought gifts. Cy is in the game with no gift, and Dee has no name so is not in it at all.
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

  it("draws only the people who have a gift in the game, so nobody is drawn without one", async () => {
    await registerGifts(2);

    const body: DrawBody = await (await draw({ seed: "s" })).json();

    // Hana has no gift yet, so she is not a player and has no turn; Cy and Dee never had one.
    expect(body.draw.order.map((p) => p.displayName).sort()).toEqual(["Ada", "Bob"]);
    expect(body.draw.overridden).toBe(false);
  });

  it("gives someone with several gifts one place in the order", async () => {
    await registerGifts(5);

    const body: DrawBody = await (await draw({ seed: "s" })).json();

    expect(body.draw.order).toHaveLength(3);
    expect(new Set(body.draw.order.map((p) => p.memberId)).size).toBe(3);
  });

  it("has no override for a short gift pool: asking for one changes nothing", async () => {
    await registerGifts(2);

    const body: DrawBody = await (await draw({ seed: "s", overrideShortGifts: true })).json();

    expect(body.draw.overridden).toBe(false);
    expect(body.draw.order).toHaveLength(2);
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

  it("refuses a draw with nobody to draw: people with no gift are not players", async () => {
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
    // Ada, Bob and Hana. Cy has no gift, and Dee has no name yet.
    expect(await response.json()).toEqual({
      version: await boardVersion(),
      players: 3,
      gifts: 3,
      blocked: null,
      seed: null,
    });
  });

  it("counts only people with a gift as players", async () => {
    await registerGifts(2);

    expect(await (await status()).json()).toMatchObject({ players: 2, gifts: 2, blocked: null });
  });

  it("says why the draw is blocked when nobody can be drawn", async () => {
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

describe("someone who has taken their seat without choosing a display name", () => {
  /** Eve takes her link and stops before the name step: an invitation, not a person in the game. */
  const eveJoins = () => seat(gameId, "Eve", { named: false });
  const chooseName = (who: Seat, displayName: string) =>
    setDisplayName(
      deps,
      new Request("http://localhost/api/me/display-name", {
        method: "PUT",
        headers: { cookie: who.cookie, "content-type": "application/json" },
        body: JSON.stringify({ displayName }),
      }),
    );
  const registerGiftFor = (broughtBy: string) => {
    const form = new FormData();
    form.set("photo", new File([jpeg() as BlobPart], "gift.jpg", { type: "image/jpeg" }));
    form.set("broughtBy", broughtBy);
    return registerGift(deps, withCookie(hostCookie, `/api/games/${gameId}/gifts`, "POST", form), gameId);
  };
  const status = async () => (await getDrawStatus(deps, hostId, gameId)).json();

  it("does not hold the draw up: they are not a player, so there is nobody to wait for", async () => {
    await registerGifts(3);
    await eveJoins();

    expect(await status()).toMatchObject({ players: 3, blocked: null });
    expect(await status()).not.toHaveProperty("unnamed");
    const drawn: DrawBody = await (await draw({ seed: "s" })).json();
    expect(drawn.draw.order).toHaveLength(3);
  });

  it("joins the game, with a turn, only by choosing a name and having a gift registered for them", async () => {
    await registerGifts(3);
    const eve = await eveJoins();
    expect((await draw({ seed: "s" })).status).toBe(200);

    expect((await registerGiftFor(eve.id)).status).toBe(422);
    expect((await chooseName(eve, "Eve")).status).toBe(200);
    expect((await registerGiftFor(eve.id)).status).toBe(201);

    const board = (await (await getHostGame(deps, hostId, gameId)).json()).board;
    expect(board.draw.order).toHaveLength(4);
    expect(board.draw.order.at(-1)).toBe(eve.id);
  });
});

type Boardish = { turnHolder: string | null; waiting: string[]; removedPlayers: string[]; draw: { seed: string; order: string[] } | null };

describe("the draw and late joins are serialized (#77)", () => {
  const giftFor = (broughtBy: string) => {
    const form = new FormData();
    form.set("photo", new File([jpeg() as BlobPart], "gift.jpg", { type: "image/jpeg" }));
    form.set("broughtBy", broughtBy);
    return registerGift(deps, withCookie(hostCookie, `/api/games/${gameId}/gifts`, "POST", form), gameId);
  };
  const board = async (): Promise<Boardish & { version: number }> => (await (await getHostGame(deps, hostId, gameId)).json()).board;
  const events = () => loadHistory(deps.db, gameId);
  const chooseName = (who: Seat, displayName: string) =>
    setDisplayName(
      deps,
      new Request("http://localhost/api/me/display-name", {
        method: "PUT",
        headers: { cookie: who.cookie, "content-type": "application/json" },
        body: JSON.stringify({ displayName }),
      }),
    );
  /** The active turn list: whoever is up, then everyone still to play. */
  const active = (b: Boardish) => [b.turnHolder, ...b.waiting].filter((id): id is string => id !== null);
  /** Every eligible active player appears exactly once in the active turn list: nobody lost, nobody twice. */
  const expectActiveExactlyOnce = (b: Boardish) => {
    const list = active(b);
    expect(new Set(list).size).toBe(list.length);
    expect(new Set(list)).toEqual(new Set((b.draw?.order ?? []).filter((id) => !b.removedPlayers.includes(id))));
  };

  it("includes a first gift that lands before the draw commits", async () => {
    await registerGifts(3);
    expect((await giftFor(cy.id)).status).toBe(201);

    const drawn: DrawBody = await (await draw({ seed: "photo-finish" })).json();

    expect(drawn.draw.order.map((p) => p.memberId)).toEqual(shuffleWithSeed([ada.id, bob.id, hana.id, cy.id].sort(), "photo-finish"));
    expectActiveExactlyOnce(await board());
  });

  it("appends a first gift right after the draw without touching the seed, the positions or the draw in history", async () => {
    await registerGifts(3);
    const drawn: DrawBody = await (await draw({ seed: "sleigh-bells" })).json();
    const before = await board();

    expect((await giftFor(cy.id)).status).toBe(201);

    const after = await board();
    expect(after.draw?.seed).toBe("sleigh-bells");
    expect(after.draw?.order).toEqual([...drawn.draw.order.map((p) => p.memberId), cy.id]);
    expect(after.waiting).toEqual([...before.waiting, cy.id]);
    expect(after.turnHolder).toBe(before.turnHolder);
    // A second gift adds to the pool, never another turn.
    expect((await giftFor(cy.id)).status).toBe(201);
    expect((await board()).waiting).toEqual(after.waiting);
    const log = await events();
    expect(log.filter((e) => e.type === "DrawRun")).toEqual([
      expect.objectContaining({ seed: "sleigh-bells", order: drawn.draw.order.map((p) => p.memberId) }),
    ]);
    expect(log.filter((e) => e.type === "PlayerAdded" && e.memberId === cy.id && e.viaGift)).toHaveLength(1);
    expectActiveExactlyOnce(await board());
  });

  it("serializes a first gift racing the draw: the newcomer is drawn or appended, never lost or duplicated", async () => {
    await registerGifts(3);
    const version = await boardVersion();
    const [gift, first] = await Promise.all([
      giftFor(cy.id),
      runDraw(deps, hostId, gameId, jsonRequest(`/api/games/${gameId}/draw`, "POST", { seed: "photo-finish", version })),
    ]);

    expect(gift.status).toBe(201);
    if (first.status !== 200) {
      // The gift committed first, so the draw was based on an old version: the host draws again from the latest one.
      expect(first.status).toBe(409);
      expect((await draw({ seed: "photo-finish" })).status).toBe(200);
    }

    const b = await board();
    expect(b.draw?.seed).toBe("photo-finish");
    const three = shuffleWithSeed([ada.id, bob.id, hana.id].sort(), "photo-finish");
    const four = shuffleWithSeed([ada.id, bob.id, hana.id, cy.id].sort(), "photo-finish");
    // Either Cy was in when the draw committed, or he was appended after it: his place is the end either way round.
    expect([[...three, cy.id], four]).toContainEqual(b.draw?.order);
    expect((await events()).filter((e) => e.type === "DrawRun")).toHaveLength(1);
    expectActiveExactlyOnce(b);
  });

  it("appends someone exactly once when several of their first gifts are registered at the same moment", async () => {
    await registerGifts(3);
    expect((await draw({ seed: "s" })).status).toBe(200);

    const responses = await Promise.all([giftFor(cy.id), giftFor(cy.id), giftFor(cy.id)]);

    expect(responses.map((r) => r.status)).toEqual([201, 201, 201]);
    const labels = await Promise.all(responses.map(async (r) => (await r.json()).gift.label));
    expect(new Set(labels).size).toBe(3);
    const b = await board();
    expect(b.waiting.filter((id) => id === cy.id)).toHaveLength(1);
    expect(b.draw?.order.filter((id) => id === cy.id)).toHaveLength(1);
    expect(b.draw?.order.at(-1)).toBe(cy.id);
    expect((await events()).filter((e) => e.type === "PlayerAdded" && e.memberId === cy.id)).toHaveLength(1);
    expectActiveExactlyOnce(b);
  });

  it("runs the draw exactly once when it is submitted twice at the same moment", async () => {
    await registerGifts(3);
    const version = await boardVersion();
    const submit = (seed: string) => runDraw(deps, hostId, gameId, jsonRequest(`/api/games/${gameId}/draw`, "POST", { seed, version }));
    const [one, two] = await Promise.all([submit("first"), submit("second")]);

    expect([one.status, two.status].sort()).toEqual([200, 409]);
    const winner = one.status === 200 ? one : two;
    const seed = (await winner.json()).draw.seed;
    const b = await board();
    expect(b.draw?.seed).toBe(seed);
    expect((await events()).filter((e) => e.type === "DrawRun")).toHaveLength(1);
    expectActiveExactlyOnce(b);
  });

  it("claims an invitation exactly once when the link is continued twice at the same moment, then appends them on their first gift", async () => {
    await registerGifts(3);
    expect((await draw({ seed: "s" })).status).toBe(200);
    const [member] = await deps.db.insert(members).values({ gameId }).returning({ id: members.id });
    const token = "one-shot-link";
    await deps.db.insert(memberInvites).values({ memberId: member!.id, tokenHash: hashToken(token), expiresAt: new Date("2026-12-22T09:00:00Z") });

    const claim = () => claimInvite(deps, jsonRequest("/api/invites/claim", "POST", { token }));
    const [one, two] = await Promise.all([claim(), claim()]);

    expect([one.status, two.status].sort()).toEqual([200, 400]);
    expect(await deps.db.select({ id: memberSessions.id }).from(memberSessions).where(eq(memberSessions.memberId, member!.id))).toHaveLength(1);
    const winner = one.status === 200 ? one : two;
    const cookie = (winner.headers.get("set-cookie") ?? "").split(";")[0]!;
    expect(
      (
        await setDisplayName(
          deps,
          new Request("http://localhost/api/me/display-name", {
            method: "PUT",
            headers: { cookie, "content-type": "application/json" },
            body: JSON.stringify({ displayName: "Newcomer" }),
          }),
        )
      ).status,
    ).toBe(200);
    expect((await giftFor(member!.id)).status).toBe(201);
    const b = await board();
    expect(b.draw?.order.at(-1)).toBe(member!.id);
    expect(b.waiting.filter((id) => id === member!.id)).toHaveLength(1);
    expectActiveExactlyOnce(b);
  });

  it("leaves a player removed before the draw out of it", async () => {
    await registerGifts(3);
    expect((await removePlayer(deps, hostId, gameId, bob.id, jsonRequest("/x", "POST", { version: await boardVersion() }))).status).toBe(200);

    const drawn: DrawBody = await (await draw({ seed: "s" })).json();

    expect(drawn.draw.order.map((p) => p.memberId).sort()).toEqual([ada.id, hana.id].sort());
    expectActiveExactlyOnce(await board());
  });

  it("serializes a removal racing the draw: afterwards the player is out of the turn list either way", async () => {
    await registerGifts(3);
    const version = await boardVersion();
    const remove = (v: number) => removePlayer(deps, hostId, gameId, bob.id, jsonRequest("/x", "POST", { version: v }));
    const [removal, drawn] = await Promise.all([
      remove(version),
      runDraw(deps, hostId, gameId, jsonRequest(`/api/games/${gameId}/draw`, "POST", { seed: "race", version })),
    ]);
    // Whichever committed second was based on an old version: the host does it again from the latest one.
    if (removal.status !== 200) expect((await remove(await boardVersion())).status).toBe(200);
    if (drawn.status !== 200) expect((await draw({ seed: "race" })).status).toBe(200);

    const b = await board();
    expect(b.draw?.seed).toBe("race");
    expect(b.removedPlayers).toContain(bob.id);
    expect(active(b)).not.toContain(bob.id);
    const log = await events();
    expect(log.filter((e) => e.type === "DrawRun")).toHaveLength(1);
    expect(log.filter((e) => e.type === "PlayerRemoved" && e.memberId === bob.id)).toHaveLength(1);
    expectActiveExactlyOnce(b);
  });

  it("serializes a removal racing a late first gift: both land, in order, exactly once", async () => {
    await registerGifts(3);
    expect((await draw({ seed: "s" })).status).toBe(200);
    const before = await board();
    const target = before.waiting.at(-1)!; // the last still to play, never whoever is up
    const version = before.version;
    const remove = (v: number) => removePlayer(deps, hostId, gameId, target, jsonRequest("/x", "POST", { version: v }));
    const [removal, gift] = await Promise.all([remove(version), giftFor(cy.id)]);

    expect(gift.status).toBe(201);
    if (removal.status !== 200) expect((await remove(await boardVersion())).status).toBe(200);

    const after = await board();
    expect(after.waiting).toEqual([...before.waiting.filter((id) => id !== target), cy.id]);
    expect(after.draw?.order).toEqual([...(before.draw?.order ?? []), cy.id]);
    expect(after.removedPlayers).toContain(target);
    expectActiveExactlyOnce(after);
  });

  it("serializes someone leaving racing the draw: they are out of the turn list either way", async () => {
    await registerGifts(3);
    const version = await boardVersion();
    const [left, first] = await Promise.all([
      leaveSeat(deps, bob.id, "keep"),
      runDraw(deps, hostId, gameId, jsonRequest(`/api/games/${gameId}/draw`, "POST", { seed: "race", version })),
    ]);
    if (first.status !== 200) {
      expect(first.status).toBe(409);
      expect((await draw({ seed: "race" })).status).toBe(200);
    }

    expect(left).toBe(true);
    const b = await board();
    expect(active(b)).not.toContain(bob.id);
    expect((await events()).filter((e) => e.type === "DrawRun")).toHaveLength(1);
    expectActiveExactlyOnce(b);
  });

  it("serializes a rename racing the draw: the name changes before it, or is locked by it", async () => {
    await registerGifts(3);
    const [renamed, drawn] = await Promise.all([chooseName(ada, "Ada L."), draw({ seed: "s" })]);

    expect(drawn.status).toBe(200);
    const [row] = await deps.db.select({ displayName: members.displayName }).from(members).where(eq(members.id, ada.id));
    if (renamed.status === 200) expect(row?.displayName).toBe("Ada L.");
    else {
      expect(renamed.status).toBe(409);
      expect(row?.displayName).toBe("Ada");
    }
  });

  it("does not put a display name back on a seat whose owner left while the rename was waiting", async () => {
    let release!: () => void;
    let locked!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const acquired = new Promise<void>((resolve) => (locked = resolve));
    const hold = deps.db.transaction(async (tx) => {
      await tx.select({ id: games.id }).from(games).where(eq(games.id, gameId)).for("update");
      locked();
      await gate;
    });
    await acquired;
    try {
      const renaming = chooseName(ada, "Back Again");
      // Give the rename time to pass its sign-in check and queue on the game's row.
      await new Promise((resolve) => setTimeout(resolve, 150));
      await deps.db
        .update(members)
        .set({ displayName: null, displayNameKey: null, removedAt: new Date("2026-12-08T10:00:00Z") })
        .where(eq(members.id, ada.id));
      release();
      const response = await renaming;
      expect([401, 404]).toContain(response.status);
      const [row] = await deps.db.select({ displayName: members.displayName }).from(members).where(eq(members.id, ada.id));
      expect(row?.displayName).toBeNull();
    } finally {
      release();
      await hold;
    }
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
