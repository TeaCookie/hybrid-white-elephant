import { expect, test, type Page } from "@playwright/test";
import { expectNoSidewaysScroll, expectTapTargetsBigEnough, expectVisibleKeyboardFocus } from "./checks";

// The ground colour of each theme, as the browser reports it. The theme is what a person sees, so the tests look at colour.
const GROUND = {
  cranberry: "rgb(251, 243, 243)",
  frost: "rgb(243, 247, 251)",
  gingerbread: "rgb(250, 244, 235)",
} as const;

function groundColour(page: Page) {
  return page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor);
}

/**
 * Collects anything the browser logs as an error, such as a server/browser mismatch while the page loads.
 * Failed downloads are left out: they say a file is missing (the favicon, pages not built yet), not that the page is wrong.
 */
function collectBrowserErrors(page: Page) {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error" && !message.text().startsWith("Failed to load resource")) errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
}

/** Makes "Surprise me" roll a known theme: the roll picks index floor(random * 3). */
async function rollsTheme(page: Page, random: number) {
  await page.addInitScript((value) => {
    Math.random = () => value;
  }, random);
}

const themePicker = (page: Page) => page.getByRole("radiogroup", { name: "Colour theme" });

test.describe("the home page", () => {
  test("explains the app and offers host signup and login", async ({ page }) => {
    await page.goto("/");

    await expect(page.getByRole("heading", { level: 1, name: "Hybrid White Elephant" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: "How it works" })).toBeVisible();
    await expect(page.getByText("never all in the office on the same day").first()).toBeVisible();

    await expect(page.getByRole("link", { name: "Sign up as a host" })).toHaveAttribute("href", "/signup");
    await expect(page.getByRole("link", { name: "Log in" })).toHaveAttribute("href", "/login");
  });

  test("fits the phone, is easy to tap and shows keyboard focus", async ({ page }) => {
    await page.goto("/");

    await expectNoSidewaysScroll(page);
    await expectTapTargetsBigEnough(page);
    await expectVisibleKeyboardFocus(page);
  });

  test("shows the theme picker at the foot, after everything else", async ({ page }) => {
    await page.goto("/");

    const signUp = await page.getByRole("link", { name: "Sign up as a host" }).boundingBox();
    const picker = await themePicker(page).boundingBox();
    expect(picker!.y).toBeGreaterThan(signUp!.y);
  });
});

