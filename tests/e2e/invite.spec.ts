import { expect, test, type Page } from "@playwright/test";
import { seedInvite } from "./seed";

const nameBox = (page: Page) => page.getByRole("textbox", { name: "Display name" });
const save = (page: Page) => page.getByRole("button", { name: "Save" });

async function reachNameStep(page: Page) {
  await page.goto(await seedInvite(page.context().browser()!));
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Pick a display name" })).toBeVisible();
}

// No phone layout checks yet: the invite screens are unstyled until they are redesigned (#45, #47).
test.describe("choosing a display name", () => {
  for (const [what, typed] of [["nothing", ""], ["only spaces", "   "]] as const) {
    test(`is refused with ${what} typed, saying why`, async ({ page }) => {
      await reachNameStep(page);

      await nameBox(page).fill(typed);
      await save(page).click();

      await expect(page.getByRole("alert").filter({ hasText: "Enter a display name." })).toBeVisible();
      await expect(nameBox(page)).toHaveAttribute("aria-invalid", "true");
      await expect(nameBox(page)).toHaveAccessibleDescription("Enter a display name.");
      await expect(nameBox(page)).toBeFocused();
    });
  }

  test("takes a name and seats the player", async ({ page }) => {
    await reachNameStep(page);

    await nameBox(page).fill("Maya");
    await save(page).click();

    await expect(page.getByRole("heading", { level: 1, name: "You are in" })).toBeVisible();
  });
});
