import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { games, members } from "@/db/schema";
import { createGameFixture } from "../../tests/game-fixture";
import { listGames } from "./handlers";
import { hostGameHome } from "./host-games";

const game = createGameFixture(new Date("2026-12-08T09:00:00Z"));
const deps = game.deps;

beforeEach(() => game.reset());
afterAll(() => game.close());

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
    expect(names(body.waiting)).toEqual(["Host", "Ada", "Bob", "Hana", "Cy"]);
    expect(body.waiting[0]).toMatchObject({ you: true });
  });

  it("shows each player with the gifts they brought", async () => {
    await game.startGame();
    const body = await home();

    expect(body.state).toBe("in-play");
    expect(names(body.players)).toEqual(["Ada", "Bob", "Hana"]);
    expect(body.players[0].gifts).toEqual([
      expect.objectContaining({ number: 1, label: "Gift 1", opened: false, locked: false, holder: null, photoUrl: expect.stringContaining("/gifts/1/photo?") }),
    ]);
    expect(body.left).toEqual([]);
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
    expect(body.left.map((g: { number: number }) => g.number)).toEqual([1]);
  });

  it("answers another host's game as one that does not exist", async () => {
    const other = await game.insertHost("other@example.com");
    expect((await hostGameHome(deps, other.hostId, game.gameId)).status).toBe(404);
    expect((await hostGameHome(deps, game.hostId, "not-an-id")).status).toBe(404);
  });
});
