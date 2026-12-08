import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { FakePhotoStorage } from "@/adapters/fake-photo-storage";
import { games } from "@/db/schema";
import { createGameFixture, type Seat } from "../../tests/game-fixture";
import { jpeg } from "../../tests/photo-fixtures";
import { jsonRequest } from "../../tests/support";
import { endGame, getReveal, openUnclaimedGift } from "./ending";
import { getGiftPhoto, registerGift } from "./gifts";
import { listGames, updateRules } from "./handlers";
import { getLog } from "./log";
import { passOrMakeFinalSwap } from "./picks";
import { undoStep } from "./undo";

const game = createGameFixture(new Date("2026-12-08T09:00:00Z"));
const { deps } = game;

beforeEach(() => game.reset());
afterAll(() => game.close());

const get = (cookie: string, path = "/x") => new Request(`http://localhost${path}`, { headers: { cookie } });
const post = (cookie: string, body: BodyInit) => new Request("http://localhost/x", { method: "POST", headers: { cookie }, body });
const photo = () => new File([jpeg() as BlobPart], "gift.jpg", { type: "image/jpeg" });

const swap = async (who: Seat, body: Record<string, unknown>) =>
  passOrMakeFinalSwap(deps, post(who.cookie, JSON.stringify({ version: await game.version(), ...body })), game.gameId);

const end = async () => endGame(deps, game.hostId, game.gameId, jsonRequest("/end", "POST", { version: await game.version() }));

const openUnclaimed = async (cookie: string, giftNumber: number, withPhoto = true) => {
  const form = new FormData();
  form.set("version", String(await game.version()));
  if (withPhoto) form.set("photo", photo());
  return openUnclaimedGift(deps, post(cookie, form), game.gameId, String(giftNumber));
};

const reveal = (cookie: string) => getReveal(deps, get(cookie), game.gameId);

/**
 * A game with half the players offered the final swap, played to the end of the regular turns: each player in draw
 * order opens the gift numbered by their position. Gift 4 is a spare nobody claims. Of three players, the first two in
 * draw order are eligible, the second acting first.
 */
async function playedOut() {
  const rules = { version: await game.version(), changes: { finalSwapPercent: 50 } };
  expect((await updateRules(deps, game.hostId, game.gameId, jsonRequest("/rules", "POST", rules))).status).toBe(200);
  await game.startGame();
  const form = new FormData();
  form.set("photo", photo());
  form.set("broughtBy", game.ada.id);
  expect((await registerGift(deps, post(game.hostCookie, form), game.gameId)).status).toBe(201);
  for (const [index, seat] of game.order.entries()) {
    await game.pick(seat, index + 1);
    await game.confirm();
  }
  return game.order as [Seat, Seat, Seat];
}

const holderNames = async () => (await game.dashboard()).gifts.map((g: { holder: { displayName: string } | null }) => g.holder?.displayName ?? null);

describe("final swap", () => {
  it("shows whose swap it is and which gifts they may take", async () => {
    const [first, second] = await playedOut();
    const dashboard = await game.dashboard();
    expect(dashboard.finalSwap).toEqual({
      upNow: { memberId: second.id, displayName: second.name },
      order: [
        { memberId: second.id, displayName: second.name, done: false },
        { memberId: first.id, displayName: first.name, done: false },
      ],
    });
    expect(dashboard.gifts.map((g: { swap: unknown }) => g.swap)).toEqual([{ allowed: true }, null, { allowed: true }, null]);
  });

  it("swaps for the eligible player whose turn it is, then moves on, and lets them skip", async () => {
    const [first, second, third] = await playedOut();
    expect((await swap(third, { giftNumber: 1 })).status).toBe(422);
    const swapped = await swap(second, { giftNumber: 3 });
    expect(swapped.status).toBe(200);
    expect((await swapped.json()).dashboard.finalSwap.upNow.memberId).toBe(first.id);
    expect(await holderNames()).toEqual([first.name, third.name, second.name, null]);
    expect((await swap(first, { skip: true })).status).toBe(200);
    expect((await game.dashboard()).finalSwap.upNow).toBeNull();
  });

  it("says why a swap is refused, and rejects a stale or unclear request", async () => {
    const [, second] = await playedOut();
    const refused = await swap(second, { giftNumber: 4 });
    expect(refused.status).toBe(422);
    expect(await refused.json()).toEqual({ error: "gift-not-opened", message: "This gift hasn't been opened, so it can't be swapped for." });
    expect((await swap(second, {})).status).toBe(422);
    expect((await swap(second, { giftNumber: 1, skip: true })).status).toBe(422);
    const stale = await swap(second, { giftNumber: 1, version: 1 });
    expect(stale.status).toBe(409);
    expect((await stale.json()).dashboard.finalSwap.upNow.memberId).toBe(second.id);
  });

  it("can be undone by the helper", async () => {
    const [first, second, third] = await playedOut();
    await swap(second, { giftNumber: 3 });
    const undone = await undoStep(deps, post(game.cy.cookie, JSON.stringify({ version: await game.version() })), game.gameId);
    expect(undone.status).toBe(200);
    expect(await holderNames()).toEqual([first.name, second.name, third.name, null]);
  });

  it("is not offered at zero percent", async () => {
    await game.startGame();
    expect((await game.dashboard()).finalSwap).toBeNull();
  });
});

