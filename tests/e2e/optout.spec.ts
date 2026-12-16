import { expect, test } from "@playwright/test";
import { expectPhoneFriendly } from "./checks";
import { seedOptOutLink } from "./seed";

test.describe("email choices from an emailed link", () => {
  test("stop all emails: opening the link changes nothing until the button is pressed", async ({ page, context }) => {
    await page.goto(await seedOptOutLink(context, "stop-emails"));

    await expect(page.getByRole("heading", { level: 1, name: "Stop all emails for this game" })).toBeVisible();
    await expect(page.getByText("You will stay in the game but we will send you nothing more about it.")).toBeVisible();
    await expect(page.getByRole("heading", { name: "No more emails" })).toHaveCount(0);
    await expectPhoneFriendly(page);

    await page.getByRole("button", { name: "Stop all emails" }).click();

    await expect(page.getByRole("heading", { level: 1, name: "No more emails" })).toBeVisible();
    await expect(page.getByRole("status")).toContainText("We will not email you again about this game. Your seat is unchanged.");
    await expectPhoneFriendly(page);
  });

  test("remove me: opening the link changes nothing until the button is pressed", async ({ page, context }) => {
    await page.goto(await seedOptOutLink(context, "remove-me"));

    await expect(page.getByRole("heading", { level: 1, name: "Remove me and delete my email" })).toBeVisible();
    await expect(page.getByText("This deletes your email address and takes you out of the game now.")).toBeVisible();
    await expect(page.getByRole("heading", { name: "You have been removed" })).toHaveCount(0);
    await expectPhoneFriendly(page);

    await page.getByRole("button", { name: "Remove me and delete my email" }).click();

    await expect(page.getByRole("heading", { level: 1, name: "You have been removed" })).toBeVisible();
    await expect(page.getByRole("status")).toContainText("Your email address has been deleted and your seat is gone.");
    await expectPhoneFriendly(page);
  });

  test("a link whose token does not match fails when the button is pressed", async ({ page, context }) => {
    const url = new URL(await seedOptOutLink(context, "stop-emails"), "http://localhost");
    url.searchParams.set("token", "not-the-token");
    await page.goto(`${url.pathname}${url.search}`);

    await expect(page.getByRole("heading", { level: 1, name: "Stop all emails for this game" })).toBeVisible();
    await page.getByRole("button", { name: "Stop all emails" }).click();

    await expect(page.getByRole("heading", { level: 1, name: "This link does not work" })).toBeVisible();
    await expect(page.getByRole("alert")).toContainText("It may be incomplete. Try the link from the email again.");
    await expectPhoneFriendly(page);
  });

  test("a bare visit with no link details shows the failure straight away", async ({ page }) => {
    await page.goto("/optout");

    await expect(page.getByRole("heading", { level: 1, name: "This link does not work" })).toBeVisible();
    await expect(page.getByRole("alert")).toContainText("It may be incomplete. Try the link from the email again.");
    await expectPhoneFriendly(page);
  });
});
