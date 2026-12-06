import { expect, test, type Page } from "@playwright/test";

async function openReader(page: Page, account: "Sam" | "Alex", pageNumber: number) {
  await page.goto("/login");
  await page.getByRole("button", { name: new RegExp(`^${account} · Student$`) }).click();
  await expect(page.getByRole("heading", { name: "Shared library", exact: true })).toBeVisible();
  await page.goto(`/reader/java-collections?page=${pageNumber}`);
  const sheet = page.locator(`.pdf-page[data-page-number="${pageNumber}"]`);
  await expect(sheet).toHaveAttribute("data-rendered", "true");
  return sheet;
}

test("a saved passage note shows a margin clip with a hover and keyboard preview", async ({ page }) => {
  const sheet = await openReader(page, "Sam", 1);
  const text = sheet.locator(".textLayer span").filter({ hasText: "A collection groups" });
  await text.scrollIntoViewIfNeeded();
  const bounds = (await text.boundingBox())!;
  const y = bounds.y + bounds.height / 2;
  await page.mouse.move(bounds.x + 1, y);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width - 2, y, { steps: 12 });
  await page.mouse.up();
  await page.getByRole("button", { name: "Highlight green", exact: true }).click();

  const clip = sheet.getByRole("button", { name: "Open note on page 1", exact: true });
  const sidebar = page.getByRole("complementary", { name: "My highlights and notes" });
  const card = sidebar.getByRole("article");
  const note = "Check which collections preserve insertion order.";
  await card.getByRole("button", { name: "Edit annotation" }).click();
  await card.getByRole("textbox", { name: "Your note" }).fill(note);
  await expect(clip).toHaveCount(0);
  await card.getByRole("button", { name: "Save note" }).click();
  await expect(clip).toBeVisible();
  await sidebar.getByRole("button", { name: "Close notes sidebar" }).click();

  await clip.hover();
  const preview = page.getByRole("tooltip");
  await expect(preview).toBeVisible();
  await expect(preview).toContainText(note);
  await expect(preview).toBeInViewport({ ratio: 1 });
  await preview.hover();
  await expect(preview).toBeVisible();
  const marker = (await clip.boundingBox())!;
  const highlight = (await sheet.locator(".pdf-highlight").first().boundingBox())!;
  expect(Math.abs(marker.y + marker.height / 2 - highlight.y)).toBeLessThan(44);
  await page.keyboard.press("Escape");
  await expect(preview).toBeHidden();

  await page.reload();
  await expect(clip).toBeVisible();
  await page.mouse.move(0, 0);
  await sheet.focus();
  await page.keyboard.press("Tab");
  await expect(clip).toBeFocused();
  await expect(preview).toContainText(note);
  await page.keyboard.press("Enter");
  await expect(card).toBeFocused();
  await expect(card.getByText(note, { exact: true })).toBeVisible();
  await sidebar.getByRole("button", { name: "Close notes sidebar" }).click();
  await expect(clip).toBeFocused();
  await clip.press("Enter");
  await expect(card).toBeFocused();

  await card.getByRole("button", { name: "Edit annotation" }).click();
  await card.getByRole("textbox", { name: "Your note" }).clear();
  await card.getByRole("button", { name: "Save note" }).click();
  await expect(clip).toHaveCount(0);
  await expect(sheet.locator(".pdf-highlight").first()).toBeVisible();
});

test.describe("touch reader", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("a counted page clip opens the saved notes despite an active sidebar filter", async ({ page }) => {
    const sheet = await openReader(page, "Alex", 2);
    const sidebar = page.getByRole("complementary", { name: "My highlights and notes" });
    const notes = ["Compare iteration order.", "Review collection interfaces."];
    await page.getByRole("button", { name: "Add note", exact: true }).tap();
    for (const [index, note] of notes.entries()) {
      if (index) await sidebar.getByRole("button", { name: "Add page note" }).tap();
      await sidebar.getByRole("textbox", { name: "Your note" }).fill(note);
      await sidebar.getByRole("button", { name: "Save note" }).tap();
      await expect(sidebar.getByText(note, { exact: true })).toBeVisible();
    }

    const filters = sidebar.getByRole("group", { name: "Filter annotations" });
    await filters.getByRole("button", { name: "Highlights", exact: true }).tap();
    await expect(sidebar.getByRole("article")).toHaveCount(0);
    await sidebar.getByRole("button", { name: "Close notes sidebar" }).tap();

    const group = sheet.getByRole("button", { name: "Open 2 notes on page 2", exact: true });
    await expect(group).toContainText("2");
    await group.tap();
    await expect(sidebar.getByRole("article")).toHaveCount(2);
    for (const note of notes) {
      await expect(sidebar.getByText(note, { exact: true })).toBeVisible();
    }
    await filters.getByRole("button", { name: "All", exact: true }).tap();
    await expect(sidebar.getByRole("article")).toHaveCount(3);

    const card = sidebar.getByRole("article").filter({ hasText: notes[0] });
    await card.getByRole("button", { name: "Delete annotation" }).tap();
    await card.getByRole("button", { name: "Delete", exact: true }).tap();
    await expect(group).toHaveCount(0);
    await sidebar.getByRole("button", { name: "Close notes sidebar" }).tap();
    await expect(sheet.getByRole("button", { name: "Open note on page 2", exact: true })).toBeVisible();
  });
});
