import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, type BrowserContext } from "@playwright/test";
import { eq } from "drizzle-orm";
import { createDb } from "../../src/db/client";
import { games, hostSessions, hosts, members } from "../../src/db/schema";
import { SESSION_COOKIE } from "../../src/server/accounts";
import { hashPassword, hashToken } from "../../src/server/passwords";
import { FakePhotoStorage } from "../../src/adapters/fake-photo-storage";
import type { Deps } from "../../src/server/deps";
import { purgeEndedGames } from "../../src/server/purge";
import { jpeg } from "../photo-fixtures";
import { databaseUrlFile } from "./database-url";

/**
 * A host account with a known password, written straight to the database (signing up for real would need the emailed
 * link). `verified: false` leaves the email unverified. Answers the email address it made.
 */
export async function seedHost(options: { password: string; verified?: boolean }): Promise<string> {
  const email = `host-${randomBytes(6).toString("hex")}@example.com`;
  const { db, close } = createDb(readFileSync(databaseUrlFile, "utf8"));
  try {
    await db.insert(hosts).values({
      email,
      passwordHash: await hashPassword(options.password),
      emailVerifiedAt: options.verified === false ? null : new Date(),
    });
    return email;
  } finally {
    await close();
  }
}

/**
 * Ends a game at `endedAt`, which must be over 7 days ago, and runs the real purge over it, leaving only the host's
 * stub. The photos are the running app's to delete, so the purge gets an empty fake here.
 */
export async function purgeAsEndedAt(gameId: string, endedAt: Date): Promise<void> {
  const { db, close } = createDb(readFileSync(databaseUrlFile, "utf8"));
  try {
    await db.update(games).set({ endedAt }).where(eq(games.id, gameId));
    const deps = { db, photos: new FakePhotoStorage(), now: () => new Date() } as unknown as Deps;
    expect(await purgeEndedGames(deps)).toBe(0);
  } finally {
    await close();
  }
}

/** A player takes a seat and chooses a name. */
async function joinGame(gameId: string, name: string): Promise<string> {
  const { db, close } = createDb(readFileSync(databaseUrlFile, "utf8"));
  try {
    const [member] = await db
      .insert(members)
      .values({ gameId, plays: true, displayName: name, displayNameKey: name.toLowerCase(), claimedAt: new Date() })
      .returning({ id: members.id });
    return member!.id;
  } finally {
    await close();
  }
}

/**
 * A signed-in host with a new game in the running app: the browser context gets the host's session. Accounts and seats
 * are written to the database (their emailed links stay inside the app's fake adapter); the game and its gifts go
 * through the real API. `players` are seats that have been taken and named.
 */
export async function seedGame(context: BrowserContext, options: { players: string[]; gifts: number }) {
  const { db, close } = createDb(readFileSync(databaseUrlFile, "utf8"));
  try {
    const [host] = await db
      .insert(hosts)
      .values({ email: `host-${randomBytes(6).toString("hex")}@example.com`, passwordHash: "unused", emailVerifiedAt: new Date() })
      .returning({ id: hosts.id });
    const token = randomBytes(24).toString("hex");
    await db.insert(hostSessions).values({ hostId: host!.id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 3_600_000) });
    await context.addCookies([{ name: SESSION_COOKIE, value: token, domain: "localhost", path: "/" }]);

    // context.request shares the context's cookies, so these calls are the host's.
    const created = await context.request.post("/api/games", { data: { name: "Office exchange" } });
    expect(created.status()).toBe(201);
    const gameId: string = (await created.json()).id;

    const seats: string[] = [];
    for (const name of options.players) seats.push(await joinGame(gameId, name));

    for (let i = 0; i < options.gifts; i++) {
      const response = await context.request.post(`/api/games/${gameId}/gifts`, {
        multipart: {
          photo: { name: "gift.jpg", mimeType: "image/jpeg", buffer: Buffer.from(jpeg()) },
          broughtBy: seats[i % seats.length]!,
        },
      });
      expect(response.status()).toBe(201);
    }
    return { gameId, join: (name: string) => joinGame(gameId, name) };
  } finally {
    await close();
  }
}