describe("opening unclaimed gifts", () => {
  it("lets the helper photograph one, which members can then see", async () => {
    const [first] = await playedOut();
    expect((await openUnclaimed(game.cy.cookie, 4)).status).toBe(200);
    const gift = (await game.dashboard()).gifts[3];
    expect(gift).toMatchObject({ opened: true, holder: null, photoToFollow: false });
    const url = new URL(gift.openedPhotoUrl, "http://localhost");
    expect((await getGiftPhoto(deps, get(first.cookie, url.pathname + url.search), game.gameId, "4")).status).toBe(200);
  });

  it("keeps no photo when it refuses", async () => {
    const [first] = await playedOut();
    const stored = () => (deps.photos as FakePhotoStorage).keys();
    const before = stored();
    const held = await openUnclaimed(game.cy.cookie, 1);
    expect(held.status).toBe(422);
    expect(await held.json()).toEqual({ error: "gift-not-free" });
    expect((await openUnclaimed(first.cookie, 4)).status).toBe(403);
    expect((await openUnclaimed(game.cy.cookie, 4, false)).status).toBe(422);
    expect(stored()).toEqual(before);
  });
});

describe("ending the game and the reveal", () => {
  it("keeps who brought what hidden until the host ends the game", async () => {
    await playedOut();
    const early = await reveal(game.ada.cookie);
    expect(early.status).toBe(409);
    expect(await early.json()).toEqual({ error: "game-not-ended" });
  });

  it("refuses to end while turns are still being taken", async () => {
    await game.startGame();
    const refused = await end();
    expect(refused.status).toBe(422);
    expect(await refused.json()).toEqual({ error: "turns-not-over" });
  });

  it("reveals who brought each gift and which were unclaimed, to every member and the host", async () => {
    const [first, second, third] = await playedOut();
    await openUnclaimed(game.cy.cookie, 4);
    const ended = await end();
    expect(ended.status).toBe(200);
    expect((await ended.json()).dashboard).toMatchObject({ ended: true, finalSwap: null });

    for (const cookie of [game.ada.cookie, game.cy.cookie, game.hostCookie]) {
      const response = await reveal(cookie);
      expect(response.status).toBe(200);
      const body = await response.json();
      const summary = (g: { number: number; broughtBy: { displayName: string }; holder?: { displayName: string } | null }) => [g.number, g.broughtBy.displayName, g.holder?.displayName];
      // The fixture's gifts 1 to 3 were brought by Ada, Bob and Hana in that order; Ada brought the spare too.
      expect(body.gifts.map(summary)).toEqual([
        [1, "Ada", first.name],
        [2, "Bob", second.name],
        [3, "Hana", third.name],
      ]);
      expect(body.unclaimed.map(summary)).toEqual([[4, "Ada", undefined]]);
      expect(body.unclaimed[0].openedPhotoUrl).toContain("kind=opened");
      expect(body.gifts[0].photoUrl).toContain(`/gifts/1/photo`);
    }
  });

  it("frees one of the host's active games and closes the game to further play", async () => {
    const [, second] = await playedOut();
    await end();
    const [row] = await deps.db.select({ endedAt: games.endedAt }).from(games).where(eq(games.id, game.gameId));
    expect(row!.endedAt).toEqual(deps.now());
    expect((await (await listGames(deps, game.hostId)).json()).games[0].active).toBe(false);
    expect((await swap(second, { skip: true })).status).toBe(404);
    expect((await openUnclaimed(game.hostCookie, 4)).status).toBe(404);
    expect((await end()).status).toBe(404);
    const log = await (await getLog(deps, get(game.ada.cookie), game.gameId)).json();
    expect(log.entries.at(-1).text).toBe("The host ended the game.");
  });

  it("shows the reveal to nobody outside the game", async () => {
    await playedOut();
    await end();
    expect((await getReveal(deps, new Request("http://localhost/x"), game.gameId)).status).toBe(401);
    const other = await game.insertHost("other@example.com");
    expect((await reveal(other.cookie)).status).toBe(404);
  });
});
