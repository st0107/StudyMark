import { expect, test } from "@playwright/test";
import type { Locator } from "@playwright/test";

async function expectReadableText(text: Locator) {
  await expect(text).toBeVisible();
  const colors = await text.evaluate((element) => {
    let surface = element;
    while (
      surface.parentElement &&
      getComputedStyle(surface).backgroundColor === "rgba(0, 0, 0, 0)"
    ) {
      surface = surface.parentElement;
    }
    return [
      getComputedStyle(element).color,
      getComputedStyle(surface).backgroundColor,
    ];
  });
  const luminances = colors.map((rgb) => {
    const [red, green, blue] = rgb.match(/[\d.]+/g)!.map((channel) => {
      const sRGB = Number(channel) / 255;
      return sRGB <= 0.04045
        ? sRGB / 12.92
        : ((sRGB + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  });
  const ratio =
    (Math.max(...luminances) + 0.05) / (Math.min(...luminances) + 0.05);
  expect(
    ratio,
    `Text contrast for ${colors.join(" on ")}`,
  ).toBeGreaterThanOrEqual(4.5);
}

test.beforeEach(async ({ page }) => {
  await page.goto("/login");
  await page
    .getByRole("button", { name: "Alex · Student", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Shared library", exact: true }),
  ).toBeVisible();
});

test("navigation, document descriptions and saved notes have readable text contrast", async ({ page }) => {
  const highlights = page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("link", { name: "My highlights" });
  await expectReadableText(highlights);
  await expectReadableText(page.locator(".document-description").first());
  await expectReadableText(page.locator(".subject-label").first());
  await highlights.click();
  await expectReadableText(page.locator(".annotation-note").first());
});

test("Highlights search shows keyboard focus and the mobile Add note button opens the editor", async ({ page }) => {
  await page.getByRole("link", { name: "My highlights", exact: true }).click();
  const search = page.getByRole("textbox", { name: "Search highlights" });
  await search.focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Shift+Tab");
  await expect(search).toBeFocused();
  const searchField = page.locator(".highlights-search");
  await expect(searchField).toHaveCSS("outline-style", "solid");
  await expect(searchField).toHaveCSS("outline-width", "2px");

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/reader/java-collections");
  await page.getByRole("button", { name: "Add note", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Your note" })).toBeVisible();
  await page.getByRole("button", { name: "Close notes sidebar" }).click();
  await expect(page.getByRole("button", { name: "Toggle notes sidebar" })).toBeFocused();
});
