import { randomBytes } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { readOutbox } from "../../src/adapters/fake-email";
import { expectPhoneFriendly } from "./checks";
import { lastEmailTo, linkIn, outboxFile } from "./outbox";
import { seedHost } from "./seed";

const OLD_PASSWORD = "a long enough password";
const NEW_PASSWORD = "a brand new password";

const emailBox = (page: Page) => page.getByRole("textbox", { name: "Email" });
// Password inputs have no textbox role, so they are found by their labels instead.
const newPasswordBox = (page: Page) => page.getByLabel("New password", { exact: true });
const confirmPasswordBox = (page: Page) => page.getByLabel("Confirm new password", { exact: true });
const sendResetLink = (page: Page) => page.getByRole("button", { name: "Send reset link" });
const resetPassword = (page: Page) => page.getByRole("button", { name: "Reset password" });
// Inside the page's main content: Next.js adds its own (empty) alert for announcing page changes.
const alert = (page: Page) => page.getByRole("main").getByRole("alert");

const newAddress = () => `host-${randomBytes(6).toString("hex")}@example.com`;

async function openForgot(page: Page) {
  await page.goto("/forgot-password");
  await expect(page.getByRole("heading", { level: 1, name: "Forgot your password" })).toBeVisible();
}

/** Asks for a reset link through the forgot screen and returns the emailed reset path for that address. */
async function requestResetLink(page: Page, email: string): Promise<string> {
  await openForgot(page);
  await emailBox(page).fill(email);
  await sendResetLink(page).click();
  await expect(page.getByRole("heading", { level: 1, name: "Check your email" })).toBeVisible();
  return linkIn(await lastEmailTo(email), "/reset-password");
}

async function openReset(page: Page, path: string) {
  await page.goto(path);
  await expect(page.getByRole("heading", { level: 1, name: "Reset your password" })).toBeVisible();
}

async function changePassword(page: Page, password: string) {
  await newPasswordBox(page).fill(password);
  await confirmPasswordBox(page).fill(password);
  await resetPassword(page).click();
}

