import { expect, test, type Page } from "@playwright/test";

async function openLibrary(page: Page) {
  await page.goto("/login");
  await page
    .getByRole("button", { name: "Sam · Student", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Shared library", exact: true }),
  ).toBeVisible();
}

test("a first offline click from the development library opens the reader and an offline reload restores a note", async ({
  page,
  context,
}) => {
  await openLibrary(page);
  await page.goto("/settings");
  await expect(
    page.getByText("Ready for offline use.", { exact: true }),
  ).toBeVisible();
  await page.goto("/library");
  await context.setOffline(true);
  await page
    .getByRole("link", { name: "Java Collections", exact: true })
    .click();
  const sheet = page.locator('.pdf-page[data-page-number="1"]');
  await expect(sheet).toHaveAttribute("data-rendered", "true");
  await page.getByRole("button", { name: "Add note", exact: true }).click();
  await page.getByLabel("Your note").fill("Saved from the development reader.");
  await page.getByRole("button", { name: "Save note", exact: true }).click();
  const note = page.getByText("Saved from the development reader.", {
    exact: true,
  });
  await expect(note).toBeVisible();
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(sheet).toHaveAttribute("data-rendered", "true");
  await expect(note).toBeVisible();

  const cachedPrivateUrls = await page.evaluate(async () => {
    const entries = await Promise.all(
      (await caches.keys()).map(async (name) =>
        (await caches.open(name)).keys(),
      ),
    );
    return entries
      .flat()
      .map((request) => new URL(request.url).pathname)
      .filter((path) => /^\/(?:api|uploads|reader)(?:\/|$)/.test(path));
  });
  expect(cachedPrivateUrls).toEqual([]);
  const privateTab = await context.newPage();
  await expect(
    privateTab.goto("/api/v1/private-pdf", { waitUntil: "domcontentloaded" }),
  ).rejects.toThrow();
});

test.describe("before offline setup finishes", () => {
  test.use({ serviceWorkers: "block" });
  test("reconnect enables recovery without sending an offline tab to a browser error page", async ({
    page,
    context,
  }) => {
    await openLibrary(page);
    await context.setOffline(true);
    await page
      .getByRole("link", { name: "Java Collections", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Reconnect to reopen StudyMark" }),
    ).toBeVisible();
    const reload = page.getByRole("button", { name: "Reload StudyMark" });
    await expect(reload).toBeDisabled();
    await context.setOffline(false);
    await expect(reload).toBeEnabled();
    await reload.click();
    await expect(
      page.locator('.pdf-page[data-page-number="1"]'),
    ).toHaveAttribute("data-rendered", "true");
  });
});
