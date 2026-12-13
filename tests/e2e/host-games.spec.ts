import { expect, test, type Page } from "@playwright/test";
import { expectPhoneFriendly } from "./checks";
import { purgeAsEndedAt, seedGame, seedHost } from "./seed";

const PASSWORD = "a long enough password";
const card = (page: Page, name: string) => page.getByRole("main").getByRole("listitem").filter({ has: page.getByRole("heading", { name }) });

test.describe("the host's games", () => {
  test("a new host sees an empty state", async ({ page }) => {
    const email = await seedHost({ password: PASSWORD });
    expect((await page.request.post("/api/auth/login", { data: { email, password: PASSWORD } })).status()).toBe(200);
    await page.goto("/games");

    await expect(page.getByRole("heading", { level: 2, name: "No games yet" })).toBeVisible();
    await expect(page.getByText("Games you create show up here")).toBeVisible();
    await expectPhoneFriendly(page);
  });

  test("shows a created game with its counts and state", async ({ page, context }) => {
    await seedGame(context, { players: ["Priya", "Sam"], gifts: 3 });
    await page.goto("/games");

    const game = card(page, "Office exchange");
    await expect(game).toContainText("2 players, 3 gifts");
    await expect(game).toContainText("Before the draw");
    await expect(page.getByText("1 of 3 active games used.")).toBeVisible();
    await expectPhoneFriendly(page);
  });

  test("opening a game goes to its home, with a card for each player and their gifts", async ({ page, context }) => {
    const { gameId, join } = await seedGame(context, { players: ["Priya", "Sam"], gifts: 3 });
    await join("Lee");
    await page.goto("/games");
    await page.getByRole("link", { name: /Office exchange/ }).click();

    await expect(page).toHaveURL(new RegExp(`/games/${gameId}$`));
    await expect(page.getByRole("heading", { level: 1, name: "Office exchange" })).toBeVisible();
    await expect(page.getByText("Before the draw")).toBeVisible();

    await expect(page.getByRole("heading", { level: 2, name: "Players (2)" })).toBeVisible();
    await expect(card(page, "Priya").getByRole("img")).toHaveCount(2);
    await expect(card(page, "Priya")).toContainText("Gift 1");
    await expect(card(page, "Priya")).toContainText("Gift 3");
    await expect(card(page, "Sam")).toContainText("Wrapped");

    await expect(page.getByRole("heading", { level: 2, name: "No gift registered yet (2)" })).toBeVisible();
    await expect(card(page, "Lee")).toContainText("Not playing until a gift is registered.");
    await expect(card(page, "Host (you)")).toBeVisible();

    await expect(page.getByRole("link", { name: "Register gifts" })).toHaveAttribute("href", `/games/${gameId}/gifts`);
    await expect(page.getByRole("link", { name: "Go to the draw" })).toHaveAttribute("href", `/games/${gameId}/draw`);
    await expectPhoneFriendly(page);

    await page.getByRole("link", { name: "Back to your games" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Your games" })).toBeVisible();
  });

  test("a drawn game says it is in play", async ({ page, context }) => {
    const { gameId } = await seedGame(context, { players: ["Priya", "Sam"], gifts: 2 });
    const { board } = await (await context.request.get(`/api/games/${gameId}`)).json();
    const drawn = await context.request.post(`/api/games/${gameId}/draw`, { data: { seed: "sleigh-bells", version: board.version } });
    expect(drawn.status()).toBe(200);

    await page.goto("/games");
    await expect(card(page, "Office exchange")).toContainText("In play");
    await page.goto(`/games/${gameId}`);
    await expect(page.getByText("In play")).toBeVisible();
    await expect(page.getByRole("link", { name: "See the draw" })).toBeVisible();
    await expectPhoneFriendly(page);
  });

  test.describe("after cleanup", () => {
    test.use({ timezoneId: "America/Cambridge_Bay" });

    test("a finished game is left as its name and the date it ended", async ({ page, context }) => {
      const { gameId } = await seedGame(context, { players: ["Priya", "Sam"], gifts: 2 });
      // The evening of the 19th where the host is, though already the 20th in UTC.
      await purgeAsEndedAt(gameId, new Date("2025-12-20T03:00:00Z"));
      await page.goto("/games");

      const stub = card(page, "Office exchange");
      await expect(stub).toContainText("Ended 19 December 2025");
      await expect(stub).toContainText("Finished");
      await expect(stub).not.toContainText(/player|gift/);
      await expect(stub.getByRole("link")).toHaveCount(0);
      await expect(page.getByText("0 of 3 active games used.")).toBeVisible();
      await expectPhoneFriendly(page);
    });
  });

  test("another host's game is not shown", async ({ page, context, browser }) => {
    const { gameId } = await seedGame(context, { players: ["Priya"], gifts: 1 });
    const stranger = await browser.newContext();
    await seedGame(stranger, { players: [], gifts: 0 });
    const other = await stranger.newPage();

    const response = await other.goto(new URL(`/games/${gameId}`, test.info().project.use.baseURL).href);
    expect(response?.status()).toBe(404);
    await expect(other.getByText("Priya")).toHaveCount(0);
    await stranger.close();
  });

  test("a signed-out visitor is sent to log in", async ({ page }) => {
    await page.goto("/games/00000000-0000-4000-8000-000000000000");
    await expect(page).toHaveURL(/\/login$/);
  });
});
