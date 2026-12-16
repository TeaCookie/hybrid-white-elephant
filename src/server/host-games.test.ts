import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { games, members } from "@/db/schema";
import { createGameFixture } from "../../tests/game-fixture";
import { getHostGame, listGames } from "./handlers";
import { removePlayer } from "./host-edits";
import { appointHelper } from "./members";
import { hostGameHome } from "./host-games";
import { registerGift } from "./gifts";
import { jpeg } from "../../tests/photo-fixtures";
import { jsonRequest } from "../../tests/support";

const game = createGameFixture(new Date("2026-12-08T09:00:00Z"));
const deps = game.deps;

beforeEach(() => game.reset());
afterAll(() => game.close());

async function registerFor(broughtBy: string) {
  const form = new FormData();
  form.set("photo", new File([jpeg() as BlobPart], "gift.jpg", { type: "image/jpeg" }));
  form.set("broughtBy", broughtBy);
  const request = new Request("http://localhost/x", { method: "POST", headers: { cookie: game.hostCookie }, body: form });
  expect((await registerGift(deps, request, game.gameId)).status).toBe(201);
}

const listed = async () => (await (await listGames(deps, game.hostId)).json()).games[0];
const home = async (hostId = game.hostId) => (await hostGameHome(deps, hostId, game.gameId)).json();
const names = (people: { displayName: string | null }[]) => people.map((p) => p.displayName);
const end = () => deps.db.update(games).set({ endedAt: deps.now() }).where(eq(games.id, game.gameId));

describe("the host's game list", () => {
  it("says a new game is before the draw, with no players or gifts", async () => {
    expect(await listed()).toMatchObject({ state: "before-draw", players: 0, gifts: 0 });
  });

  it("says a drawn game is in play, counting each player with a gift once", async () => {
    await game.startGame();
    expect(await listed()).toMatchObject({ state: "in-play", players: 3, gifts: 3 });
  });

  it("says an ended game is finished", async () => {
    await end();
    expect(await listed()).toMatchObject({ state: "finished" });
  });
});

describe("a game's home for its host", () => {
  it("lists members with no gift apart from players, the host's own seat included", async () => {
    const body = await home();
    expect(body).toMatchObject({ name: "Office exchange", state: "before-draw", players: [] });
    expect(names(body.withoutGift)).toEqual(["Host", "Ada", "Bob", "Hana", "Cy"]);
    expect(body.withoutGift[0]).toMatchObject({ you: true });
  });

  it("shows each player with the gifts they brought", async () => {
    await game.startGame();
    const body = await home();

    expect(body.state).toBe("in-play");
    expect(names(body.players)).toEqual(["Ada", "Bob", "Hana"]);
    expect(body.players[0].gifts).toEqual([
      expect.objectContaining({ number: 1, label: "Gift 1", opened: false, locked: false, holder: null, photoUrl: expect.stringContaining("/gifts/1/photo?") }),
    ]);
    expect(body.otherGifts).toEqual([]);
  });

  it("says who holds an opened gift", async () => {
    await game.startGame();
    const [first] = game.order;
    await game.pick(first!, 2);
    await game.confirm();

    const gift = (await home()).players.flatMap((p: { gifts: unknown[] }) => p.gifts)[1];
    expect(gift).toMatchObject({ number: 2, opened: true, holder: { displayName: first!.name } });
  });

  it("keeps the gifts of someone who has left on show", async () => {
    await game.startGame();
    await deps.db.update(members).set({ removedAt: deps.now(), displayName: null, displayNameKey: null }).where(eq(members.id, game.ada.id));

    const body = await home();
    expect(names(body.players)).toEqual(["Bob", "Hana"]);
    expect(body.otherGifts.map((g: { number: number }) => g.number)).toEqual([1]);
  });

  it("drops a player the host removed, keeping their gift on show and counting them nowhere", async () => {
    await game.startGame();
    const removed = game.order[2]!;
    const body = JSON.stringify({ version: await game.version() });
    const request = new Request("http://localhost/x", { method: "POST", body });
    expect((await removePlayer(deps, game.hostId, game.gameId, removed.id, request)).status).toBe(200);

    const seen = await home();
    expect(names(seen.players)).not.toContain(removed.name);
    expect(names(seen.withoutGift)).not.toContain(removed.name);
    expect(seen.otherGifts).toHaveLength(1);
    expect(await listed()).toMatchObject({ players: 2, gifts: 3 });
  });

  it("lists someone with no gift apart from the players until one is registered for them", async () => {
    await game.startGame();
    const [dee] = await deps.db
      .insert(members)
      .values({ gameId: game.gameId, displayName: "Dee", displayNameKey: "dee", claimedAt: deps.now() })
      .returning({ id: members.id });
    expect(names((await home()).withoutGift)).toContain("Dee");
    expect(names((await home()).players)).not.toContain("Dee");

    await registerFor(dee!.id);

    expect(names((await home()).players)).toContain("Dee");
    expect(names((await home()).withoutGift)).not.toContain("Dee");
    expect(await listed()).toMatchObject({ players: 4, gifts: 4 });
  });

  it("never lists an invitation that has no name, whether or not its link has been used", async () => {
    await game.startGame();
    await deps.db.insert(members).values({ gameId: game.gameId });
    await deps.db.insert(members).values({ gameId: game.gameId, claimedAt: deps.now() });

    const body = await home();

    expect([...body.players, ...body.withoutGift].every((m: { displayName: unknown }) => typeof m.displayName === "string")).toBe(true);
    expect(body.players).toHaveLength(3);
    expect(body.withoutGift).toHaveLength(2);
    expect(await listed()).toMatchObject({ players: 3 });
  });

  it("marks helpers, whether or not they play, and shows the host as a person who is never one", async () => {
    await game.startGame();
    const hostSeat = (await home()).withoutGift[0];
    const cy = (await home()).withoutGift.find((m: { displayName: string }) => m.displayName === "Cy");
    expect(cy).toMatchObject({ helper: true });
    expect(hostSeat).toMatchObject({ you: true, helper: false });
    expect((await home()).players.every((p: { you: boolean }) => !p.you)).toBe(true);

    // A player can be a helper too.
    const [ada] = (await home()).players.filter((p: { displayName: string }) => p.displayName === "Ada");
    const board = (await (await getHostGame(deps, game.hostId, game.gameId)).json()).board;
    await appointHelper(deps, game.hostId, game.gameId, jsonRequest("/helpers", "POST", { version: board.version, memberId: ada.memberId }));
    expect((await home()).players.find((p: { displayName: string }) => p.displayName === "Ada")).toMatchObject({ helper: true });
  });

  it("answers another host's game as one that does not exist", async () => {
    const other = await game.insertHost("other@example.com");
    expect((await hostGameHome(deps, other.hostId, game.gameId)).status).toBe(404);
    expect((await hostGameHome(deps, game.hostId, "not-an-id")).status).toBe(404);
  });
});
