import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test, type Browser, type BrowserContext } from "@playwright/test";
import { createDb } from "../../src/db/client";
import { hostSessions, hosts, memberInvites, members } from "../../src/db/schema";
import { SESSION_COOKIE } from "../../src/server/accounts";
import { hashPassword, hashToken } from "../../src/server/passwords";
import { jpeg } from "../photo-fixtures";
import { databaseUrlFile } from "./database-url";
import { lastEmailTo } from "./outbox";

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

/** A player takes a seat and chooses a name, or with no `name` stops before choosing one. */
async function joinGame(gameId: string, name: string | null): Promise<string> {
  const { db, close } = createDb(readFileSync(databaseUrlFile, "utf8"));
  try {
    const [member] = await db
      .insert(members)
      .values({ gameId, displayName: name, displayNameKey: name?.toLowerCase(), claimedAt: new Date() })
      .returning({ id: members.id });
    return member!.id;
  } finally {
    await close();
  }
}

/** Registers a gift as the host (the context holds their session). A first gift is what makes someone a player. */
async function giftFor(context: BrowserContext, gameId: string, broughtBy: string) {
  const response = await context.request.post(`/api/games/${gameId}/gifts`, {
    multipart: { photo: { name: "gift.jpg", mimeType: "image/jpeg", buffer: Buffer.from(jpeg()) }, broughtBy },
  });
  expect(response.status()).toBe(201);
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

    for (let i = 0; i < options.gifts; i++) await giftFor(context, gameId, seats[i % seats.length]!);
    return { gameId, join: (name: string | null) => joinGame(gameId, name), giftFor: (memberId: string) => giftFor(context, gameId, memberId) };
  } finally {
    await close();
  }
}

/**
 * An invite to a new game, waiting to be claimed. The token is written straight to the database, since the real one only
 * reaches the app's fake inbox after several steps. Answers the path the invite link opens.
 */
export async function seedInvite(browser: Browser): Promise<string> {
  const context = await browser.newContext({ baseURL: test.info().project.use.baseURL });
  const { db, close } = createDb(readFileSync(databaseUrlFile, "utf8"));
  try {
    const { gameId } = await seedGame(context, { players: [], gifts: 0 });
    const [member] = await db.insert(members).values({ gameId }).returning({ id: members.id });
    const token = randomBytes(24).toString("hex");
    await db.insert(memberInvites).values({ memberId: member!.id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 3_600_000) });
    return `/invite?token=${token}`;
  } finally {
    await close();
    await context.close();
  }
}

/**
 * One of the two opt-out links from a real invite email to a fresh address (the context holds the host's session):
 * the app derives the token itself, so the link must come from its own email. Answers the path the link opens.
 */
export async function seedOptOutLink(context: BrowserContext, kind: "stop-emails" | "remove-me"): Promise<string> {
  const { gameId } = await seedGame(context, { players: [], gifts: 0 });
  const email = `optout-${randomBytes(6).toString("hex")}@example.com`;
  const invited = await context.request.post(`/api/games/${gameId}/invites`, {
    data: { permissionToInvite: true, emails: [email] },
  });
  expect(invited.status()).toBe(200);

  const message = await lastEmailTo(email);
  const match = message.text.match(new RegExp(`https?://[^\\s]+/optout\\?[^\\s]*kind=${kind}[^\\s]*`));
  expect(match, `the invite email has no ${kind} link`).not.toBeNull();
  const url = new URL(match![0]);
  return `${url.pathname}${url.search}`;
}
