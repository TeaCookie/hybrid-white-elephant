import { expect, test, type Page } from "@playwright/test";
import { expectPhoneFriendly } from "./checks";
import { seedHost } from "./seed";

const PASSWORD = "a long enough password";

/** Signs a freshly seeded host in through the real login API, as the games-list tests do. */
async function signedInPage(page: Page) {
  const email = await seedHost({ password: PASSWORD });
  expect((await page.request.post("/api/auth/login", { data: { email, password: PASSWORD } })).status()).toBe(200);
  return email;
}

test.describe("creating a game", () => {
  test("a host creates a game by name and sees it listed", async ({ page }) => {
    await signedInPage(page);
    await page.goto("/games/new");

    await expect(page.getByRole("heading", { level: 1, name: "Create a game" })).toBeVisible();
    await expect(page.getByText(/up to 3 active games at once/)).toBeVisible();
    await page.getByLabel("Name of your game").fill("Winter office exchange");
    await page.getByRole("button", { name: "Create game" }).click();

    await expect(page).toHaveURL(/\/games$/);
    const game = page
      .getByRole("main")
      .getByRole("listitem")
      .filter({ has: page.getByRole("heading", { name: "Winter office exchange" }) });
    await expect(game).toContainText("Before the draw");
    await expect(page.getByText("1 of 3 active games used.")).toBeVisible();
    await expectPhoneFriendly(page);
  });

  test("an empty name is explained and the box is marked and focused", async ({ page }) => {
    await signedInPage(page);
    await page.goto("/games/new");

    await page.getByRole("button", { name: "Create game" }).click();

    const name = page.getByLabel("Name of your game");
    await expect(page.getByRole("main").getByRole("alert")).toContainText("Enter a name for your game");
    await expect(name).toHaveAttribute("aria-invalid", "true");
    await expect(name).toBeFocused();
    await expect(page).toHaveURL(/\/games\/new$/);
    await expectPhoneFriendly(page);
  });

  test("a name that is too long is explained", async ({ page }) => {
    await signedInPage(page);
    await page.goto("/games/new");

    await page.getByLabel("Name of your game").fill("x".repeat(101));
    await page.getByRole("button", { name: "Create game" }).click();

    const name = page.getByLabel("Name of your game");
    await expect(page.getByRole("main").getByRole("alert")).toContainText("That name is too long");
    await expect(page.getByRole("main").getByRole("alert")).toContainText("100 characters or fewer");
    await expect(name).toHaveAttribute("aria-invalid", "true");
    await expectPhoneFriendly(page);
  });

  test("a host with three active games is told in plain language and cannot create another", async ({ page }) => {
    await signedInPage(page);
    for (const name of ["First exchange", "Second exchange", "Third exchange"]) {
      expect((await page.request.post("/api/games", { data: { name } })).status()).toBe(201);
    }

    await page.goto("/games");
    await expect(page.getByText(/already have three active games, the most you can run at the same time/)).toBeVisible();

    await page.goto("/games/new");
    await expect(page.getByRole("main").getByRole("alert")).toContainText("You already have three active games");
    await expect(page.getByRole("main").getByRole("alert")).toContainText("End one of your active games before starting another");
    await expect(page.getByRole("button", { name: "Create game" })).toHaveAttribute("aria-disabled", "true");

    await page.getByLabel("Name of your game").fill("Fourth exchange");
    // The blocked button cannot be clicked, so Enter in the box stands in for trying to submit.
    await page.getByLabel("Name of your game").press("Enter");
    await expect(page).toHaveURL(/\/games\/new$/);
    await expect(page.getByText("Fourth exchange")).toHaveCount(0);
    await expectPhoneFriendly(page);
  });
});