test.describe("the theme picker", () => {
  test("is a labelled radio group with four choices, and Surprise me is selected until a choice is made", async ({ page }) => {
    await page.goto("/");

    const picker = themePicker(page);
    await expect(picker.getByRole("radio")).toHaveCount(4);
    for (const name of ["Surprise me", "Cranberry", "Frost", "Gingerbread"]) {
      await expect(picker.getByRole("radio", { name })).toBeVisible();
    }
    await expect(picker.getByRole("radio", { name: "Surprise me" })).toBeChecked();
    for (const name of ["Cranberry", "Frost", "Gingerbread"]) {
      await expect(picker.getByRole("radio", { name })).not.toBeChecked();
    }
  });

  for (const [random, theme] of [
    [0, "cranberry"],
    [0.5, "frost"],
    [0.99, "gingerbread"],
  ] as const) {
    test(`Surprise me rolls a theme when the app opens (${theme})`, async ({ page }) => {
      await rollsTheme(page, random);
      await page.goto("/");

      expect(await groundColour(page)).toBe(GROUND[theme]);
      await expect(themePicker(page).getByRole("radio", { name: "Surprise me" })).toBeChecked();
    });
  }

  test("choosing a theme applies it straight away", async ({ page }) => {
    await page.goto("/");

    await themePicker(page).getByRole("radio", { name: "Frost" }).check();
    await expect(themePicker(page).getByRole("radio", { name: "Frost" })).toBeChecked();
    await expect.poll(() => groundColour(page)).toBe(GROUND.frost);

    await themePicker(page).getByRole("radio", { name: "Gingerbread" }).check();
    await expect.poll(() => groundColour(page)).toBe(GROUND.gingerbread);
  });

  test("a chosen theme is remembered on the device and shown on every page", async ({ page }) => {
    await page.goto("/");
    await themePicker(page).getByRole("radio", { name: "Frost" }).check();

    await page.reload();
    expect(await groundColour(page)).toBe(GROUND.frost);
    await expect(themePicker(page).getByRole("radio", { name: "Frost" })).toBeChecked();
    await expect(themePicker(page).getByRole("radio", { name: "Surprise me" })).not.toBeChecked();

    await page.goto("/design");
    expect(await groundColour(page)).toBe(GROUND.frost);
    await expect(themePicker(page).getByRole("radio", { name: "Frost" })).toBeChecked();
  });

  test("a remembered theme beats the roll", async ({ page }) => {
    await page.goto("/");
    await themePicker(page).getByRole("radio", { name: "Gingerbread" }).check();

    await rollsTheme(page, 0);
    await page.reload();

    expect(await groundColour(page)).toBe(GROUND.gingerbread);
  });

  test("applies a remembered theme before the first paint and without a server/browser mismatch", async ({ page }) => {
    await page.goto("/");
    await themePicker(page).getByRole("radio", { name: "Frost" }).check();

    const errors = collectBrowserErrors(page);
    await page.addInitScript(() => {
      requestAnimationFrame(() => {
        (window as unknown as { firstFrameGround: string }).firstFrameGround = getComputedStyle(document.documentElement).backgroundColor;
      });
    });
    await page.reload();
    await expect(themePicker(page).getByRole("radio", { name: "Frost" })).toBeChecked();

    const firstFrame = await page.evaluate(() => (window as unknown as { firstFrameGround: string }).firstFrameGround);
    expect(firstFrame, "the first frame was drawn in another theme").toBe(GROUND.frost);
    expect(errors).toEqual([]);
  });

  test("a rolled theme loads without a server/browser mismatch", async ({ page }) => {
    const errors = collectBrowserErrors(page);
    await rollsTheme(page, 0.99);
    await page.goto("/");
    await expect(themePicker(page).getByRole("radio", { name: "Surprise me" })).toBeChecked();

    expect(await groundColour(page)).toBe(GROUND.gingerbread);
    expect(errors).toEqual([]);
  });

  test("a rolled theme stays the same while the visit goes on", async ({ page }) => {
    await page.goto("/");
    const rolled = await groundColour(page);

    await page.goto("/design");
    expect(await groundColour(page)).toBe(rolled);
    await page.reload();
    expect(await groundColour(page)).toBe(rolled);
  });

  test("choosing Surprise me again is remembered as Surprise me", async ({ page }) => {
    await page.goto("/");
    await themePicker(page).getByRole("radio", { name: "Frost" }).check();
    await themePicker(page).getByRole("radio", { name: "Surprise me" }).check();

    await page.reload();
    await expect(themePicker(page).getByRole("radio", { name: "Surprise me" })).toBeChecked();
  });

  test("can be used from the keyboard", async ({ page }) => {
    await page.goto("/");

    await themePicker(page).getByRole("radio", { name: "Surprise me" }).focus();
    await page.keyboard.press("ArrowDown");

    await expect(themePicker(page).getByRole("radio", { name: "Cranberry" })).toBeChecked();
    await expect.poll(() => groundColour(page)).toBe(GROUND.cranberry);
  });
});

