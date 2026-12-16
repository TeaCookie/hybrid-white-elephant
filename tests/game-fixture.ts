import { expect } from "vitest";
import { sql } from "drizzle-orm";
import { hostSessions, hosts, memberSessions, members } from "../src/db/schema";
import { SESSION_COOKIE } from "../src/server/accounts";
import { getDashboard } from "../src/server/dashboard";
import { runDraw } from "../src/server/draw";
import { registerGift } from "../src/server/gifts";
import { createGame, getHostGame } from "../src/server/handlers";
import { encryptEmail } from "../src/server/member-crypto";
import { appointHelper, MEMBER_COOKIE } from "../src/server/members";
import { hashToken } from "../src/server/passwords";
import { confirmPick, pickGift, stealGift } from "../src/server/picks";
import { jpeg } from "./photo-fixtures";
import { createTestDeps, jsonRequest, testEmailKeys } from "./support";

export type Seat = { id: string; cookie: string; name: string; email: string };

/** A game with three players with email addresses and a non-playing helper, driven through the real handlers. */
export function createGameFixture(start: Date) {
  const { deps: fixed, email, close } = createTestDeps(start);
  let now = start;
  const deps = { ...fixed, now: () => now, cronSecret: "cron-secret" };

  async function insertHost(address: string) {
    const [host] = await deps.db
      .insert(hosts)
      .values({ email: address, passwordHash: "unused", emailVerifiedAt: new Date() })
      .returning({ id: hosts.id });
    const token = `host-token-${address}`;
    await deps.db.insert(hostSessions).values({ hostId: host!.id, tokenHash: hashToken(token), expiresAt: new Date("2027-01-01") });
    return { hostId: host!.id, cookie: `${SESSION_COOKIE}=${token}` };
  }

  async function seat(gameId: string, name: string): Promise<Seat> {
    const address = `${name.toLowerCase()}@example.com`;
    const [member] = await deps.db
      .insert(members)
      .values({
        gameId,
        displayName: name,
        displayNameKey: name.toLowerCase(),
        claimedAt: new Date(),
        emailCiphertext: encryptEmail(testEmailKeys, address),
      })
      .returning({ id: members.id });
    const token = `member-token-${name}`;
    await deps.db.insert(memberSessions).values({ memberId: member!.id, tokenHash: hashToken(token), expiresAt: new Date("2027-06-01") });
    return { id: member!.id, cookie: `${MEMBER_COOKIE}=${token}`, name, email: address };
  }

  const request = (cookie: string, body: BodyInit) => new Request("http://localhost/x", { method: "POST", headers: { cookie }, body });

  const fixture = {
    deps,
    email,
    close,
    insertHost,
    setNow: (value: Date) => void (now = value),
    hostId: "",
    hostCookie: "",
    gameId: "",
    ada: undefined as unknown as Seat,
    cy: undefined as unknown as Seat,
    players: [] as Seat[],
    /** The players in draw order, once the game has started. */
    order: [] as Seat[],

    async reset() {
      now = start;
      email.reset();
      await deps.db.execute(sql`TRUNCATE hosts CASCADE`);
      ({ hostId: fixture.hostId, cookie: fixture.hostCookie } = await insertHost("host@example.com"));
      const created = await createGame(deps, fixture.hostId, jsonRequest("/api/games", "POST", { name: "Office exchange" }));
      fixture.gameId = (await created.json()).id;
      fixture.players = [await seat(fixture.gameId, "Ada"), await seat(fixture.gameId, "Bob"), await seat(fixture.gameId, "Hana")];
      fixture.ada = fixture.players[0]!;
      fixture.cy = await seat(fixture.gameId, "Cy");
    },

    async version(): Promise<number> {
      return (await (await getHostGame(deps, fixture.hostId, fixture.gameId)).json()).board.version;
    },

    /** Registers one gift for each of Ada, Bob and Hana, which is what makes them players. Cy brings none. */
    async registerGifts() {
      for (const bringer of fixture.players) {
        const form = new FormData();
        form.set("photo", new File([jpeg() as BlobPart], "gift.jpg", { type: "image/jpeg" }));
        form.set("broughtBy", bringer.id);
        expect((await registerGift(deps, request(fixture.hostCookie, form), fixture.gameId)).status).toBe(201);
      }
    },

    /** Registers the gifts, appoints Cy as the helper and runs the draw. */
    async startGame() {
      await fixture.registerGifts();
      const helper = { version: await fixture.version(), memberId: fixture.cy.id };
      expect((await appointHelper(deps, fixture.hostId, fixture.gameId, jsonRequest("/helpers", "POST", helper))).status).toBe(200);
      const draw = { seed: "sleigh-bells", version: await fixture.version() };
      const drawn = await runDraw(deps, fixture.hostId, fixture.gameId, jsonRequest("/draw", "POST", draw));
      expect(drawn.status).toBe(200);
      fixture.order = (await drawn.json()).draw.order.map((p: { memberId: string }) => fixture.players.find((s) => s.id === p.memberId)!);
    },

    async dashboard() {
      const response = await getDashboard(deps, new Request("http://localhost/x", { headers: { cookie: fixture.cy.cookie } }), fixture.gameId);
      expect(response.status).toBe(200);
      return response.json();
    },

    async pick(who: Seat, giftNumber: number) {
      const body = JSON.stringify({ giftNumber, version: await fixture.version() });
      expect((await pickGift(deps, request(who.cookie, body), fixture.gameId)).status).toBe(200);
    },

    async steal(who: Seat, giftNumber: number) {
      const body = JSON.stringify({ giftNumber, version: await fixture.version() });
      expect((await stealGift(deps, request(who.cookie, body), fixture.gameId)).status).toBe(200);
    },

    async confirm() {
      const form = new FormData();
      form.set("version", String(await fixture.version()));
      form.set("placeholder", "true");
      expect((await confirmPick(deps, request(fixture.cy.cookie, form), fixture.gameId)).status).toBe(200);
    },
  };
  return fixture;
}