test.describe("host forgot password", () => {
  test("shows the form, with the ways to log in or sign up instead", async ({ page }) => {
    await page.goto("/login");
    await page.getByRole("link", { name: "Forgot your password?" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Forgot your password" })).toBeVisible();

    await expect(emailBox(page)).toBeVisible();
    await expect(page.getByText(/send you a link to choose a new password/)).toBeVisible();
    await expect(page.getByRole("link", { name: "Back to log in" })).toHaveAttribute("href", "/login");
    await expect(page.getByRole("link", { name: "New host? Create an account" })).toHaveAttribute("href", "/signup");
    await expectPhoneFriendly(page);
  });

  test("asks for the email when the box is empty", async ({ page }) => {
    await openForgot(page);

    await sendResetLink(page).click();

    await expect(alert(page)).toContainText("Enter your email");
    await expect(emailBox(page)).toHaveAttribute("aria-invalid", "true");
    await expect(emailBox(page)).toBeFocused();
    await expectPhoneFriendly(page);
  });

  test("explains an email address that does not look right", async ({ page }) => {
    await openForgot(page);
    await emailBox(page).fill("bob@");

    await sendResetLink(page).click();

    await expect(alert(page)).toContainText("Check your email address");
    await expect(alert(page)).toContainText("name@example.com");
    await expect(emailBox(page)).toHaveAttribute("aria-invalid", "true");
    await expect(emailBox(page)).toHaveAccessibleDescription(/Check your email address/);
    await expectPhoneFriendly(page);
  });

  test("always shows the same confirmation, account or not", async ({ page }) => {
    const unknown = newAddress();
    await openForgot(page);
    await emailBox(page).fill(unknown);
    await sendResetLink(page).click();
    await expect(page.getByRole("heading", { level: 1, name: "Check your email" })).toBeVisible();
    const unknownStatus = await page.getByRole("status").textContent();
    await expectPhoneFriendly(page);
    // No account, so no email was sent anywhere for that address.
    expect(readOutbox(outboxFile).some((message) => message.to === unknown)).toBe(false);

    const known = await seedHost({ password: OLD_PASSWORD });
    await openForgot(page);
    await emailBox(page).fill(known);
    await sendResetLink(page).click();
    await expect(page.getByRole("heading", { level: 1, name: "Check your email" })).toBeVisible();
    const knownStatus = await page.getByRole("status").textContent();
    await expectPhoneFriendly(page);

    // The two sides differ only in the address typed, never in whether an account was found.
    expect(unknownStatus?.replace(unknown, "<email>")).toBe(knownStatus?.replace(known, "<email>"));
    expect(knownStatus).toContain(`If an account exists for ${known}, we sent it a reset link`);
    // The account that exists really was emailed.
    await lastEmailTo(known);
  });

  test("says to check your email and can start again with a different address", async ({ page }) => {
    const email = await seedHost({ password: OLD_PASSWORD });
    await requestResetLink(page, email);

    await expect(page.getByRole("status")).toContainText(`If an account exists for ${email}, we sent it a reset link`);
    await expect(page.getByRole("status")).toContainText("within one hour");
    await expect(page.getByRole("heading", { level: 1, name: "Check your email" })).toBeFocused();
    await expect(page.getByText(/Check your spam folder/)).toBeVisible();
    await expectPhoneFriendly(page);

    await page.getByRole("button", { name: "Use a different email" }).click();

    await expect(page.getByRole("heading", { level: 1, name: "Forgot your password" })).toBeVisible();
    await expect(emailBox(page)).toHaveValue(email);
  });

  test("says when the server could not be reached, and nothing was sent", async ({ page }) => {
    await page.route("**/api/auth/forgot-password", (route) => route.abort("internetdisconnected"));
    await openForgot(page);
    await emailBox(page).fill(newAddress());

    await sendResetLink(page).click();

    await expect(alert(page)).toContainText("We couldn't reach the server");
    await expect(alert(page)).toContainText("Nothing was sent");
    await expectPhoneFriendly(page);
  });

  test("says when the server had a problem", async ({ page }) => {
    await page.route("**/api/auth/forgot-password", (route) => route.fulfill({ status: 500, json: { error: "internal" } }));
    await openForgot(page);
    await emailBox(page).fill(newAddress());

    await sendResetLink(page).click();

    await expect(alert(page)).toContainText("We couldn't send the reset link");
    await expect(alert(page)).toContainText("Try again in a moment");
  });
});

test.describe("host reset password", () => {
  test("completes a reset from the emailed link, then logs in with the new password", async ({ page }) => {
    const email = await seedHost({ password: OLD_PASSWORD });
    const link = await requestResetLink(page, email);

    await openReset(page, link);
    await expect(newPasswordBox(page)).toHaveAccessibleDescription(/At least 8 characters/);
    await expectPhoneFriendly(page);

    await changePassword(page, NEW_PASSWORD);

    await expect(page.getByRole("heading", { level: 1, name: "Password changed" })).toBeVisible();
    await expect(page.getByRole("status")).toHaveText("Your password has been changed. Log in with your new password.");
    await expect(page.getByRole("heading", { level: 1, name: "Password changed" })).toBeFocused();
    await expect(page.getByRole("link", { name: "Log in" })).toHaveAttribute("href", "/login");
    await expectPhoneFriendly(page);

    // The old password no longer opens the account; the new one does, through the log in screen.
    const oldLogin = await page.request.post("/api/auth/login", { data: { email, password: OLD_PASSWORD } });
    expect(oldLogin.status()).toBe(401);

    await page.goto("/login");
    await emailBox(page).fill(email);
    await page.getByLabel("Password", { exact: true }).fill(NEW_PASSWORD);
    await page.getByRole("button", { name: "Log in", exact: true }).click();
    await expect(page).toHaveURL(/\/games$/);
    await expect(page.getByRole("heading", { level: 1, name: "Your games" })).toBeVisible();
  });

  test("a link that was already used says so, and offers a new link or log in", async ({ page }) => {
    const email = await seedHost({ password: OLD_PASSWORD });
    const link = await requestResetLink(page, email);
    await openReset(page, link);
    await changePassword(page, NEW_PASSWORD);
    await expect(page.getByRole("heading", { level: 1, name: "Password changed" })).toBeVisible();

    // The form cannot know the link is spent until the server is asked, so sending again is turned away.
    await page.goto(link);
    await expect(page.getByRole("heading", { level: 1, name: "Reset your password" })).toBeVisible();
    await changePassword(page, NEW_PASSWORD);

    await expect(page.getByRole("heading", { level: 1, name: "Link not valid" })).toBeVisible();
    await expect(alert(page)).toContainText("This link doesn't work");
    await expect(alert(page)).toContainText("used already");
    await expect(alert(page)).toContainText("more than one hour old");
    await expect(page.getByRole("link", { name: "Request a new reset link" })).toHaveAttribute("href", "/forgot-password");
    await expect(page.getByRole("link", { name: "Log in" })).toHaveAttribute("href", "/login");
    await expectPhoneFriendly(page);
  });

  test("a made-up link is turned away when the new password is sent", async ({ page }) => {
    await openReset(page, "/reset-password?token=not-a-real-token");
    await changePassword(page, NEW_PASSWORD);

    await expect(page.getByRole("heading", { level: 1, name: "Link not valid" })).toBeVisible();
    await expect(alert(page)).toContainText("This link doesn't work");
    await expectPhoneFriendly(page);
  });

  test("a missing link is not valid", async ({ page }) => {
    await page.goto("/reset-password");

    await expect(page.getByRole("heading", { level: 1, name: "Link not valid" })).toBeVisible();
    await expect(alert(page)).toContainText("This link doesn't work");
    await expect(page.getByRole("link", { name: "Request a new reset link" })).toHaveAttribute("href", "/forgot-password");
    await expectPhoneFriendly(page);
  });

  test("asks for both boxes when one is empty", async ({ page }) => {
    await openReset(page, "/reset-password?token=some-token");
    await newPasswordBox(page).fill(NEW_PASSWORD);

    await resetPassword(page).click();

    await expect(alert(page)).toContainText("Enter a new password");
    await expect(confirmPasswordBox(page)).toHaveAttribute("aria-invalid", "true");
    await expect(newPasswordBox(page)).not.toHaveAttribute("aria-invalid", "true");
    await expect(confirmPasswordBox(page)).toBeFocused();
    await expectPhoneFriendly(page);
  });

  test("explains when the two passwords do not match", async ({ page }) => {
    await openReset(page, "/reset-password?token=some-token");
    await newPasswordBox(page).fill(NEW_PASSWORD);
    await confirmPasswordBox(page).fill("a different password");

    await resetPassword(page).click();

    await expect(alert(page)).toContainText("Passwords don't match");
    await expect(confirmPasswordBox(page)).toHaveAttribute("aria-invalid", "true");
    await expect(confirmPasswordBox(page)).toBeFocused();
    await expectPhoneFriendly(page);
  });

  test("explains a password that is too short, then still accepts the same link", async ({ page }) => {
    const email = await seedHost({ password: OLD_PASSWORD });
    const link = await requestResetLink(page, email);
    await openReset(page, link);

    await changePassword(page, "short");

    await expect(alert(page)).toContainText("Choose a longer password");
    await expect(alert(page)).toContainText("at least 8 characters");
    await expect(newPasswordBox(page)).toHaveAttribute("aria-invalid", "true");
    await expect(newPasswordBox(page)).toHaveAccessibleDescription(/Choose a longer password/);
    await expectPhoneFriendly(page);

    await changePassword(page, NEW_PASSWORD);
    await expect(page.getByRole("heading", { level: 1, name: "Password changed" })).toBeVisible();
  });

  test("explains a password that is too long", async ({ page }) => {
    await openReset(page, "/reset-password?token=some-token");

    await changePassword(page, "x".repeat(129));

    await expect(alert(page)).toContainText("Choose a shorter password");
    await expect(alert(page)).toContainText("at most 128 characters");
    await expect(newPasswordBox(page)).toHaveAttribute("aria-invalid", "true");
  });

  test("shows the server's password rule when it refuses the new password", async ({ page }) => {
    await page.route("**/api/auth/reset-password", (route) =>
      route.fulfill({ status: 422, json: { error: "password-too-short" } }),
    );
    await openReset(page, "/reset-password?token=some-token");

    await changePassword(page, NEW_PASSWORD);

    await expect(alert(page)).toContainText("Choose a longer password");
    await expect(newPasswordBox(page)).toHaveAttribute("aria-invalid", "true");
    await expect(page).toHaveURL(/\/reset-password\?token=some-token$/);
  });

  test("says when the server could not be reached, and the password was not changed", async ({ page }) => {
    await page.route("**/api/auth/reset-password", (route) => route.abort("internetdisconnected"));
    await openReset(page, "/reset-password?token=some-token");

    await changePassword(page, NEW_PASSWORD);

    await expect(alert(page)).toContainText("We couldn't reach the server");
    await expect(alert(page)).toContainText("Your password was not changed");
    await expectPhoneFriendly(page);
  });

  test("says when the server had a problem", async ({ page }) => {
    await page.route("**/api/auth/reset-password", (route) => route.fulfill({ status: 500, json: { error: "internal" } }));
    await openReset(page, "/reset-password?token=some-token");

    await changePassword(page, NEW_PASSWORD);

    await expect(alert(page)).toContainText("Your password was not changed");
    await expect(alert(page)).toContainText("Try again in a moment");
  });
});