test.describe("the shared building blocks", () => {
  test("show the role chip, the card and both button styles", async ({ page }) => {
    await page.goto("/design");

    await expect(page.getByRole("banner").getByText("Host", { exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: "Role chips" })).toBeVisible();
    for (const name of ["Helper", "Player", "View only"]) {
      await expect(page.getByText(name, { exact: true })).toBeVisible();
    }
    await expect(page.getByRole("button", { name: "Pick a new seed" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Run the draw", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Back to the home page" })).toHaveAttribute("href", "/");
  });

  test("shows the turn order as a scrolling list of number, name and status, then every gift with its holder", async ({ page }) => {
    await page.goto("/design");

    await expect(page.getByRole("heading", { level: 2, name: "Turn list" })).toBeVisible();
    // The turn list is only position, name and status, in a box of constant height that scrolls within itself:
    // eight turns are listed, five fit, the rest are there to scroll to below the fold.
    const turnList = page.getByRole("region", { name: "Turn order" });
    await expect(turnList).toBeVisible();
    expect(await turnList.evaluate((el) => getComputedStyle(el).overflowY)).toBe("auto");
    expect((await turnList.boundingBox())?.height).toBe(348);
    await expect(page.getByText("Jonas Park (You)")).toBeVisible();
    await expect(page.getByText("Up now")).toBeVisible();
    await expect(page.getByText("Waiting").first()).toBeVisible();
    await expect(page.getByText("Alex Rivera", { exact: true })).toHaveCount(1);
    await expect(page.getByText("Taylor Brooks", { exact: true })).toHaveCount(1);
    await expect(page.getByText("Jordan Lee", { exact: true })).toHaveCount(1);
    // Every gift is its own card below the list, naming who holds it — never who brought it.
    await expect(page.getByRole("heading", { level: 2, name: "Gifts" })).toBeVisible();
    const carousel = page.getByRole("region", { name: "Gifts" });
    expect(await carousel.evaluate((el) => getComputedStyle(el).overflowX)).toBe("auto");
    // The bar under the track is only as long as the app's column, not the full-bleed track.
    const barWidth = await page.locator(".we-gift-scrollbar").evaluate((el) => el.getBoundingClientRect().width);
    expect(barWidth).toBe(Math.min(560, page.viewportSize()?.width ?? 0));
    await expect(page.getByText("Maya Chen", { exact: true })).toBeVisible();
    await expect(page.getByText("Held by Maya Chen").first()).toBeVisible();
    await expect(page.getByText("Gift 3")).toBeVisible();
    await expect(page.getByText("Opened and locked").first()).toBeVisible();
    await expect(page.getByRole("img", { name: /mustard-yellow scarf/ })).toBeVisible();
    await expect(page.getByText("Held by Priya Nair").first()).toBeVisible();
    await expect(page.getByText("Photo to follow").first()).toBeVisible();
    await expect(page.getByText("Gift 20")).toHaveCount(1);
    // One wrapped gift is waiting to be opened; the rest of the pool is just wrapped.
    await expect(page.getByText("Waiting to be opened")).toBeVisible();
    await expect(page.getByText(/brought by/i)).toHaveCount(0);
  });

  test("a disabled button stays focusable from the keyboard and points at the text that says why", async ({ page }) => {
    await page.goto("/design");

    const blocked = page.getByRole("button", { name: "Run the draw anyway" });
    await expect(blocked).toHaveAttribute("aria-disabled", "true");
    await expect(blocked).toHaveAccessibleDescription("There are 2 fewer gifts than players.");
    await expect(page.getByText("There are 2 fewer gifts than players.")).toBeVisible();

    await blocked.focus();
    await expect(blocked).toBeFocused();
    // Tabbing reaches it from the control before it, and moves on from it.
    await page.getByRole("link", { name: "Back to the home page" }).focus();
    await page.keyboard.press("Tab");
    await expect(blocked).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(blocked).not.toBeFocused();
  });

  test("a disabled button does nothing when pressed", async ({ page }) => {
    await page.goto("/design");
    const url = page.url();

    const blocked = page.getByRole("button", { name: "Run the draw anyway" });
    await blocked.click({ force: true }); // force: Playwright otherwise waits for an aria-disabled button to become enabled
    await blocked.focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Space");

    expect(page.url()).toBe(url);
    await expect(blocked).toBeVisible();
  });

  test("fit the phone, are easy to tap and show keyboard focus", async ({ page }) => {
    await page.goto("/design");

    await expectNoSidewaysScroll(page);
    await expectTapTargetsBigEnough(page);
    await expectVisibleKeyboardFocus(page);
  });
});
