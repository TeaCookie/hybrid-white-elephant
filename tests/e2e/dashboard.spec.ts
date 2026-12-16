import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { createDb } from "../../src/db/client";
import { memberSessions } from "../../src/db/schema";
import { MEMBER_COOKIE } from "../../src/server/members";
import { hashToken } from "../../src/server/passwords";
import { expectPhoneFriendly } from "./checks";
import { databaseUrlFile } from "./database-url";
import { seedGame } from "./seed";

const PLAYERS = ["Maya", "Dev", "Priya"];

/** Runs the draw with a known seed, the way the draw screen does after its confirmation. */
async function drawGame(page: Page, gameId: string) {
  const board = (await (await page.request.get(`/api/games/${gameId}`)).json()).board;
  const response = await page.request.post(`/api/games/${gameId}/draw`, {
    data: { seed: "bright-lantern-8322", version: board.version },
  });
  expect(response.ok()).toBe(true);
}

/** Signs a member seat in on a fresh context: the same session row a claimed invite link would leave behind. */
async function memberPage(browser: Browser, memberId: string) {
  const baseURL = test.info().project.use.baseURL;
  const token = randomBytes(24).toString("hex");
  const { db, close } = createDb(readFileSync(databaseUrlFile, "utf8"));
  try {
    await db.insert(memberSessions).values({ memberId, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 3_600_000) });
  } finally {
    await close();
  }
  const context = await browser.newContext({ baseURL });
  await context.addCookies([{ name: MEMBER_COOKIE, value: token, domain: "localhost", path: "/" }]);
  return context;
}

test.describe("the game board (dashboard)", () => {
  test("before the draw, shows who has joined, who is playing and the wrapped gifts", async ({ page }) => {
    const { gameId } = await seedGame(page.context(), { players: PLAYERS, gifts: 3 });

    await page.goto(`/games/${gameId}/dashboard`);

    await expect(page.getByRole("heading", { level: 1, name: "Before the draw" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: "Who has joined" })).toBeVisible();
    for (const name of PLAYERS) await expect(page.getByText(name, { exact: true }).first()).toBeVisible();
    await expect(page.getByText("Playing").first()).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: "Gifts" })).toBeVisible();
    await expect(page.getByText(/brought by/i)).toHaveCount(0);
    await expectPhoneFriendly(page);
  });

  test("after the draw, shows who is up now, the turn order, the seed, and pause and resume", async ({ page }) => {
    const { gameId } = await seedGame(page.context(), { players: PLAYERS, gifts: 3 });
    await drawGame(page, gameId);

    await page.goto(`/games/${gameId}/dashboard`);

    await expect(page.getByRole("link", { name: "Skip to the game board" })).toHaveAttribute("href", "#main");
    await expect(page.getByRole("banner").getByText("Host", { exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toContainText("is up now");
    await expect(page.getByRole("heading", { level: 2, name: "Turn order" })).toBeVisible();
    await expect(page.getByText("Up now", { exact: true })).toBeVisible();
    // The turn list keeps its height and scrolls within itself, whatever the order does.
    const turnList = page.getByRole("region", { name: "Turn order" });
    expect(await turnList.evaluate((el) => getComputedStyle(el).overflowY)).toBe("auto");
    expect((await turnList.boundingBox())?.height).toBe(348);
    await expect(page.getByRole("heading", { level: 2, name: "Gifts" })).toBeVisible();
    expect(await page.getByRole("region", { name: "Gifts" }).evaluate((el) => getComputedStyle(el).overflowX)).toBe("auto");
    await expect(page.getByText("Unopened").first()).toBeVisible();
    await expect(page.getByText("Gift 1")).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: "Draw seed" })).toBeVisible();
    await expect(page.getByText("bright-lantern-8322")).toBeVisible();
    await expect(page.getByText("The same seed always gives the same order.")).toBeVisible();

    const pause = page.getByRole("button", { name: "Pause updates" });
    await pause.click();
    // The button takes the opposite label once pressed, so ask for it by its new name.
    await expect(page.getByRole("button", { name: "Resume updates" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText(/Updates paused/)).toBeVisible();
    await page.getByRole("button", { name: "Resume updates" }).click();
    await expect(page.getByRole("button", { name: "Pause updates" })).toHaveAttribute("aria-pressed", "false");
    await expectPhoneFriendly(page);
  });

  test("someone who is not playing sees only who is playing, never the board", async ({ page, browser }) => {
    const { gameId, join } = await seedGame(page.context(), { players: PLAYERS, gifts: 3 });
    const samId = await join("Sam");
    await drawGame(page, gameId);

    const context = await memberPage(browser, samId);
    const sam = await context.newPage();
    await sam.goto(`/games/${gameId}/dashboard`);

    await expect(sam.getByText(/not playing yet/)).toBeVisible();
    await expect(sam.getByRole("heading", { level: 2, name: "Who is playing" })).toBeVisible();
    for (const name of PLAYERS) await expect(sam.getByText(name, { exact: true }).first()).toBeVisible();
    await expect(sam.getByRole("heading", { level: 2, name: "Gifts" })).toHaveCount(0);
    await expect(sam.getByText("Gift 1")).toHaveCount(0);
    await context.close();
  });

  test("a visitor who is not signed in is told to sign in, and an unknown game looks missing", async ({ page, browser }) => {
    const { gameId } = await seedGame(page.context(), { players: PLAYERS, gifts: 3 });

    const stranger = await (await browser.newContext()).newPage();
    await stranger.goto(new URL(`/games/${gameId}/dashboard`, test.info().project.use.baseURL).href);
    await expect(stranger.getByText(/Sign in to see this game/)).toBeVisible();
    await stranger.context().close();

    await page.goto("/games/00000000-0000-4000-8000-000000000000/dashboard");
    await expect(page.getByText("We could not find that game.")).toBeVisible();
  });
});
