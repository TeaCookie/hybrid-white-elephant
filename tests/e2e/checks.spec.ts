import { expect, test } from "@playwright/test";
import { expectNoSidewaysScroll, expectTapTargetsBigEnough, expectVisibleKeyboardFocus } from "./checks";

// The shared checks must fail when they should, or later screen tickets can't trust them.
test.describe("shared checks catch what they claim to", () => {
  test("a small button fails the tap-target check", async ({ page }) => {
    await page.setContent(`<button style="width:30px;height:30px">Go</button>`);
    await expect(expectTapTargetsBigEnough(page)).rejects.toThrow(/too narrow/);
  });

  test("a wide element fails the no-sideways-scroll check", async ({ page }) => {
    await page.setContent(`<div style="width:2000px">wide</div>`);
    await expect(expectNoSidewaysScroll(page)).rejects.toThrow();
  });

  test("a control with focus outline removed fails the keyboard-focus check", async ({ page }) => {
    await page.setContent(`<button style="outline:none;box-shadow:none;min-width:44px;min-height:44px">Go</button>`);
    await expect(expectVisibleKeyboardFocus(page)).rejects.toThrow(/no visible keyboard focus/);
  });

  test("a control with the default focus ring passes the keyboard-focus check", async ({ page }) => {
    await page.setContent(`<button style="min-width:44px;min-height:44px">Go</button>`);
    await expectVisibleKeyboardFocus(page);
  });
});
