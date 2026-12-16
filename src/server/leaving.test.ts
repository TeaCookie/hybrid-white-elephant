import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { memberInvites, memberSessions, members } from "@/db/schema";
import { createGameFixture, type Seat } from "../../tests/game-fixture";
import { jsonRequest } from "../../tests/support";
import { runDailyJob } from "./daily";
import { runDraw } from "./draw";
import { listGifts, listMyGifts } from "./gifts";
import { addPlayer, removePlayer } from "./host-edits";
import { getMyLeaving, leaveMyGame } from "./leaving";
import { getLog } from "./log";
import { optOutToken } from "./member-crypto";
import { listMembers, optOut } from "./members";
import { undoStep } from "./undo";

const game = createGameFixture(new Date("2026-12-08T09:00:00Z"));
const { deps } = game;

beforeEach(() => game.reset());
afterAll(() => game.close());

const asMember = (seat: Seat, body?: unknown) =>
  new Request("http://localhost/x", { method: body === undefined ? "GET" : "POST", headers: { cookie: seat.cookie }, body: body === undefined ? undefined : JSON.stringify(body) });

const leave = (seat: Seat, gift: unknown) => leaveMyGame(deps, asMember(seat, { gift }));

const row = async (seat: Seat) => (await deps.db.select().from(members).where(eq(members.id, seat.id)))[0]!;

const remove = async (seat: Seat, body: Record<string, unknown> = {}) =>
  removePlayer(deps, game.hostId, game.gameId, seat.id, jsonRequest("/players", "DELETE", { version: await game.version(), ...body }));

/** The number of the gift each player brought: the fixture registers one each, in this order. */
const broughtBy = (seat: Seat) => game.players.findIndex((p) => p.id === seat.id) + 1;

const giftNumbers = async () => (await game.dashboard()).gifts.map((g: { number: number }) => g.number);

/** A started game in which whoever went first holds the gift brought by whoever goes last. */
async function firstHoldsLastsGift() {
  await game.startGame();
  const [first, second, third] = game.order as [Seat, Seat, Seat];
  await game.pick(first, broughtBy(third));
  await game.confirm();
  return { first, second, third };
}

describe("a player leaving", () => {
  it("deletes their email at once and signs them out", async () => {
    await game.startGame();
    const leaver = game.order[2]!;

    const response = await leave(leaver, "keep");

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "removed" });
    expect(await row(leaver)).toMatchObject({ emailCiphertext: null, emailHash: null, displayName: null, removedAt: expect.any(Date) });
    expect(await deps.db.select().from(memberSessions).where(eq(memberSessions.memberId, leaver.id))).toEqual([]);
    expect(await deps.db.select().from(memberInvites).where(eq(memberInvites.memberId, leaver.id))).toEqual([]);
    expect((await leave(leaver, "keep")).status).toBe(401);
  });

  it("takes them out of the turn list and keeps everyone else's draw position", async () => {
    await game.startGame();
    const [first, second, third] = game.order as [Seat, Seat, Seat];

    await leave(second, "keep");

    const dashboard = await game.dashboard();
    expect(dashboard.turnList).toMatchObject([{ position: 1, memberId: first.id }, { position: 3, memberId: third.id }]);
    expect(dashboard.upNext).toMatchObject([{ memberId: third.id }]);
    expect(await giftNumbers()).toEqual([1, 2, 3]);
  });

  it("passes the turn on and emails whoever is now up", async () => {
    await game.startGame();
    const [first, second] = game.order as [Seat, Seat];
    game.email.reset();

    await leave(first, "keep");

    expect((await game.dashboard()).upNow.memberId).toBe(second.id);
    expect(game.email.sent.map((m) => m.to)).toEqual([second.email]);
  });

  it("withdraws their gift and gives its holder the next turn, with the log saying so", async () => {
    const { first, second, third } = await firstHoldsLastsGift();

    await leave(third, "withdraw");

    let dashboard = await game.dashboard();
    expect(await giftNumbers()).not.toContain(broughtBy(third));
    expect(dashboard.extraTurns).toMatchObject([{ memberId: first.id }]);
    expect(dashboard.upNow.memberId).toBe(second.id);
    await game.pick(second, broughtBy(first));
    await game.confirm();
    dashboard = await game.dashboard();
    expect(dashboard.upNow.memberId).toBe(first.id);

    const log = await (await getLog(deps, asMember(game.cy), game.gameId)).json();
    const lines = log.entries.map((e: { text: string }) => e.text);
    expect(lines).toContain("A former player left the game.");
    expect(lines).toContain(`Gift ${broughtBy(third)} was withdrawn from the game.`);

    for (const response of [await listGifts(deps, asMember(game.cy), game.gameId), await listMyGifts(deps, asMember(first))]) {
      expect((await response.json()).gifts.map((g: { number: number }) => g.number)).not.toContain(broughtBy(third));
    }
  });

  it("needs a choice about their gift, and a signed-in member", async () => {
    await game.startGame();
    const response = await leave(game.ada, undefined);
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: "invalid-gift-choice" });
    expect((await row(game.ada)).emailCiphertext).not.toBeNull();
    expect((await leaveMyGame(deps, jsonRequest("/api/me/leave", "POST", { gift: "keep" }))).status).toBe(401);
  });

  it("can ask which gifts they brought, to choose knowingly", async () => {
    const { first, third } = await firstHoldsLastsGift();

    const body = await (await getMyLeaving(deps, asMember(third))).json();

    expect(body.gifts).toMatchObject([{ number: broughtBy(third), opened: true, holder: { memberId: first.id } }]);
  });

  it("works through the email link too, keeping the gift unless told otherwise", async () => {
    await game.startGame();
    const [first, second, third] = game.order as [Seat, Seat, Seat];
    const link = (seat: Seat, extra = {}) =>
      optOut(deps, jsonRequest("/api/optout", "POST", { member: seat.id, kind: "remove-me", token: optOutToken(deps.emailKeys, "remove-me", seat.id), ...extra }));

    expect((await link(first)).status).toBe(200);
    expect((await game.dashboard()).upNow.memberId).toBe(second.id);
    expect(await giftNumbers()).toEqual([1, 2, 3]);
    expect((await link(first)).status).toBe(200);

    expect((await link(third, { gift: "withdraw" })).status).toBe(200);
    expect(await giftNumbers()).not.toContain(broughtBy(third));
    expect((await link(second, { gift: "burn" })).status).toBe(422);
  });

  it("keeps them out of a draw not yet run", async () => {
    await game.registerGifts();
    await leave(game.ada, "keep");
    const draw = { seed: "s", version: await game.version() };

    const response = await runDraw(deps, game.hostId, game.gameId, jsonRequest("/draw", "POST", draw));

    expect((await response.json()).draw.order).toHaveLength(2);
  });

  it("is not undone with the turn before it", async () => {
    await game.startGame();
    const [first, second] = game.order as [Seat, Seat];
    await game.pick(first, 1);
    await game.confirm();
    await leave(first, "keep");

    const response = await undoStep(deps, new Request("http://localhost/x", { method: "POST", headers: { cookie: game.hostCookie }, body: JSON.stringify({ version: await game.version() }) }), game.gameId);

    expect(response.status).toBe(200);
    expect((await response.json()).dashboard.upNow.memberId).toBe(second.id);
    expect((await row(first)).emailCiphertext).toBeNull();
  });
});

