import { expect, test, type Page } from "@playwright/test";
import { expectPhoneFriendly } from "./checks";
import { seedGame, seedHost } from "./seed";

const PASSWORD = "a long enough password";

const emailBox = (page: Page) => page.getByRole("textbox", { name: "Email" });
// A password input has no textbox role, so it is found by its label instead.
const passwordBox = (page: Page) => page.getByLabel("Password", { exact: true });
const logInButton = (page: Page) => page.getByRole("button", { name: "Log in", exact: true });
const logOutButton = (page: Page) => page.getByRole("button", { name: "Log out" });
// Inside the page's main content: Next.js adds its own (empty) alert for announcing page changes.
const alert = (page: Page) => page.getByRole("main").getByRole("alert");

async function openLogin(page: Page) {
  await page.goto("/login");
  await expect(page.getByRole("heading", { level: 1, name: "Log in" })).toBeVisible();
}

async function logIn(page: Page, email: string, password = PASSWORD) {
  await openLogin(page);
  await emailBox(page).fill(email);
  await passwordBox(page).fill(password);
  await logInButton(page).click();
}

async function expectOnGames(page: Page, email: string) {
  await expect(page).toHaveURL(/\/games$/);
  await expect(page.getByRole("heading", { level: 1, name: "Your games" })).toBeVisible();
  await expect(page.getByText(`Logged in as ${email}`)).toBeVisible();
}

/** Five wrong passwords in a row, straight to the API: the next attempt is refused until the lock ends. */
async function lockOut(page: Page, email: string) {
  for (let i = 0; i < 5; i++) {
    const response = await page.request.post("/api/auth/login", { data: { email, password: "not the password" } });
    expect(response.status()).toBe(401);
  }
}

