import { expect, type Locator, type Page } from "@playwright/test";

/** The page must fit the phone's width: no sideways scrolling. */
export async function expectNoSidewaysScroll(page: Page) {
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(scrollWidth, "page is wider than the viewport").toBeLessThanOrEqual(clientWidth);
}

/**
 * Every visible control (buttons, links, form fields) is at least 44 x 44 CSS px, so it is easy to tap.
 * A radio button or checkbox inside a label is tapped through its label, so the label's size is what counts.
 */
export async function expectTapTargetsBigEnough(page: Page, minimum = 44) {
  const controls = page.locator("a[href], button, input:not([type=hidden]), select, textarea, [role=button], [role=link]");
  for (const control of await controls.all()) {
    if (!(await control.isVisible())) continue;
    if (await isNextDevOverlay(control)) continue;
    const box = await tapArea(control);
    const name = await describe(control);
    expect(box?.width ?? 0, `${name} is too narrow to tap`).toBeGreaterThanOrEqual(minimum);
    expect(box?.height ?? 0, `${name} is too short to tap`).toBeGreaterThanOrEqual(minimum);
  }
}

/** Tabbing through the page, every control that takes focus shows a visible focus indicator (outline or ring). */
export async function expectVisibleKeyboardFocus(page: Page) {
  const count = await page.locator("a[href], button, input:not([type=hidden]), select, textarea, [tabindex]").count();
  for (let i = 0; i < count; i++) {
    await page.keyboard.press("Tab");
    const focused = await page.evaluate(() => {
      const element = document.activeElement;
      if (!element || element === document.body) return null;
      const style = getComputedStyle(element);
      const outlined = style.outlineStyle !== "none" && parseFloat(style.outlineWidth) > 0;
      return { name: `<${element.tagName.toLowerCase()}> "${(element.textContent ?? "").trim().slice(0, 40)}"`, visible: outlined || style.boxShadow !== "none" };
    });
    if (focused) expect(focused.visible, `${focused.name} has no visible keyboard focus`).toBe(true);
  }
}

async function tapArea(control: Locator) {
  const label = control.locator("xpath=ancestor::label[1]");
  const isChoice = await control.evaluate((element) => element instanceof HTMLInputElement && (element.type === "radio" || element.type === "checkbox"));
  return isChoice && (await label.count()) > 0 ? label.boundingBox() : control.boundingBox();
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

/** The three phone checks every screen state gets: no sideways scroll, big enough tap targets, visible keyboard focus. */
export async function expectPhoneFriendly(page: Page) {
  await expectNoSidewaysScroll(page);
  await expectTapTargetsBigEnough(page);
  await expectVisibleKeyboardFocus(page);
}
