import { expect, test, type Page } from "@playwright/test";
import { expectPhoneFriendly } from "./checks";
import { lastEmailTo, linkIn } from "./outbox";
import { seedGame } from "./seed";

const card = (page: Page, name: string) => page.getByRole("main").getByRole("listitem").filter({ has: page.getByRole("heading", { name }) });
const rotateButton = (page: Page, name: string) =>
  card(page, name).getByRole("button", { name: `Rotate link for ${name}` });

test.describe("the host rotating a player's link", () => {
  test("asks first, then the old link stops working and the new emailed link gets the player in", async ({ page, context, browser }) => {
    const { gameId } = await seedGame(context, { players: ["Priya"], gifts: 1 });

    const invited = await context.request.post(`/api/games/${gameId}/invites`, {
      data: { permissionToInvite: true, emails: ["ada@example.com"] },
    });
    expect(invited.ok()).toBe(true);
    const oldLink = linkIn(await lastEmailTo("ada@example.com"), "/invite");

    // Ada takes her seat from the emailed link on her own device.
    const adaContext = await browser.newContext({ baseURL: test.info().project.use.baseURL });
    const ada = await adaContext.newPage();
    await ada.goto(oldLink);
    await ada.getByRole("button", { name: "Continue" }).click();
    await ada.getByRole("textbox", { name: "Display name" }).fill("Ada");
    await ada.getByRole("button", { name: "Save" }).click();
    await expect(ada.getByRole("heading", { level: 1, name: "You are in" })).toBeVisible();

    await page.goto(`/games/${gameId}`);
    await expect(card(page, "Ada")).toBeVisible();

    await rotateButton(page, "Ada").click();

    const confirm = page.getByRole("region", { name: "Rotate Ada's link?" });
    await expect(confirm).toContainText("Their old link will stop working at once");
    await expect(confirm.getByRole("button", { name: "Not yet" })).toBeFocused();
    await expectPhoneFriendly(page);

    // Not yet leaves her link working: asking again still offers the rotation.
    await confirm.getByRole("button", { name: "Not yet" }).click();
    await expect(confirm).toBeHidden();
    await expect(rotateButton(page, "Ada")).toBeFocused();

    await rotateButton(page, "Ada").click();
    await page.getByRole("button", { name: "Yes, rotate it" }).click();

    await expect(card(page, "Ada").getByRole("status")).toContainText("Ada's old link no longer works");
    await expect(card(page, "Ada")).toContainText("A new link has been emailed to them.");
    await expectPhoneFriendly(page);

    // The link she was emailed is new, and the old one now fails on a fresh device.
    const newLink = linkIn(await lastEmailTo("ada@example.com"), "/invite");
    expect(newLink).not.toBe(oldLink);

    const freshContext = await browser.newContext({ baseURL: test.info().project.use.baseURL });
    const fresh = await freshContext.newPage();
    await fresh.goto(oldLink);
    await expect(fresh.getByRole("heading", { level: 1, name: "This invite link does not work" })).toBeVisible();

    await ada.goto(newLink);
    await ada.getByRole("button", { name: "Continue" }).click();
    await expect(ada.getByRole("heading", { level: 1, name: "You are in" })).toBeVisible();

    await adaContext.close();
    await freshContext.close();
  });

  test("does not offer to rotate the host's own link", async ({ page, context }) => {
    const { gameId } = await seedGame(context, { players: ["Priya"], gifts: 1 });
    await page.goto(`/games/${gameId}`);

    await expect(rotateButton(page, "Priya")).toBeVisible();
    await expect(card(page, "Host (you)").getByRole("button", { name: /Rotate link/ })).toHaveCount(0);
    await expectPhoneFriendly(page);
  });
});
