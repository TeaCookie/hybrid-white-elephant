import { expect, test, type Page } from "@playwright/test";
import { expectPhoneFriendly } from "./checks";
import { jpeg } from "../photo-fixtures";
import { seedGame } from "./seed";

const PLAYERS = ["Maya", "Dev", "Priya"];

const seedBox = (page: Page) => page.getByRole("textbox", { name: "Draw seed" });
const runButton = (page: Page) => page.getByRole("button", { name: "Run the draw", exact: true });
const runAnywayButton = (page: Page) => page.getByRole("button", { name: "Run the draw anyway" });
const acknowledgement = (page: Page) =>
  page.getByRole("checkbox", { name: "I know there are fewer gifts than players, and I want to run the draw." });
const stat = (page: Page, name: string) => page.getByRole("group", { name });

async function boardOf(page: Page, gameId: string) {
  return (await (await page.request.get(`/api/games/${gameId}`)).json()).board;
}

/** Registers one more gift, brought by whoever brought the first. */
async function addGift(page: Page, gameId: string) {
  const { gifts } = await (await page.request.get(`/api/games/${gameId}/gifts`)).json();
  const response = await page.request.post(`/api/games/${gameId}/gifts`, {
    multipart: { photo: { name: "gift.jpg", mimeType: "image/jpeg", buffer: Buffer.from(jpeg()) }, broughtBy: gifts[0].broughtBy.id },
  });
  expect(response.status()).toBe(201);
}

async function openDraw(page: Page, options = { players: PLAYERS, gifts: 3 }) {
  const { gameId } = await seedGame(page.context(), options);
  await page.goto(`/games/${gameId}/draw`);
  await expect(page.getByRole("heading", { level: 1, name: "Run the draw" })).toBeVisible();
  return gameId;
}

