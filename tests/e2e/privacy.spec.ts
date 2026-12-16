import { expect, test } from "@playwright/test";
import { expectPhoneFriendly } from "./checks";

test.describe("the privacy notice", () => {
  test("shows the same words, under headings, in the design system's look", async ({ page }) => {
    await page.goto("/privacy");

    await expect(page.getByRole("heading", { level: 1, name: "How we handle your email" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: "What we store" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: "Who can see your email" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: "Emails, signing in and your link" })).toBeVisible();

    await expect(page.getByText("The person running your gift exchange (the host) gave us your email address")).toBeVisible();
    await expect(page.getByText("We store your address encrypted, with a separate scrambled copy")).toBeVisible();
    await expect(page.getByText("Only the host can see your address. Helpers and other players see just your display name.")).toBeVisible();
    await expect(page.getByText("We never write your address to our logs, and we never sell or share it.")).toBeVisible();
    await expect(page.getByText("Every email we send has two links: one to stop all emails for this game")).toBeVisible();
    await expect(page.getByText("You never need an account or password to play. Your invite link signs the first device in.")).toBeVisible();
    await expect(page.getByText("we email you a six-digit code that expires in 10 minutes")).toBeVisible();

    await expect(page.getByRole("link", { name: "Back to the home page" })).toHaveAttribute("href", "/");
    await expectPhoneFriendly(page);
  });

  test("is linked from the sign-in screen", async ({ page }) => {
    await page.goto("/login");

    const link = page.getByRole("link", { name: "What we store" });
    await expect(link).toHaveAttribute("href", "/privacy");

    await link.click();
    await expect(page.getByRole("heading", { level: 1, name: "How we handle your email" })).toBeVisible();
  });

  test("is linked from the invite screen", async ({ page }) => {
    await page.goto("/invite");

    const link = page.getByRole("link", { name: "How we handle your email" });
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute("href", "/privacy");

    await link.click();
    await expect(page.getByRole("heading", { level: 1, name: "How we handle your email" })).toBeVisible();
    await expectPhoneFriendly(page);
  });
});
