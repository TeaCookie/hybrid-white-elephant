import { randomBytes } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { expectPhoneFriendly } from "./checks";
import { lastEmailTo, linkIn } from "./outbox";

const emailBox = (page: Page) => page.getByRole("textbox", { name: "Email" });
// A password input has no textbox role, so it is found by its label instead.
const passwordBox = (page: Page) => page.getByLabel("Password", { exact: true });
const createAccount = (page: Page) => page.getByRole("button", { name: "Create account" });
// Inside the page's main content: Next.js adds its own (empty) alert for announcing page changes.
const alert = (page: Page) => page.getByRole("main").getByRole("alert");

/** A fresh address for each test, so tests never see each other's emails. */
const newAddress = () => `host-${randomBytes(6).toString("hex")}@example.com`;

async function openSignup(page: Page) {
  await page.goto("/signup");
  await expect(page.getByRole("heading", { level: 1, name: "Sign up" })).toBeVisible();
}

async function signUp(page: Page, email: string, password = "a long enough password") {
  await openSignup(page);
  await emailBox(page).fill(email);
  await passwordBox(page).fill(password);
  await createAccount(page).click();
  await expect(page.getByRole("heading", { level: 1, name: "Check your email" })).toBeVisible();
}

test.describe("host signup", () => {
  test("the home page leads to signup", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("link", { name: "Sign up as a host" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Sign up" })).toBeVisible();
  });

  test("shows the form, with the password rule and the way to log in instead", async ({ page }) => {
    await openSignup(page);

    await expect(emailBox(page)).toBeVisible();
    await expect(passwordBox(page)).toHaveAccessibleDescription(/At least 8 characters/);
    await expect(page.getByRole("link", { name: "Already a host? Log in" })).toHaveAttribute("href", "/login");
    await expect(page.getByRole("link", { name: "What we store" })).toHaveAttribute("href", "/privacy");
    await expectPhoneFriendly(page);
  });

  test("asks for both boxes when one is empty", async ({ page }) => {
    await openSignup(page);
    await emailBox(page).fill(newAddress());

    await createAccount(page).click();

    await expect(alert(page)).toContainText("Enter your email and a password");
    await expect(passwordBox(page)).toHaveAttribute("aria-invalid", "true");
    await expect(emailBox(page)).not.toHaveAttribute("aria-invalid", "true");
    await expectPhoneFriendly(page);
  });

  test("explains an email address that does not look right", async ({ page }) => {
    await openSignup(page);
    await emailBox(page).fill("bob@");
    await passwordBox(page).fill("a long enough password");

    await createAccount(page).click();

    await expect(alert(page)).toContainText("Check your email address");
    await expect(alert(page)).toContainText("name@example.com");
    await expect(emailBox(page)).toHaveAttribute("aria-invalid", "true");
    await expect(emailBox(page)).toHaveAccessibleDescription(/Check your email address/);
    await expectPhoneFriendly(page);
  });

  test("explains a password that is too short", async ({ page }) => {
    await openSignup(page);
    await emailBox(page).fill(newAddress());
    await passwordBox(page).fill("short");

    await createAccount(page).click();

    await expect(alert(page)).toContainText("Choose a longer password");
    await expect(alert(page)).toContainText("at least 8 characters");
    await expect(passwordBox(page)).toHaveAttribute("aria-invalid", "true");
    await expectPhoneFriendly(page);
  });

  test("explains a password that is too long", async ({ page }) => {
    await openSignup(page);
    await emailBox(page).fill(newAddress());
    await passwordBox(page).fill("x".repeat(129));

    await createAccount(page).click();

    await expect(alert(page)).toContainText("Choose a shorter password");
    await expect(alert(page)).toContainText("at most 128 characters");
    await expect(passwordBox(page)).toHaveAttribute("aria-invalid", "true");
  });

  test("says when the server could not be reached, and nothing was saved", async ({ page }) => {
    await page.route("**/api/auth/signup", (route) => route.abort("internetdisconnected"));
    await openSignup(page);
    await emailBox(page).fill(newAddress());
    await passwordBox(page).fill("a long enough password");

    await createAccount(page).click();

    await expect(alert(page)).toContainText("We couldn't reach the server");
    await expect(alert(page)).toContainText("Nothing was saved");
    await expectPhoneFriendly(page);
  });

  test("says when the server had a problem", async ({ page }) => {
    await page.route("**/api/auth/signup", (route) => route.fulfill({ status: 500, json: { error: "internal" } }));
    await openSignup(page);
    await emailBox(page).fill(newAddress());
    await passwordBox(page).fill("a long enough password");

    await createAccount(page).click();

    await expect(alert(page)).toContainText("Your account was not created");
  });

  test("says to check your email, and can start again with a different address", async ({ page }) => {
    const email = newAddress();
    await signUp(page, email);

    await expect(page.getByRole("status")).toHaveText(
      `We sent a link to ${email}. Open it on any device within 24 hours to finish signing up.`,
    );
    await expect(page.getByRole("heading", { level: 1, name: "Check your email" })).toBeFocused();
    await expectPhoneFriendly(page);

    await page.getByRole("button", { name: "Use a different email" }).click();

    await expect(page.getByRole("heading", { level: 1, name: "Sign up" })).toBeVisible();
    await expect(emailBox(page)).toHaveValue(email);
    await expect(passwordBox(page)).toHaveValue("");
  });
});

test.describe("verifying the host's email", () => {
  test("signs up and verifies from the emailed link, then offers log in", async ({ page }) => {
    const email = newAddress();
    await signUp(page, email);

    await page.goto(linkIn(await lastEmailTo(email), "/verify-email"));

    await expect(page.getByRole("heading", { level: 1, name: "You're verified" })).toBeVisible();
    await expect(page.getByRole("status")).toHaveText("Your email is verified. Your host account is ready.");
    await expect(page.getByRole("link", { name: "Log in" })).toHaveAttribute("href", "/login");
    await expectPhoneFriendly(page);

    // The account really is verified: the host can now log in with it.
    const login = await page.request.post("/api/auth/login", { data: { email, password: "a long enough password" } });
    expect(login.ok()).toBe(true);
  });

  test("a link that was already used says so, and offers log in or signing up again", async ({ page }) => {
    const email = newAddress();
    await signUp(page, email);
    const link = linkIn(await lastEmailTo(email), "/verify-email");
    await page.goto(link);
    await expect(page.getByRole("heading", { level: 1, name: "You're verified" })).toBeVisible();

    await page.goto(link);

    await expect(page.getByRole("heading", { level: 1, name: "Link not valid" })).toBeVisible();
    await expect(alert(page)).toContainText("This link doesn't work");
    await expect(alert(page)).toContainText("used already");
    await expect(page.getByRole("link", { name: "Log in" })).toHaveAttribute("href", "/login");
    await expect(page.getByRole("link", { name: "Sign up again" })).toHaveAttribute("href", "/signup");
    await expectPhoneFriendly(page);
  });

  test("a made-up or missing link is not valid", async ({ page }) => {
    await page.goto("/verify-email?token=not-a-real-token");
    await expect(page.getByRole("heading", { level: 1, name: "Link not valid" })).toBeVisible();
    await expect(alert(page)).toContainText("This link doesn't work");

    await page.goto("/verify-email");
    await expect(page.getByRole("heading", { level: 1, name: "Link not valid" })).toBeVisible();
    await expect(alert(page)).toContainText("This link doesn't work");
  });

  test("says it is checking the link while it waits for the server", async ({ page }) => {
    let answer: () => void = () => {};
    await page.route("**/api/auth/verify-email", (route) => {
      answer = () => void route.fulfill({ status: 400, json: { error: "invalid-token" } });
    });

    await page.goto("/verify-email?token=some-token");

    await expect(page.getByRole("heading", { level: 1, name: "Verifying your email" })).toBeVisible();
    await expect(page.getByRole("status")).toHaveText("Checking your link…");
    await expectPhoneFriendly(page);
    answer();
    await expect(page.getByRole("heading", { level: 1, name: "Link not valid" })).toBeVisible();
  });

  test("says when the server could not be reached", async ({ page }) => {
    await page.route("**/api/auth/verify-email", (route) => route.abort("internetdisconnected"));

    await page.goto("/verify-email?token=some-token");

    await expect(alert(page)).toContainText("We couldn't reach the server");
    await expect(alert(page)).toContainText("Check your connection");
    await expectPhoneFriendly(page);
  });

  test("says when the server had a problem checking the link", async ({ page }) => {
    await page.route("**/api/auth/verify-email", (route) => route.fulfill({ status: 500, json: { error: "internal" } }));

    await page.goto("/verify-email?token=some-token");

    await expect(alert(page)).toContainText("We couldn't check your link");
    await expect(alert(page)).toContainText("Something went wrong on our side");
  });
});
