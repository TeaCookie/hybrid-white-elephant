import { expect, type Locator, type Page } from "@playwright/test";

/** The page must fit the phone's width: no sideways scrolling. */
export async function expectNoSidewaysScroll(page: Page) {
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(scrollWidth, "page is wider than the viewport").toBeLessThanOrEqual(clientWidth);
}

/** Every visible control (buttons, links, form fields) is at least 44 x 44 CSS px, so it is easy to tap. */
export async function expectTapTargetsBigEnough(page: Page, minimum = 44) {
  const controls = page.locator("a[href], button, input:not([type=hidden]), select, textarea, [role=button], [role=link]");
  for (const control of await controls.all()) {
    if (!(await control.isVisible())) continue;
    if (await isNextDevOverlay(control)) continue;
    const box = await control.boundingBox();
    const name = await describe(control);
    expect(box?.width ?? 0, `${name} is too narrow to tap`).toBeGreaterThanOrEqual(minimum);
    expect(box?.height ?? 0, `${name} is too short to tap`).toBeGreaterThanOrEqual(minimum);
  }
}

async function describe(control: Locator) {
  return control.evaluate((element) => `<${element.tagName.toLowerCase()}> "${(element.textContent ?? "").trim().slice(0, 40)}"`);
}

/** Next's own dev-mode overlay (<nextjs-portal>) only exists under `next dev`; it is not part of the app. */
function isNextDevOverlay(control: Locator) {
  return control.evaluate((element) => {
    const root = element.getRootNode();
    const host = root instanceof ShadowRoot ? root.host : element;
    return host.tagName.toLowerCase() === "nextjs-portal" || element.closest("nextjs-portal") !== null;
  });
}
