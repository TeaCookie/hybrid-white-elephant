import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
import type { FakePhotoStorage } from "@/adapters/fake-photo-storage";
import { members } from "@/db/schema";
import { createGameFixture } from "../../tests/game-fixture";
import { jsonRequest } from "../../tests/support";
import { runDailyJob } from "./daily";
import { getEmailFlags } from "./email-flags";
import { endGame, getReveal } from "./ending";
import { createGame, getHostGame, listGames, updateRules } from "./handlers";
import { sendToMember } from "./member-mail";
import { claimInvite, emailsSentToday, inviteMembers, listMembers, requestSignInCode } from "./members";

const START = new Date("2026-12-08T09:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const game = createGameFixture(START);
const { deps } = game;
const photos = deps.photos as FakePhotoStorage;

beforeEach(async () => {
  await game.reset();
  photos.reset();
  vi.restoreAllMocks();
});
afterAll(() => game.close());

const get = (cookie: string) => new Request("http://localhost/x", { headers: { cookie } });
const runJob = () => runDailyJob(deps, new Request("http://localhost/x", { headers: { authorization: "Bearer cron-secret" } }));
const after = (ms: number) => game.setNow(new Date(START.getTime() + ms));

/** A game played until every gift is open, with an invite and a sign-in code on record, then ended at START. */
async function playAndEnd() {
  // Not a player: someone who plays and has no name would hold up the draw.
  const invite = { emails: ["late@example.com"], permissionToInvite: true, plays: false };
  await inviteMembers(deps, game.hostId, game.gameId, jsonRequest("/invites", "POST", invite));
  const token = new URL(game.email.sent.at(-1)!.text.match(/http\S+token=\S+/)![0]).searchParams.get("token")!;
  await claimInvite(deps, jsonRequest("/claim", "POST", { token }));
  await requestSignInCode(deps, jsonRequest("/code", "POST", { token }));
  await game.startGame();
  for (const [index, seat] of game.order.entries()) {
    await game.pick(seat, index + 1);
    await game.confirm();
  }
  const ended = await endGame(deps, game.hostId, game.gameId, jsonRequest("/end", "POST", { version: await game.version() }));
  expect(ended.status).toBe(200);
}

const GAME_TABLES = ["game_events", "members", "member_sessions", "member_invites", "member_login_codes", "email_sends"];

async function rowCounts(tables = GAME_TABLES) {
  const counts: Record<string, number> = {};
  for (const table of tables) {
    const [row] = await deps.db.execute(sql.raw(`select count(*)::int as n from ${table}`));
    counts[table] = row!.n as number;
  }
  return counts;
}

const stubs = async () => (await (await listGames(deps, game.hostId)).json()).games;

describe("purge", () => {
  it("leaves an ended game alone until 7 days have passed", async () => {
    await playAndEnd();
    const before = await rowCounts();
    after(7 * DAY - 1);
    expect((await runJob()).status).toBe(200);
    expect(await rowCounts()).toEqual(before);
    expect(photos.keys()).not.toEqual([]);
    expect((await getReveal(deps, get(game.ada.cookie), game.gameId)).status).toBe(200);
  });

  it("deletes everything about the game 7 days after it ends, but not the host's account", async () => {
    await playAndEnd();
    for (const [table, n] of Object.entries(await rowCounts())) expect(n, table).toBeGreaterThan(0);
    after(7 * DAY);
    expect((await runJob()).status).toBe(200);
    expect(await rowCounts()).toEqual(Object.fromEntries(GAME_TABLES.map((t) => [t, 0])));
    expect(photos.keys()).toEqual([]);
    expect(await rowCounts(["hosts", "host_sessions"])).toEqual({ hosts: 1, host_sessions: 1 });
  });

  it("leaves the host a name-and-date stub", async () => {
    await playAndEnd();
    after(7 * DAY);
    await runJob();
    expect(await stubs()).toEqual([
      { id: game.gameId, name: "Office exchange", active: false, createdAt: expect.any(String), endedAt: START.toISOString(), purged: true },
    ]);
  });

  it("treats a purged game as gone everywhere else", async () => {
    await playAndEnd();
    after(7 * DAY);
    await runJob();
    const rules = jsonRequest("/rules", "POST", { version: 0, changes: { stealLimit: 1 } });
    for (const response of [
      await getHostGame(deps, game.hostId, game.gameId),
      await updateRules(deps, game.hostId, game.gameId, rules),
      await listMembers(deps, game.hostId, game.gameId),
      await emailsSentToday(deps, game.hostId, game.gameId),
      await getEmailFlags(deps, game.hostId, game.gameId),
      await getReveal(deps, get(game.hostCookie), game.gameId),
    ]) {
      expect(response.status).toBe(404);
    }
    expect((await getReveal(deps, get(game.ada.cookie), game.gameId)).status).toBe(401);
    expect(await rowCounts(["game_events"])).toEqual({ game_events: 0 });
  });

  it("tells a stub from a game that has ended but still has its data", async () => {
    await playAndEnd();
    expect((await stubs())[0].purged).toBe(false);
  });

  it("sends and records no email that was still on its way when the game was purged", async () => {
    await playAndEnd();
    const [member] = await deps.db.select().from(members).where(eq(members.id, game.ada.id));
    after(7 * DAY);
    await runJob();
    game.email.reset();
    expect(await sendToMember(deps, member!, "sign-in-code", "Your sign-in code", "123456")).toBe(false);
    expect(game.email.sent).toEqual([]);
    expect(await rowCounts(["email_sends"])).toEqual({ email_sends: 0 });
  });

  it("changes nothing when the job runs again", async () => {
    await playAndEnd();
    after(7 * DAY);
    await Promise.all([runJob(), runJob()]);
    const first = await stubs();
    after(8 * DAY);
    expect((await runJob()).status).toBe(200);
    expect(await stubs()).toEqual(first);
    expect(first[0].name).toBe("Office exchange");
  });

  it("does not touch a game that has not ended", async () => {
    await createGame(deps, game.hostId, jsonRequest("/api/games", "POST", { name: "Still running" }));
    await playAndEnd();
    after(30 * DAY);
    await runJob();
    expect((await stubs()).map((g: { name: string }) => g.name)).toEqual(["Office exchange", "Still running"]);
    expect(await rowCounts(["game_events", "members"])).toEqual({ game_events: 1, members: 1 });
  });

  it("reports a failure and finishes the purge on a later run", async () => {
    await playAndEnd();
    const before = await rowCounts();
    after(7 * DAY);
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(photos, "deleteGame").mockRejectedValueOnce(new Error("storage is down"));
    expect((await runJob()).status).toBe(500);
    expect(await rowCounts()).toEqual(before);
    expect((await runJob()).status).toBe(200);
    expect(await rowCounts(["members"])).toEqual({ members: 0 });
  });
});
