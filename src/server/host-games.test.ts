import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { games, members } from "@/db/schema";
import { createGameFixture } from "../../tests/game-fixture";
import { listGames } from "./handlers";
import { removePlayer } from "./host-edits";
import { hostGameHome } from "./host-games";
import { runDraw } from "./draw";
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
    await deps.db.update(members).set({ removedAt: deps.now(), displayName: null }).where(eq(members.id, game.ada.id));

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

  it("keeps someone who was drawn without a gift among the players", async () => {
    await game.startGame();
    await deps.db.insert(members).values({ gameId: game.gameId, displayName: "Dee", displayNameKey: "dee", claimedAt: deps.now() });
    expect(names((await home()).withoutGift)).toContain("Dee");

    await game.reset();
    await deps.db.insert(members).values({ gameId: game.gameId, displayName: "Dee", displayNameKey: "dee", claimedAt: deps.now() });
    const draw = { seed: "sleigh-bells", version: await game.version(), overrideShortGifts: true };
    for (const bringer of game.players) await registerFor(bringer.id);
    draw.version = await game.version();
    expect((await runDraw(deps, game.hostId, game.gameId, jsonRequest("/draw", "POST", draw))).status).toBe(200);

    expect(names((await home()).players)).toContain("Dee");
    expect(await listed()).toMatchObject({ players: 4, gifts: 3 });
  });

  it("tells a helper who does not play apart from someone yet to bring a gift", async () => {
    const cy = (await home()).withoutGift.find((m: { displayName: string }) => m.displayName === "Cy");
    expect(cy).toMatchObject({ helperOnly: true });
    expect((await home()).withoutGift[0]).toMatchObject({ you: true, helperOnly: false });
  });

  it("answers another host's game as one that does not exist", async () => {
    const other = await game.insertHost("other@example.com");
    expect((await hostGameHome(deps, other.hostId, game.gameId)).status).toBe(404);
    expect((await hostGameHome(deps, game.hostId, "not-an-id")).status).toBe(404);
  });
});
