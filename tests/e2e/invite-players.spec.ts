import { randomBytes } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { readOutbox } from "../../src/adapters/fake-email";
import { expectPhoneFriendly } from "./checks";
import { lastEmailTo, linkIn, outboxFile } from "./outbox";
import { seedGame, seedHost } from "./seed";

const PASSWORD = "a long enough password";
const newAddress = () => `player-${randomBytes(6).toString("hex")}@example.com`;

// Inside the page's main content: Next.js adds its own (empty) alert for announcing page changes.
const alert = (page: Page) => page.getByRole("main").getByRole("alert");
const emailBox = (page: Page, n: number) => page.getByRole("textbox", { name: `Email address ${n}` });
const permissionBox = (page: Page) => page.getByRole("checkbox", { name: /I have permission to invite these people/ });
const sendButton = (page: Page) => page.getByRole("button", { name: "Send invitations" });
const emailsTo = (address: string) => readOutbox(outboxFile).filter((message) => message.to === address);

async function openInvite(page: Page, context = page.context()) {
  const { gameId } = await seedGame(context, { players: [], gifts: 0 });
  await page.goto(`/games/${gameId}/invite`);
  await expect(page.getByRole("heading", { level: 1, name: "Invite players" })).toBeVisible();
  return gameId;
}

