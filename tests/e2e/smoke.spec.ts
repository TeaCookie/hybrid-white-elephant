import { expect, test } from "@playwright/test";
import { expectNoSidewaysScroll, expectTapTargetsBigEnough, expectVisibleKeyboardFocus } from "./checks";

test("the home page loads", async ({ page }) => {
  await page.goto("/");

  await expect(page).toHaveTitle("Hybrid White Elephant");
  await expect(page.getByRole("heading", { level: 1, name: "Hybrid White Elephant" })).toBeVisible();
  await expectNoSidewaysScroll(page);
  await expectTapTargetsBigEnough(page);
  await expectVisibleKeyboardFocus(page);
});

test("the app is wired to the throwaway database", async ({ request }) => {
  const response = await request.get("/api/health");

  expect(response.ok()).toBe(true);
  expect(await response.json()).toEqual({ status: "ok" });
});