test.describe("host log in", () => {
  test("the home page leads to log in", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("link", { name: "Log in" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Log in" })).toBeVisible();
  });

  test("shows the form, with the ways to reset a password or sign up instead", async ({ page }) => {
    await openLogin(page);

    await expect(emailBox(page)).toBeVisible();
    await expect(passwordBox(page)).toBeVisible();
    await expect(page.getByText("Players don't log in. They use their invite link.")).toBeVisible();
    await expect(page.getByRole("link", { name: "Forgot your password?" })).toHaveAttribute("href", "/forgot-password");
    await expect(page.getByRole("link", { name: "New host? Create an account" })).toHaveAttribute("href", "/signup");
    await expect(page.getByRole("link", { name: "What we store" })).toHaveAttribute("href", "/privacy");
    await expectPhoneFriendly(page);
  });

  test("logs in and lands on the host's games", async ({ page }) => {
    const email = await seedHost({ password: PASSWORD });

    await logIn(page, email);

    await expectOnGames(page, email);
    await expectPhoneFriendly(page);
  });

  test("asks for both boxes when one is empty", async ({ page }) => {
    await openLogin(page);
    await emailBox(page).fill("someone@example.com");

    await logInButton(page).click();

    await expect(alert(page)).toContainText("Enter your email and password");
    await expect(passwordBox(page)).toHaveAttribute("aria-invalid", "true");
    await expect(emailBox(page)).not.toHaveAttribute("aria-invalid", "true");
    await expect(passwordBox(page)).toBeFocused();
    await expectPhoneFriendly(page);
  });

  test("a wrong password and an unknown email get the same message", async ({ page }) => {
    const email = await seedHost({ password: PASSWORD });

    await logIn(page, email, "not the password");
    await expect(alert(page)).toContainText("We couldn't log you in");
    const wrongPassword = await alert(page).textContent();
    await expect(emailBox(page)).toHaveAttribute("aria-invalid", "true");
    await expect(passwordBox(page)).toHaveAttribute("aria-invalid", "true");
    await expect(passwordBox(page)).toHaveAccessibleDescription(/We couldn't log you in/);
    await expectPhoneFriendly(page);

    await logIn(page, "nobody-has-this@example.com", "not the password");
    await expect(alert(page)).toContainText("We couldn't log you in");
    expect(await alert(page).textContent()).toBe(wrongPassword);
  });

  test("tells a host whose email is not verified yet what to do", async ({ page }) => {
    const email = await seedHost({ password: PASSWORD, verified: false });

    await logIn(page, email);

    await expect(alert(page)).toContainText("Verify your email first");
    await expect(alert(page)).toContainText("Open the link we emailed you when you signed up");
    await expect(page).toHaveURL(/\/login$/);
  });

  test("says when the server could not be reached", async ({ page }) => {
    await page.route("**/api/auth/login", (route) => route.abort("internetdisconnected"));

    await logIn(page, "someone@example.com");

    await expect(alert(page)).toContainText("We couldn't reach the server");
    await expect(alert(page)).toContainText("Check your connection");
  });

  test("says when the server had a problem", async ({ page }) => {
    await page.route("**/api/auth/login", (route) => route.fulfill({ status: 500, json: { error: "server-error" } }));

    await logIn(page, "someone@example.com");

    await expect(alert(page)).toContainText("Something went wrong");
    await expect(alert(page)).toContainText("Try again in a moment");
  });
});

test.describe("locked out after too many attempts", () => {
  test("says log in is paused, when to try again, and offers a password reset", async ({ page }) => {
    const email = await seedHost({ password: PASSWORD });
    await lockOut(page, email);

    await logIn(page, email, "not the password");

    await expect(alert(page)).toContainText("Too many attempts");
    await expect(alert(page)).toContainText("Logging in is paused for 15 minutes");
    await expect(alert(page)).toContainText(/Try again at \d{1,2}:\d{2}/);
    await expect(logInButton(page)).toHaveAttribute("aria-disabled", "true");
    await expect(logInButton(page)).toHaveAccessibleDescription("Logging in is paused. The reason is in the message above.");
    await expect(page.getByRole("link", { name: "Reset your password" })).toHaveAttribute("href", "/forgot-password");
    await expectPhoneFriendly(page);
  });

  test("the try-again time is when the lock ends", async ({ page }) => {
    await page.route("**/api/auth/login", (route) =>
      route.fulfill({ status: 429, headers: { "retry-after": "120" }, json: { error: "too-many-attempts" } }),
    );
    // The browser's clock stands still, so the expected time cannot slip past a minute boundary mid-test.
    const now = new Date("2026-12-10T18:40:30");
    await page.clock.setFixedTime(now);

    await logIn(page, "someone@example.com");

    await expect(alert(page)).toContainText("Logging in is paused for 2 minutes");
    const shown = new Date(now.getTime() + 120_000).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
    await expect(alert(page)).toContainText(`Try again at ${shown},`);
  });

  test("the right password does not get in while locked", async ({ page }) => {
    const email = await seedHost({ password: PASSWORD });
    await lockOut(page, email);
    await logIn(page, email, "not the password");
    await expect(alert(page)).toContainText("Too many attempts");

    // The paused button stays reachable by keyboard; pressing it, or Enter in a box, does nothing.
    await passwordBox(page).fill(PASSWORD);
    await passwordBox(page).press("Enter");
    await logInButton(page).focus();
    await page.keyboard.press("Enter");

    await expect(alert(page)).toContainText("Too many attempts");
    await expect(page).toHaveURL(/\/login$/);
  });
});

test.describe("locked out, other cases", () => {
  test("the pause is for that account only: another email can still log in", async ({ page }) => {
    const locked = await seedHost({ password: PASSWORD });
    const other = await seedHost({ password: PASSWORD });
    await lockOut(page, locked);
    await logIn(page, locked, "not the password");
    await expect(alert(page)).toContainText("Too many attempts");

    await emailBox(page).fill(other);
    await passwordBox(page).fill(PASSWORD);
    await logInButton(page).click();

    await expectOnGames(page, other);
  });

  test("without a time from the server, says to try again later", async ({ page }) => {
    await page.route("**/api/auth/login", (route) => route.fulfill({ status: 429, json: { error: "too-many-attempts" } }));

    await logIn(page, "someone@example.com");

    await expect(alert(page)).toContainText("Logging in is paused for a while. Try again later");
  });
});

test.describe("host log out", () => {
  test("logs out from the games screen and says so", async ({ page }) => {
    const email = await seedHost({ password: PASSWORD });
    await logIn(page, email);
    await expectOnGames(page, email);

    await logOutButton(page).click();

    await expect(page).toHaveURL(/\/login\?logged-out$/);
    await expect(page.getByRole("main").getByRole("status")).toHaveText(
      "You're logged out. Your games are safe and waiting for you.",
    );
    await expectPhoneFriendly(page);

    // The session really has ended.
    await page.goto("/games");
    await expect(page).toHaveURL(/\/login$/);
    expect((await page.request.get("/api/account")).status()).toBe(401);
  });

  test("logs out from another host screen", async ({ page }) => {
    const { gameId } = await seedGame(page.context(), { players: ["Maya"], gifts: 1 });
    await page.goto(`/games/${gameId}/draw`);
    await expect(page.getByRole("heading", { level: 1, name: "Run the draw" })).toBeVisible();
    await expect(page.getByText(/^Logged in as host-.+@example\.com$/)).toBeVisible();

    await logOutButton(page).click();

    await expect(page).toHaveURL(/\/login\?logged-out$/);
    expect((await page.request.get("/api/account")).status()).toBe(401);
  });
});

test.describe("landing on the home page", () => {
  test("a signed-in host lands on their games", async ({ page }) => {
    const email = await seedHost({ password: PASSWORD });
    await logIn(page, email);
    await expectOnGames(page, email);

    await page.goto("/");

    await expectOnGames(page, email);
  });

  test("a signed-out visitor sees the home page", async ({ page }) => {
    await page.goto("/");

    await expect(page.getByRole("heading", { level: 1, name: "Hybrid White Elephant" })).toBeVisible();
  });

  test("the games screen sends a signed-out visitor to log in", async ({ page }) => {
    await page.goto("/games");

    await expect(page).toHaveURL(/\/login$/);
  });
});