test.describe("the host inviting players by email", () => {
  test("shows the form, explains the permission checkbox, and links back to the game", async ({ page }) => {
    const gameId = await openInvite(page);

    await expect(page.getByRole("banner").getByText("Host", { exact: true })).toBeVisible();
    await expect(page.getByText(/Add players to Office exchange by email/)).toBeVisible();
    await expect(emailBox(page, 1)).toBeVisible();
    await expect(permissionBox(page)).not.toBeChecked();
    await expect(permissionBox(page)).toHaveAccessibleDescription(/Only tick this if each person above has agreed/);
    await expect(page.getByRole("link", { name: "Back to the game" })).toHaveAttribute("href", `/games/${gameId}`);
    await expect(page.getByRole("link", { name: "What we store" })).toHaveAttribute("href", "/privacy");
    await expectPhoneFriendly(page);
  });

  test("is linked from the game's home", async ({ page }) => {
    const { gameId } = await seedGame(page.context(), { players: [], gifts: 0 });
    await page.goto(`/games/${gameId}`);

    await page.getByRole("link", { name: "Invite players" }).click();

    await expect(page).toHaveURL(new RegExp(`/games/${gameId}/invite$`));
    await expect(page.getByRole("heading", { level: 1, name: "Invite players" })).toBeVisible();
  });

  test("needs the permission checkbox ticked, and sends nothing without it", async ({ page }) => {
    await openInvite(page);
    const address = newAddress();
    await emailBox(page, 1).fill(address);

    await sendButton(page).click();

    await expect(alert(page)).toContainText("Confirm you have permission to invite these people");
    await expect(alert(page)).toContainText("Only invite people who have agreed");
    await expect(permissionBox(page)).toBeFocused();
    expect(emailsTo(address)).toHaveLength(0);
    await expectPhoneFriendly(page);
  });

  test("asks for at least one address", async ({ page }) => {
    await openInvite(page);
    await permissionBox(page).check();

    await sendButton(page).click();

    await expect(alert(page)).toContainText("Enter at least one email address");
    await expect(emailBox(page, 1)).toBeFocused();
  });

  test("marks an address that does not look right, and sends nothing", async ({ page }) => {
    await openInvite(page);
    await emailBox(page, 1).fill("not-an-email");
    await permissionBox(page).check();

    await sendButton(page).click();

    await expect(alert(page)).toContainText("Check these email addresses");
    await expect(page.getByText("not-an-email is not a valid email address. It should look like name@example.com.")).toBeVisible();
    await expect(emailBox(page, 1)).toHaveAttribute("aria-invalid", "true");
    await expect(emailBox(page, 1)).toHaveAccessibleDescription(/not a valid email address/);
    expect(emailsTo("not-an-email")).toHaveLength(0);
    await expectPhoneFriendly(page);
  });

  test("invites two players in one form and finds each invite in the fake email outbox", async ({ page }) => {
    await openInvite(page);
    const first = newAddress();
    const second = newAddress();
    await emailBox(page, 1).fill(first);
    await page.getByRole("button", { name: "Add another email" }).click();
    await expect(emailBox(page, 2)).toBeFocused();
    await emailBox(page, 2).fill(second);
    await permissionBox(page).check();

    await sendButton(page).click();

    await expect(page.getByRole("heading", { level: 2, name: "Results" })).toBeFocused();
    await expect(page.getByText(`Invite sent to ${first}.`)).toBeVisible();
    await expect(page.getByText(`Invite sent to ${second}.`)).toBeVisible();
    await expectPhoneFriendly(page);

    for (const address of [first, second]) {
      const message = await lastEmailTo(address);
      expect(message.subject).toContain("Office exchange");
      expect(linkIn(message, "/invite")).toMatch(/^\/invite\?token=/);
    }
  });

  test("an address typed twice gets one invite and a clear duplicate message", async ({ page }) => {
    await openInvite(page);
    const address = newAddress();
    await emailBox(page, 1).fill(address);
    await page.getByRole("button", { name: "Add another email" }).click();
    await emailBox(page, 2).fill(address.toUpperCase());
    await permissionBox(page).check();

    await sendButton(page).click();

    await expect(page.getByText(`Invite sent to ${address}.`)).toBeVisible();
    await expect(page.getByText(`${address} appeared more than once, so only one invite was sent to that address.`)).toBeVisible();
    await lastEmailTo(address);
    expect(emailsTo(address)).toHaveLength(1);
  });

  test("sending again to the same address sends a new link and says the old one no longer works", async ({ page }) => {
    await openInvite(page);
    const address = newAddress();
    await emailBox(page, 1).fill(address);
    await permissionBox(page).check();
    await sendButton(page).click();
    await expect(page.getByText(`Invite sent to ${address}.`)).toBeVisible();

    await emailBox(page, 1).fill(address);
    await sendButton(page).click();

    await expect(page.getByText(`New invite link sent to ${address}. The previous link no longer works.`)).toBeVisible();
    expect(emailsTo(address)).toHaveLength(2);
  });

  test("the host's own address is told it has already joined", async ({ page }) => {
    const email = await seedHost({ password: PASSWORD });
    expect((await page.request.post("/api/auth/login", { data: { email, password: PASSWORD } })).status()).toBe(200);
    const created = await page.request.post("/api/games", { data: { name: "Office exchange" } });
    expect(created.status()).toBe(201);
    const gameId: string = (await created.json()).id;
    await page.goto(`/games/${gameId}/invite`);

    await emailBox(page, 1).fill(email);
    await permissionBox(page).check();
    await sendButton(page).click();

    await expect(page.getByText(`${email} has already joined this game, so no new invite was sent.`)).toBeVisible();
    expect(emailsTo(email)).toHaveLength(0);
  });

  test("a signed-out visitor is sent to log in, and another host's game is not shown", async ({ page, browser }) => {
    const gameId = await openInvite(page);

    const strangerContext = await browser.newContext();
    await seedGame(strangerContext, { players: [], gifts: 0 });
    const stranger = await strangerContext.newPage();
    const response = await stranger.goto(new URL(`/games/${gameId}/invite`, page.url()).href);
    expect(response?.status()).toBe(404);
    await expect(stranger.getByRole("heading", { name: "Invite players" })).toHaveCount(0);
    await stranger.context().close();

    await page.context().clearCookies();
    await page.goto(`/games/${gameId}/invite`);
    await expect(page).toHaveURL(/\/login$/);
  });
});
