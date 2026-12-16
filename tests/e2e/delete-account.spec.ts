import { expect, test, type Page } from "@playwright/test";
import { expectPhoneFriendly } from "./checks";
import { seedHost } from "./seed";

const PASSWORD = "a long enough password";

const passwordBox = (page: Page) => page.getByLabel("Password", { exact: true });
const alert = (page: Page) => page.getByRole("main").getByRole("alert");
const deleteMyAccountButton = (page: Page) => page.getByRole("button", { name: "Delete my account", exact: true });
const yesDeleteButton = (page: Page) => page.getByRole("button", { name: "Yes, delete my account", exact: true });

async function logIn(page: Page, email: string, password = PASSWORD) {
  await page.goto("/login");
  await page.getByRole("textbox", { name: "Email" }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Your games" })).toBeVisible();
}

async function openDeleteAccount(page: Page) {
  await page.goto("/account/delete");
  await expect(page.getByRole("heading", { level: 1, name: "Delete your account" })).toBeVisible();
}

function expectWhatWillBeDeleted(page: Page, email: string) {
  return Promise.all([
    expect(page.getByText("What will be deleted")).toBeVisible(),
    expect(page.getByText(new RegExp(`Your host account for ${email.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`))).toBeVisible(),
    expect(page.getByText(/All your games, and everything in them/)).toBeVisible(),
    expect(page.getByText(/every Gift and its photo/)).toBeVisible(),
    expect(page.getByText(/every Player, Helper and Invitation/)).toBeVisible(),
    expect(page.getByText(/This cannot be undone/)).toBeVisible(),
    expect(page.getByText(/cannot log in with it again/)).toBeVisible(),
  ]);
}

test.describe("host deletes their account", () => {
  test("sends a signed-out visitor to log in", async ({ page }) => {
    await page.goto("/account/delete");
    await expect(page).toHaveURL(/\/login$/);
  });

  test("is linked from the host's games", async ({ page }) => {
    const email = await seedHost({ password: PASSWORD });
    await logIn(page, email);

    await page.getByRole("link", { name: "Delete your account" }).click();

    await expect(page.getByRole("heading", { level: 1, name: "Delete your account" })).toBeVisible();
    await expectWhatWillBeDeleted(page, email);
    await expectPhoneFriendly(page);
  });

  test("keeps the account when the host chooses to keep it", async ({ page }) => {
    const email = await seedHost({ password: PASSWORD });
    await logIn(page, email);
    await openDeleteAccount(page);

    await deleteMyAccountButton(page).click();
    await expect(page.getByRole("heading", { name: "Delete your account for good?" })).toBeVisible();
    await expect(passwordBox(page)).toBeVisible();
    await expect(page.getByRole("button", { name: "Keep my account" })).toBeFocused();
    await expectPhoneFriendly(page);

    await page.getByRole("button", { name: "Keep my account" }).click();

    await expect(page.getByRole("heading", { name: "Delete your account for good?" })).toBeHidden();
    await expect(deleteMyAccountButton(page)).toBeFocused();
    await expect(page.getByRole("link", { name: "Back to your games" })).toHaveAttribute("href", "/games");
    expect((await page.request.get("/api/account")).status()).toBe(200);
  });

  test("asks for the current password when the box is empty", async ({ page }) => {
    const email = await seedHost({ password: PASSWORD });
    await logIn(page, email);
    await openDeleteAccount(page);
    await deleteMyAccountButton(page).click();

    await yesDeleteButton(page).click();

    await expect(alert(page)).toContainText("Enter your password");
    await expect(passwordBox(page)).toHaveAttribute("aria-invalid", "true");
    await expect(passwordBox(page)).toBeFocused();
    expect((await page.request.get("/api/account")).status()).toBe(200);
  });

  test("a wrong password does not delete the account", async ({ page }) => {
    const email = await seedHost({ password: PASSWORD });
    await logIn(page, email);
    await openDeleteAccount(page);
    await deleteMyAccountButton(page).click();
    await passwordBox(page).fill("not the password");

    await yesDeleteButton(page).click();

    await expect(alert(page)).toContainText("That password doesn't match");
    await expect(alert(page)).toContainText("Your account was not deleted");
    await expect(passwordBox(page)).toHaveAttribute("aria-invalid", "true");
    await expect(passwordBox(page)).toBeFocused();
    await expectPhoneFriendly(page);
    expect((await page.request.get("/api/account")).status()).toBe(200);
  });

  test("says when the server could not be reached", async ({ page }) => {
    const email = await seedHost({ password: PASSWORD });
    await logIn(page, email);
    await page.route("**/api/account", async (route) => {
      if (route.request().method() === "DELETE") await route.abort("internetdisconnected");
      else await route.continue();
    });
    await openDeleteAccount(page);
    await deleteMyAccountButton(page).click();
    await passwordBox(page).fill(PASSWORD);

    await yesDeleteButton(page).click();

    await expect(alert(page)).toContainText("We couldn't reach the server");
    await expect(alert(page)).toContainText("Your account was not deleted");
  });

  test("says when the server had a problem", async ({ page }) => {
    const email = await seedHost({ password: PASSWORD });
    await logIn(page, email);
    await page.route("**/api/account", async (route) => {
      if (route.request().method() === "DELETE") await route.fulfill({ status: 500, json: { error: "server-error" } });
      else await route.continue();
    });
    await openDeleteAccount(page);
    await deleteMyAccountButton(page).click();
    await passwordBox(page).fill(PASSWORD);

    await yesDeleteButton(page).click();

    await expect(alert(page)).toContainText("Your account was not deleted");
    await expect(alert(page)).toContainText("Something went wrong on our side");
  });

  test("deletes the account and all the host's games, signs the host out, and the host cannot log in again", async ({ page }) => {
    const email = await seedHost({ password: PASSWORD });
    await logIn(page, email);

    const created = await page.request.post("/api/games", { data: { name: "Office exchange" } });
    expect(created.status()).toBe(201);
    const games = await page.request.get("/api/games");
    expect(games.status()).toBe(200);
    expect(await games.json()).toMatchObject({ games: [{ name: "Office exchange" }] });

    await openDeleteAccount(page);
    await expectWhatWillBeDeleted(page, email);
    await deleteMyAccountButton(page).click();
    await expect(page.getByRole("heading", { name: "Delete your account for good?" })).toBeVisible();
    await expect(page.getByText(/all your games, and everything in them, will be deleted/)).toBeVisible();
    await expect(page.getByText(/You will be signed out and cannot log in again/)).toBeVisible();
    await expectPhoneFriendly(page);

    await passwordBox(page).fill(PASSWORD);
    await yesDeleteButton(page).click();

    await expect(page).toHaveURL(/\/login\?account-deleted$/);
    await expect(page.getByRole("main").getByRole("status")).toContainText("Your account has been deleted");
    await expect(page.getByRole("main").getByRole("status")).toContainText("cannot log in with it");
    await expectPhoneFriendly(page);

    // Signed out for real, and the games went with the account.
    expect((await page.request.get("/api/account")).status()).toBe(401);
    expect((await page.request.get("/api/games")).status()).toBe(401);
    await page.goto("/games");
    await expect(page).toHaveURL(/\/login$/);

    // The deleted host cannot log in again.
    await page.goto("/login");
    await page.getByRole("textbox", { name: "Email" }).fill(email);
    await passwordBox(page).fill(PASSWORD);
    await page.getByRole("button", { name: "Log in", exact: true }).click();
    await expect(alert(page)).toContainText("We couldn't log you in");
    await expect(page).toHaveURL(/\/login$/);
  });
});
