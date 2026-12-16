import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { createDb } from "../../src/db/client";
import { gameEvents } from "../../src/db/schema";
import { expectPhoneFriendly } from "./checks";
import { databaseUrlFile } from "./database-url";
import { seedGame } from "./seed";

async function boardOf(page: Page, gameId: string) {
  return (await (await page.request.get(`/api/games/${gameId}`)).json()).board;
}

/** Saves a change as the rules endpoint does, so the history has an earlier version to show. */
async function editRules(page: Page, gameId: string, changes: Record<string, unknown>) {
  const response = await page.request.post(`/api/games/${gameId}/rules`, {
    data: { changes, version: (await boardOf(page, gameId)).version },
  });
  expect(response.status()).toBe(200);
}

/** The version card for "Version N": its own named region. */
const versionCard = (page: Page, version: number) => page.getByRole("region", { name: `Version ${version}`, exact: true });

async function openHistory(page: Page) {
  const { gameId } = await seedGame(page.context(), { players: ["Maya"], gifts: 1 });
  await page.goto(`/games/${gameId}/rules/history`);
  await expect(page.getByRole("heading", { level: 1, name: "Rule history" })).toBeVisible();
  return gameId;
}

test.describe("the host's rule history", () => {
  test("shows the current version and the earlier one, with their values", async ({ page }) => {
    const gameId = await openHistory(page);
    await editRules(page, gameId, { stealLimit: 2, finalSwapPercent: 25 });
    await page.reload();
    await expect(page.getByRole("heading", { level: 1, name: "Rule history" })).toBeVisible();

    const current = versionCard(page, 2);
    await expect(current).toContainText("Current");
    await expect(current.getByText("Steal limit", { exact: true })).toBeVisible();
    await expect(current).toContainText("Final swap percentage");
    await expect(current).not.toContainText("Frozen");

    await expect(current).toContainText("Steal limit changed from 3 to 2");

    const first = versionCard(page, 1);
    await expect(first).toContainText("The rules the game started with.");
    await expect(page.getByText(/Version 2 is in force now/)).toBeVisible();
    await expectPhoneFriendly(page);
  });

  test("a change made here shows up as a new version, with the old one kept", async ({ page }) => {
    const gameId = await openHistory(page);

    await page.getByRole("spinbutton", { name: "Steal limit" }).fill("4");
    await page.getByRole("spinbutton", { name: "Final swap percentage" }).fill("25");
    await page.getByRole("button", { name: "Save change" }).click();

    await expect(page.getByRole("status")).toContainText("now version 2");
    const current = versionCard(page, 2);
    await expect(current).toContainText("Current");
    await expect(current).toContainText("Steal limit changed from 3 to 4");
    await expect(versionCard(page, 1)).toContainText("The rules the game started with.");
    expect((await boardOf(page, gameId)).ruleVersion).toBe(2);
    await expectPhoneFriendly(page);
  });

  test("explains an invalid value beside its field and saves no new version", async ({ page }) => {
    const gameId = await openHistory(page);
    const stealLimit = page.getByRole("spinbutton", { name: "Steal limit" });

    await stealLimit.fill("0");
    await page.getByRole("button", { name: "Save change" }).click();

    await expect(stealLimit).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByText("Enter a whole number from 1 to 10.")).toBeVisible();
    await expect(stealLimit).toBeFocused();
    expect((await boardOf(page, gameId)).ruleVersion).toBe(1);
  });

  test("once the last regular turn has begun, the final-swap percentage is shown frozen with its reason", async ({ page }) => {
    const gameId = await openHistory(page);
    await editRules(page, gameId, { finalSwapPercent: 20 });

    // The last regular turn begins: the engine records it and freezes the final-swap percentage.
    const { db, close } = createDb(readFileSync(databaseUrlFile, "utf8"));
    try {
      await db.insert(gameEvents).values({
        gameId,
        seq: (await boardOf(page, gameId)).version + 1,
        type: "LastRegularTurnStarted",
        payload: { type: "LastRegularTurnStarted", memberId: "player-9", at: new Date().toISOString() },
      });
    } finally {
      await close();
    }

    await page.reload();
    await expect(page.getByRole("heading", { level: 1, name: "Rule history" })).toBeVisible();

    await expect(page.getByText("Final-swap percentage is frozen")).toBeVisible();
    await expect(page.getByText(/can't change now that the last regular turn has begun/).first()).toBeVisible();
    const current = versionCard(page, 2);
    await expect(current).toContainText("Frozen");

    const finalSwap = page.getByRole("spinbutton", { name: "Final swap percentage" });
    await expect(finalSwap).toBeDisabled();
    await expect(finalSwap).toHaveValue("20");
    await expect(page.getByRole("spinbutton", { name: "Steal limit" })).toBeEditable();
    await expectPhoneFriendly(page);
  });

  test("tells a visitor who is not signed in, and hides a game that is not theirs", async ({ page, browser }) => {
    const gameId = await openHistory(page);

    const stranger = await (await browser.newContext()).newPage();
    await stranger.goto(new URL(`/games/${gameId}/rules/history`, page.url()).href);
    await expect(stranger.getByText("Log in as the host to see the rule history.")).toBeVisible();
    await expect(stranger.getByRole("link", { name: "Log in" })).toBeVisible();

    await page.goto("/games/00000000-0000-4000-8000-000000000000/rules/history");
    await expect(page.getByText("We could not find that game.")).toBeVisible();
    await stranger.context().close();
  });
});