test.describe("the host's draw screen", () => {
  test("shows the host role, the counts, that the draw is allowed, and a seed", async ({ page }) => {
    await openDraw(page, { players: PLAYERS, gifts: 4 });

    await expect(page.getByRole("banner").getByText("Host", { exact: true })).toBeVisible();
    await expect(stat(page, "Players")).toContainText("3");
    await expect(stat(page, "Gifts with photos")).toContainText("4");
    await expect(page.getByRole("status")).toHaveText("Every player can get a gift. You can run the draw.");
    await expect(seedBox(page)).toHaveValue(/^[a-z]+-[a-z]+-\d{4}$/);
    await expect(seedBox(page)).not.toBeEditable();
    await expect(page.getByText("Display names lock when you run the draw.")).toBeVisible();
    await expectPhoneFriendly(page);
  });

  test("picks a new seed", async ({ page }) => {
    await openDraw(page);
    const first = await seedBox(page).inputValue();

    await page.getByRole("button", { name: "Pick a new seed" }).click();

    await expect(seedBox(page)).not.toHaveValue(first);
  });

  test("asks before running, and Not yet leaves the draw unrun", async ({ page }) => {
    const gameId = await openDraw(page);

    await runButton(page).click();

    const confirm = page.getByRole("region", { name: "Run the draw now?" });
    await expect(confirm).toContainText("Names lock and every gift's draw position becomes permanent. This can't be undone.");
    await expect(confirm.getByRole("button", { name: "Not yet" })).toBeFocused();
    await expectPhoneFriendly(page);

    await confirm.getByRole("button", { name: "Not yet" }).click();

    await expect(confirm).toBeHidden();
    await expect(runButton(page)).toBeFocused();
    expect((await boardOf(page, gameId)).draw).toBeNull();
  });

  test("runs the draw with the seed on screen, and the game is in progress", async ({ page }) => {
    const gameId = await openDraw(page);
    const seed = await seedBox(page).inputValue();

    await runButton(page).click();
    await page.getByRole("button", { name: "Yes, run it" }).click();

    await expect(page.getByRole("heading", { level: 1, name: "The draw has run" })).toBeFocused();
    await expect(page.getByRole("status")).toHaveText("The game is in progress.");
    await expect(seedBox(page)).toHaveValue(seed);
    const board = await boardOf(page, gameId);
    expect(board.draw.seed).toBe(seed);
    expect(board.turnHolder).toBe(board.draw.order[0]);
    await expectPhoneFriendly(page);

    // Coming back later shows the same thing: it cannot be run again.
    await page.reload();
    await expect(page.getByRole("heading", { level: 1, name: "The draw has run" })).toBeVisible();
    await expect(seedBox(page)).toHaveValue(seed);
    await expect(runButton(page)).toBeHidden();
  });

  test("says how many gifts are missing and links to gift registration", async ({ page }) => {
    const gameId = await openDraw(page, { players: PLAYERS, gifts: 1 });

    await expect(page.getByRole("alert").filter({ hasText: "The draw is blocked" })).toContainText(
      "There are 2 fewer gifts than players, so 2 players would end up with no gift. Register 2 more gifts, or run the draw anyway.",
    );
    await expect(page.getByText("Every player can get a gift.")).toBeHidden();
    await expect(page.getByRole("link", { name: "Register more gifts" })).toHaveAttribute("href", `/games/${gameId}/gifts`);
    await expectPhoneFriendly(page);
  });

  test("says it in the singular when one gift is missing", async ({ page }) => {
    await openDraw(page, { players: PLAYERS, gifts: 2 });

    await expect(page.getByRole("alert").filter({ hasText: "The draw is blocked" })).toContainText(
      "There is 1 fewer gift than players, so 1 player would end up with no gift. Register 1 more gift, or run the draw anyway.",
    );
  });

  test("keeps run-anyway off, focusable and explained until the box is ticked", async ({ page }) => {
    const gameId = await openDraw(page, { players: PLAYERS, gifts: 2 });

    await expect(runAnywayButton(page)).toHaveAttribute("aria-disabled", "true");
    await expect(runAnywayButton(page)).toHaveAccessibleDescription("Tick the box above to turn this on.");
    await runAnywayButton(page).focus();
    await expect(runAnywayButton(page)).toBeFocused();
    await page.keyboard.press("Enter");
    expect((await boardOf(page, gameId)).draw).toBeNull();

    await acknowledgement(page).check();
    await expect(runAnywayButton(page)).toHaveAttribute("aria-disabled", "false");
    await expect(runAnywayButton(page)).toHaveAccessibleDescription("Ready. This cannot be undone.");
    await expectPhoneFriendly(page);

    await acknowledgement(page).uncheck();
    await expect(runAnywayButton(page)).toHaveAttribute("aria-disabled", "true");
  });

  test("runs the draw with fewer gifts than players once the host has ticked the box", async ({ page }) => {
    const gameId = await openDraw(page, { players: PLAYERS, gifts: 2 });

    await acknowledgement(page).check();
    await runAnywayButton(page).click();

    await expect(page.getByRole("heading", { level: 1, name: "The draw has run" })).toBeFocused();
    const board = await boardOf(page, gameId);
    expect(board.draw.overridden).toBe(true);
    expect(board.draw.order).toHaveLength(3);
  });

  test("asks for the box to be ticked again when the counts changed", async ({ page }) => {
    const { gameId, join } = await seedGame(page.context(), { players: PLAYERS, gifts: 2 });
    await page.goto(`/games/${gameId}/draw`);
    await acknowledgement(page).check();
    await join("Tomas");

    await runAnywayButton(page).click();

    await expect(page.getByRole("alert").filter({ hasText: "The game changed" })).toBeVisible();
    await expect(stat(page, "Players")).toContainText("4");
    await expect(acknowledgement(page)).not.toBeChecked();
    await expect(runAnywayButton(page)).toHaveAttribute("aria-disabled", "true");
    expect((await boardOf(page, gameId)).draw).toBeNull();
  });

  test("moves focus to the heading when the shortage clears while the screen is open", async ({ page }) => {
    const gameId = await openDraw(page, { players: PLAYERS, gifts: 2 });
    await acknowledgement(page).check();
    const board = await (await page.request.get(`/api/games/${gameId}/draw`)).json();
    expect(board.gifts).toBe(2);
    await addGift(page, gameId);

    await runAnywayButton(page).click();

    await expect(page.getByRole("alert").filter({ hasText: "The game changed" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 1, name: "Run the draw" })).toBeFocused();
    expect((await boardOf(page, gameId)).draw).toBeNull();
  });

  test("moves focus to the heading when gifts become short as the draw is confirmed", async ({ page }) => {
    const { gameId, join } = await seedGame(page.context(), { players: PLAYERS, gifts: 3 });
    await page.goto(`/games/${gameId}/draw`);
    await runButton(page).click();
    await join("Tomas");

    await page.getByRole("button", { name: "Yes, run it" }).click();

    await expect(acknowledgement(page)).toBeVisible();
    await expect(page.getByRole("heading", { level: 1, name: "Run the draw" })).toBeFocused();
  });

  test("cannot be run with no players, and says why", async ({ page }) => {
    await openDraw(page, { players: [], gifts: 0 });

    await expect(runButton(page)).toHaveAttribute("aria-disabled", "true");
    await expect(runButton(page)).toHaveAccessibleDescription("No player has joined and chosen a display name yet.");
  });

  test("shows the latest counts when the game changed after the screen was opened", async ({ page }) => {
    const gameId = await openDraw(page);
    const other = await page.context().newPage();
    const changed = await other.request.post(`/api/games/${gameId}/rules`, {
      data: { changes: { stealLimit: 2 }, version: (await boardOf(page, gameId)).version },
    });
    expect(changed.ok()).toBe(true);

    await runButton(page).click();
    await page.getByRole("button", { name: "Yes, run it" }).click();

    await expect(page.getByRole("alert").filter({ hasText: "The game changed" })).toBeVisible();
    expect((await boardOf(page, gameId)).draw).toBeNull();

    // The screen now holds the latest version, so running again works.
    await runButton(page).click();
    await page.getByRole("button", { name: "Yes, run it" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "The draw has run" })).toBeVisible();
  });

  test("does not run when a player joined after the screen was opened, until the host has seen the new count", async ({ page }) => {
    const { gameId, join } = await seedGame(page.context(), { players: PLAYERS, gifts: 4 });
    await page.goto(`/games/${gameId}/draw`);
    await runButton(page).click();
    await join("Tomas");

    await page.getByRole("button", { name: "Yes, run it" }).click();

    await expect(page.getByRole("alert").filter({ hasText: "The game changed" })).toBeVisible();
    await expect(stat(page, "Players")).toContainText("4");
    expect((await boardOf(page, gameId)).draw).toBeNull();
  });

  test("keeps the screen and says so when the connection drops as the draw is run", async ({ page }) => {
    await openDraw(page);
    await runButton(page).click();
    await page.route("**/api/games/*/draw", (route) => route.abort());

    await page.getByRole("button", { name: "Yes, run it" }).click();

    await expect(page.getByRole("alert").filter({ hasText: "We could not reach the server" })).toBeVisible();
    await expect(runButton(page)).toBeFocused();
  });

  test("shows the longest suggested seed in full", async ({ page }) => {
    // Makes the suggestion one of the longest the word lists can give.
    await page.addInitScript(() => {
      const picks = [8322, 1, 6];
      crypto.getRandomValues = ((array: Uint32Array) => {
        array[0] = picks.shift() ?? 0;
        return array;
      }) as typeof crypto.getRandomValues;
    });
    await openDraw(page);

    await expect(seedBox(page)).toHaveValue("bright-lantern-8322");
    expect(await seedBox(page).evaluate((input) => input.scrollWidth <= input.clientWidth)).toBe(true);
  });

  test("tells a visitor who is not signed in, and hides a game that is not theirs", async ({ page, browser }) => {
    const gameId = await openDraw(page);

    const stranger = await (await browser.newContext()).newPage();
    await stranger.goto(new URL(`/games/${gameId}/draw`, page.url()).href);
    await expect(stranger.getByText("Log in as the host to run the draw.")).toBeVisible();
    await expect(stranger.getByRole("link", { name: "Log in" })).toBeVisible();

    await page.goto("/games/00000000-0000-4000-8000-000000000000/draw");
    await expect(page.getByText("We could not find that game.")).toBeVisible();
    await stranger.context().close();
  });
});
