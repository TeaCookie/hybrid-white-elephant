import { expect, test, type Page } from "@playwright/test";
import { expectPhoneFriendly } from "./checks";
import { seedGame } from "./seed";

const card = (page: Page, name: string) =>
  page.getByRole("main").getByRole("listitem").filter({ has: page.getByRole("heading", { name }) });

async function invite(page: Page, gameId: string, email: string) {
  const response = await page.context().request.post(`/api/games/${gameId}/invites`, {
    data: { permissionToInvite: true, emails: [email] },
  });
  expect(response.status(), await response.text()).toBe(200);
}

async function appointHelper(page: Page, gameId: string, displayName: string) {
  const members = (await (await page.context().request.get(`/api/games/${gameId}/members`)).json()).members as {
    id: string;
    displayName: string;
  }[];
  const person = members.find((m) => m.displayName === displayName);
  expect(person, `no member named ${displayName}`).toBeTruthy();
  const { board } = await (await page.context().request.get(`/api/games/${gameId}`)).json();
  const response = await page.context().request.post(`/api/games/${gameId}/helpers`, {
    data: { memberId: person!.id, version: board.version },
  });
  expect(response.status(), await response.text()).toBe(200);
}

test.describe("the host's member list", () => {
  test("shows name, role, joined state and email, with invitations apart and not renameable", async ({ page }) => {
    const { gameId } = await seedGame(page.context(), { players: ["Maya", "Dev"], gifts: 2 });
    await invite(page, gameId, "priya@example.com");
    await appointHelper(page, gameId, "Dev");

    await page.goto(`/games/${gameId}/members`);

    await expect(page.getByRole("heading", { level: 1, name: "Members" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: "Members (3)" })).toBeVisible();
    await expect(page.getByText("Only you can see email addresses here.")).toBeVisible();

    const maya = card(page, "Maya");
    await expect(maya).toContainText("Player");
    await expect(maya).toContainText("Joined");
    await expect(maya.getByRole("button", { name: "Rename Maya" })).toBeVisible();

    const dev = card(page, "Dev");
    await expect(dev).toContainText("Helper");
    await expect(dev).toContainText("Player");
    await expect(dev).toContainText("Joined");

    const host = card(page, "Host");
    await expect(host).toContainText("Host");
    await expect(host).toContainText("Joined");
    await expect(host.getByText(/@example\.com/)).toBeVisible();

    await expect(page.getByRole("heading", { level: 2, name: "Invitations (1)" })).toBeVisible();
    const priya = card(page, "priya@example.com");
    await expect(priya).toContainText("Invitation");
    await expect(priya).toContainText("Not yet joined");
    await expect(priya).toContainText("not opened yet");
    await expect(priya.getByRole("button", { name: /Rename/ })).toHaveCount(0);
    await expect(page.getByRole("textbox")).toHaveCount(0);

    await expectPhoneFriendly(page);
  });

  test("the game home links to the members screen", async ({ page, context }) => {
    const { gameId } = await seedGame(context, { players: ["Maya"], gifts: 1 });

    await page.goto(`/games/${gameId}`);

    await page.getByRole("link", { name: "Members" }).click();

    await expect(page).toHaveURL(new RegExp(`/games/${gameId}/members$`));
    await expect(page.getByRole("heading", { level: 1, name: "Members" })).toBeVisible();
  });

  test("renaming a player works and says so", async ({ page }) => {
    const { gameId } = await seedGame(page.context(), { players: ["Maya", "Dev"], gifts: 2 });
    await page.goto(`/games/${gameId}/members`);

    await page.getByRole("button", { name: "Rename Maya" }).click();
    const box = page.getByRole("textbox", { name: "New display name for Maya" });
    await expect(box).toBeFocused();
    await expect(box).toHaveValue("Maya");
    await box.fill("Maya Chen");
    await page.getByRole("button", { name: "Save name" }).click();

    await expect(page.getByRole("status").filter({ hasText: "Renamed Maya to Maya Chen." })).toBeVisible();
    await expect(card(page, "Maya Chen")).toBeVisible();
    await expect(page.getByRole("button", { name: "Rename Maya Chen" })).toBeFocused();
    await expectPhoneFriendly(page);

    const members = (await (await page.context().request.get(`/api/games/${gameId}/members`)).json()).members as {
      displayName: string;
    }[];
    expect(members.map((m) => m.displayName)).toContain("Maya Chen");
    expect(members.map((m) => m.displayName)).not.toContain("Maya");
  });

  test("a name already taken is reported in words, and Cancel sends focus back", async ({ page }) => {
    const { gameId } = await seedGame(page.context(), { players: ["Maya", "Dev"], gifts: 2 });
    await page.goto(`/games/${gameId}/members`);

    await page.getByRole("button", { name: "Rename Dev" }).click();
    const box = page.getByRole("textbox", { name: "New display name for Dev" });
    await expect(box).toBeFocused();
    await box.fill("MAYA");
    await page.getByRole("button", { name: "Save name" }).click();

    const alert = page.getByRole("alert").filter({ hasText: "already taken" });
    await expect(alert).toBeVisible();
    await expect(box).toHaveAttribute("aria-invalid", "true");
    await expect(box).toHaveAccessibleDescription(/already taken/);
    await expect(box).toBeFocused();

    await page.getByRole("button", { name: "Cancel" }).click();

    await expect(page.getByRole("textbox")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Rename Dev" })).toBeFocused();
    await expect(card(page, "Dev")).toBeVisible();
  });

  test("a visitor who is not the host sees no addresses, and an unknown game looks missing", async ({ page, browser }) => {
    const { gameId } = await seedGame(page.context(), { players: ["Maya"], gifts: 1 });
    await invite(page, gameId, "priya@example.com");

    const stranger = await (await browser.newContext({ baseURL: test.info().project.use.baseURL })).newPage();
    await stranger.goto(`/games/${gameId}/members`);

    await expect(stranger.getByText("Log in as the host to see the members of this game.")).toBeVisible();
    await expect(stranger.getByRole("link", { name: "Log in" })).toBeVisible();
    await expect(stranger.getByText(/@example\.com/)).toHaveCount(0);
    await expect(stranger.getByText("Maya", { exact: true })).toHaveCount(0);
    await stranger.context().close();

    await page.goto("/games/00000000-0000-4000-8000-000000000000/members");
    await expect(page.getByText("We could not find that game.")).toBeVisible();
  });
});