describe("the host removing a player", () => {
  it("takes a player who has not had a turn out of the turn list, leaving the draw and everyone else in order", async () => {
    await game.startGame();
    const [first, second, third] = game.order as [Seat, Seat, Seat];

    expect((await remove(second)).status).toBe(200);

    const dashboard = await game.dashboard();
    expect(dashboard.turnList).toMatchObject([
      { position: 1, memberId: first.id, displayName: first.name },
      { position: 3, memberId: third.id, displayName: third.name },
    ]);
    expect(dashboard.upNext).toMatchObject([{ memberId: third.id }]);
    const log = await (await getLog(deps, asMember(game.ada), game.gameId)).json();
    expect(log.entries.map((e: { text: string }) => e.text)).toContain(`The host removed ${second.name} from the game.`);
  });

  it("keeps their gift by default and keeps their email until the purge", async () => {
    await game.startGame();
    const gone = game.order[2]!;

    expect((await remove(gone)).status).toBe(200);

    expect(await giftNumbers()).toEqual([1, 2, 3]);
    expect(await row(gone)).toMatchObject({ emailCiphertext: expect.any(String), removedAt: null });
    await runDailyJob(deps, new Request("http://localhost/x", { headers: { authorization: "Bearer cron-secret" } }));
    expect((await row(gone)).emailCiphertext).not.toBeNull();
  });

  it("can withdraw their gift", async () => {
    const { first, third } = await firstHoldsLastsGift();

    const response = await remove(third, { gift: "withdraw" });

    expect((await response.json()).dashboard.extraTurns).toMatchObject([{ memberId: first.id }]);
  });

  it("refuses a choice that is neither keep nor withdraw", async () => {
    await game.startGame();
    const response = await remove(game.order[2]!, { gift: "burn" });
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: "invalid-gift-choice" });
  });

  it("works before the draw, shows in the member list, and refuses someone not in the game", async () => {
    await game.registerGifts();
    expect((await remove(game.ada)).status).toBe(200);
    const listed = (await (await listMembers(deps, game.hostId, game.gameId)).json()).members;
    expect(listed.find((m: { id: string }) => m.id === game.ada.id)).toMatchObject({ outOfGame: true });

    const stranger = { ...game.ada, id: "00000000-0000-4000-8000-000000000000" };
    expect(await (await remove(stranger)).json()).toEqual({ error: "not-a-player" });
    expect(await (await remove(game.cy)).json()).toEqual({ error: "not-a-player" });
  });

  it("cannot bring back someone who left on their own", async () => {
    await game.startGame();
    const gone = game.order[2]!;
    await leave(gone, "keep");

    const body = { version: await game.version(), memberId: gone.id };
    const response = await addPlayer(deps, game.hostId, game.gameId, jsonRequest("/players", "POST", body));

    expect(response.status).toBe(422);
  });
});
