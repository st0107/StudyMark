import { expect, test } from "@playwright/test";

test("an unsaved note survives sidebar filters, route changes, and a dismissed reload", async ({ page }) => {
  await page.goto("/login");
  await page.getByRole("button", { name: "Alex · Student" }).click();
  const book = page.getByRole("link", { name: "Java Collections", exact: true });
  await book.click();
  const noteCard = page.locator(".annotation-card").filter({ hasText: "Review the differences" });
  await noteCard.getByRole("button", { name: "Edit annotation" }).click();
  const editor = page.getByRole("textbox", { name: "Your note" });
  await expect(editor).toBeFocused();
  const text = "Compare iteration order before the exam.";
  await editor.fill(text);
  await page.getByRole("group", { name: "Filter annotations" })
    .getByRole("button", { name: "Highlights", exact: true }).click();
  await expect(editor).toHaveValue(text);
  await page.getByRole("link", { name: "Back to library" }).click();
  await expect(book).toBeVisible();

  const prompt = page.waitForEvent("dialog");
  await page.evaluate(() => { window.setTimeout(() => window.location.reload(), 0); });
  const dialog = await prompt;
  expect(dialog.type()).toBe("beforeunload");
  await dialog.dismiss();

  await book.click();
  await expect(editor).toHaveValue(text);
  await expect(page.getByRole("heading", { name: "Java Collections", exact: true })).toBeFocused();
  await page.getByRole("button", { name: "Save note", exact: true }).click();
  await expect(page.getByText(text, { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText(text, { exact: true })).toBeVisible();
});
