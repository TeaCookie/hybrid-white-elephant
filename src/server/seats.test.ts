import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { hosts, members } from "@/db/schema";
import { createTestDeps, jsonRequest } from "../../tests/support";
import { createGame } from "./handlers";
import { isPerson, personIn } from "./seats";

const { deps, close } = createTestDeps(new Date("2026-12-08T09:00:00Z"));
let gameId: string;
let hostId: string;

beforeEach(async () => {
  await deps.db.execute(sql`TRUNCATE hosts CASCADE`);
  const [host] = await deps.db.insert(hosts).values({ email: "host@example.com", passwordHash: "x", emailVerifiedAt: new Date() }).returning({ id: hosts.id });
  hostId = host!.id;
  gameId = (await (await createGame(deps, hostId, jsonRequest("/api/games", "POST", { name: "Office exchange" }))).json()).id;
});

afterAll(() => close());

const persons = async () => (await deps.db.select({ name: members.displayName }).from(members).where(personIn(gameId))).map((m) => m.name).sort();

describe("who is a person in a game", () => {
  it("is anyone with a name who has not left, and nobody who is only an invitation", async () => {
    await deps.db.insert(members).values([
      { gameId }, // invited, link unused
      { gameId, claimedAt: new Date() }, // link used, no name yet
      { gameId, displayName: "Ada", displayNameKey: "ada", claimedAt: new Date() },
      { gameId, displayName: "Gone", displayNameKey: "gone", removedAt: new Date() },
    ]);

    expect(await persons()).toEqual(["Ada", "Host"]);
  });

  it("is the same test for a row already loaded", () => {
    expect(isPerson({ displayName: "Ada", removedAt: null })).toBe(true);
    expect(isPerson({ displayName: null, removedAt: null })).toBe(false);
    expect(isPerson({ displayName: "Ada", removedAt: new Date() })).toBe(false);
  });
});

describe("what the database itself refuses", () => {
  it("a name without its lookup key, or a key without its name", async () => {
    await expect(deps.db.insert(members).values({ gameId, displayName: "Ada" })).rejects.toThrow();
    await expect(deps.db.insert(members).values({ gameId, displayNameKey: "ada" })).rejects.toThrow();
  });

  it("a blank name", async () => {
    await expect(deps.db.insert(members).values({ gameId, displayName: "  ", displayNameKey: "  " })).rejects.toThrow();
  });

  it("an unnamed host seat: the host is a person from the moment the game exists", async () => {
    await expect(
      deps.db.update(members).set({ displayName: null, displayNameKey: null }).where(eq(members.hostId, hostId)),
    ).rejects.toThrow();
  });

  it("no longer has a flag for whether a member plays: that is derived from gifts", async () => {
    const [seat] = await deps.db.select().from(members).where(eq(members.hostId, hostId));
    expect(seat).not.toHaveProperty("plays");
  });
});
