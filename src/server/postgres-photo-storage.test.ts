import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { games, hosts } from "@/db/schema";
import { createTestDeps } from "../../tests/support";
import { PostgresPhotoStorage } from "@/adapters/postgres-photo-storage";

const { deps, close } = createTestDeps();
const storage = new PostgresPhotoStorage(deps.db);
let gameId: string;
let key: string;

beforeEach(async () => {
  await deps.db.execute(sql`TRUNCATE hosts CASCADE`);
  const [host] = await deps.db.insert(hosts).values({ email: "h@example.com", passwordHash: "x" }).returning({ id: hosts.id });
  const [game] = await deps.db.insert(games).values({ hostId: host!.id }).returning({ id: games.id });
  gameId = game!.id;
  key = `games/${gameId}/gifts/0b9a6f3e-1111-4222-8333-444455556666.jpg`;
});

afterAll(() => close());

describe("PostgresPhotoStorage", () => {
  it("returns exactly the bytes that were stored", async () => {
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0, 1, 2, 3, 255]);
    await storage.put(key, bytes, "image/jpeg");
    expect(await storage.get(key)).toEqual(bytes);
  });

  it("returns null for a key that was never stored", async () => {
    expect(await storage.get(key)).toBeNull();
  });

  it("replaces what is stored under the same key", async () => {
    await storage.put(key, new Uint8Array([1]), "image/jpeg");
    await storage.put(key, new Uint8Array([2, 3]), "image/jpeg");
    expect(await storage.get(key)).toEqual(new Uint8Array([2, 3]));
  });

  it("deletes a photo, and deleting one that is not there is fine", async () => {
    await storage.put(key, new Uint8Array([1]), "image/jpeg");
    await storage.delete(key);
    await storage.delete(key);
    expect(await storage.get(key)).toBeNull();
  });

  it("deletes every photo of one game and no other", async () => {
    const [host] = await deps.db.select({ id: hosts.id }).from(hosts);
    const [other] = await deps.db.insert(games).values({ hostId: host!.id }).returning({ id: games.id });
    const kept = `games/${other!.id}/gifts/a.jpg`;
    await storage.put(key, new Uint8Array([1]), "image/jpeg");
    await storage.put(kept, new Uint8Array([2]), "image/jpeg");

    await storage.deleteGame(gameId);

    expect(await storage.get(key)).toBeNull();
    expect(await storage.get(kept)).toEqual(new Uint8Array([2]));
  });

  it("goes with the game when the game is deleted, so deleting an account deletes its photos", async () => {
    await storage.put(key, new Uint8Array([1]), "image/jpeg");
    await deps.db.execute(sql`DELETE FROM hosts`);
    expect(await storage.get(key)).toBeNull();
  });

  it("refuses a key that does not name a game", async () => {
    await expect(storage.put("somewhere/else.jpg", new Uint8Array([1]), "image/jpeg")).rejects.toThrow();
    await expect(storage.put("games/not-a-uuid/x.jpg", new Uint8Array([1]), "image/jpeg")).rejects.toThrow();
  });
});
