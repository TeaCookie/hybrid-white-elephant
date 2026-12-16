import { expect, test, type Page } from "@playwright/test";
import { expectPhoneFriendly } from "./checks";
import { seedGame } from "./seed";

async function boardOf(page: Page, gameId: string) {
  return (await (await page.request.get(`/api/games/${gameId}`)).json()).board;
}

async function openRules(page: Page) {
  const { gameId } = await seedGame(page.context(), { players: ["Maya"], gifts: 1 });
  await page.goto(`/games/${gameId}/rules`);
  await expect(page.getByRole("heading", { level: 1, name: "Game rules" })).toBeVisible();
  return gameId;
}

const saveButton = (page: Page) => page.getByRole("button", { name: "Save rules", exact: true });

test.describe("the host's rules form", () => {
  test("shows the rules in force now, that saving applies only going forward, and no early-locking toggle", async ({ page }) => {
    await openRules(page);

    await expect(page.getByRole("spinbutton", { name: "Steal limit" })).toHaveValue("3");
    await expect(page.getByRole("spinbutton", { name: "Deadline length in working days" })).toHaveValue("1");
    await expect(page.getByRole("textbox", { name: "Timezone" })).toHaveValue("UTC");
    await expect(page.getByRole("checkbox", { name: /immediate steal-back/ })).not.toBeChecked();
    await expect(page.getByLabel("Working day starts")).toHaveValue("09:00");
    await expect(page.getByLabel("Reminder time")).toHaveValue("08:00");
    await expect(page.getByText(/Rule version 1/)).toBeVisible();
    await expect(page.getByText(/applies only going forward/)).toBeVisible();
    // Locking a gift early is not a rule: the host sets a gift's lock directly.
    await expect(page.getByText(/early locking/i)).toHaveCount(0);
    await expectPhoneFriendly(page);
  });

  test("saves valid rules as the next version and says it applies only going forward", async ({ page }) => {
    const gameId = await openRules(page);

    await page.getByRole("spinbutton", { name: "Steal limit" }).fill("2");
    await page.getByRole("checkbox", { name: /immediate steal-back/ }).check();
    await page.getByRole("spinbutton", { name: "Maximum steals per chain (optional)" }).fill("4");
    await page.getByRole("spinbutton", { name: "Final swap percentage" }).fill("25");
    await page.getByRole("textbox", { name: "Timezone" }).fill("Europe/London");
    await page.getByRole("checkbox", { name: "Friday", exact: true }).uncheck();
    await page.getByLabel("Working day starts").fill("08:30");
    await page.getByLabel("Reminder time").fill("07:45");
    await page.getByRole("spinbutton", { name: "Deadline length in working days" }).fill("2");
    await saveButton(page).click();

    await expect(page.getByRole("status")).toContainText("now version 2");
    await expect(page.getByRole("status")).toContainText("applies only going forward");
    const board = await boardOf(page, gameId);
    expect(board.ruleVersion).toBe(2);
    expect(board.rules).toMatchObject({
      stealLimit: 2,
      immediateStealBack: true,
      maxStealsPerChain: 4,
      finalSwapPercent: 25,
      timezone: "Europe/London",
      workingDays: [1, 2, 3, 4],
      workingHours: { start: "08:30", end: "17:00" },
      reminderTime: "07:45",
      deadlineWorkingDays: 2,
    });
    await expectPhoneFriendly(page);
  });

  test("explains an invalid value beside its field and saves nothing", async ({ page }) => {
    const gameId = await openRules(page);
    const stealLimit = page.getByRole("spinbutton", { name: "Steal limit" });

    await stealLimit.fill("0");
    await saveButton(page).click();

    await expect(stealLimit).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByText("Enter a whole number from 1 to 10.")).toBeVisible();
    await expect(stealLimit).toBeFocused();
    expect((await boardOf(page, gameId)).ruleVersion).toBe(1);

    // The working days need at least one chosen.
    await stealLimit.fill("2");
    for (const day of ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"]) {
      await page.getByRole("checkbox", { name: day, exact: true }).uncheck();
    }
    await saveButton(page).click();

    await expect(page.getByText("Choose at least one working day.")).toBeVisible();
    await expect(page.getByRole("checkbox", { name: "Monday", exact: true })).toBeChecked({ checked: false });
    expect((await boardOf(page, gameId)).ruleVersion).toBe(1);
    await expectPhoneFriendly(page);
  });

  test("saving again with nothing changed says so", async ({ page }) => {
    await openRules(page);

    await saveButton(page).click();

    await expect(page.getByRole("alert").filter({ hasText: "haven't changed anything" })).toBeVisible();
  });

  test("shows the latest rules when the game changed after the screen was opened", async ({ page }) => {
    const gameId = await openRules(page);
    const other = await page.context().newPage();
    const changed = await other.request.post(`/api/games/${gameId}/rules`, {
      data: { changes: { stealLimit: 2 }, version: (await boardOf(page, gameId)).version },
    });
    expect(changed.ok()).toBe(true);

    await page.getByRole("spinbutton", { name: "Steal limit" }).fill("5");
    await saveButton(page).click();

    await expect(page.getByRole("alert").filter({ hasText: "The game changed" })).toBeVisible();
    await expect(page.getByRole("spinbutton", { name: "Steal limit" })).toHaveValue("2");
    await expect(boardOf(page, gameId)).resolves.toMatchObject({ ruleVersion: 2 });
  });

  test("tells a visitor who is not signed in, and hides a game that is not theirs", async ({ page, browser }) => {
    const gameId = await openRules(page);

    const stranger = await (await browser.newContext()).newPage();
    await stranger.goto(new URL(`/games/${gameId}/rules`, page.url()).href);
    await expect(stranger.getByText("Log in as the host to edit the rules.")).toBeVisible();
    await expect(stranger.getByRole("link", { name: "Log in" })).toBeVisible();

    await page.goto("/games/00000000-0000-4000-8000-000000000000/rules");
    await expect(page.getByText("We could not find that game.")).toBeVisible();
    await stranger.context().close();
  });
});
