import { readFile, writeFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

async function waitForOfflineReady(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const registration = await navigator.serviceWorker.getRegistration();
        return registration?.active?.state;
      }),
    )
    .toBe("activated");
  // The first install may activate without claiming its original tab. A reload
  // also proves that the installed worker can control a normal app navigation.
  if (
    !(await page.evaluate(() => Boolean(navigator.serviceWorker.controller)))
  ) {
    await page.reload({ waitUntil: "domcontentloaded" });
  }
  await expect
    .poll(() =>
      page.evaluate(() => Boolean(navigator.serviceWorker.controller)),
    )
    .toBe(true);
}

async function login(page: Page, account = "Sam · Student") {
  await page.goto("/login");
  await page.getByRole("button", { name: account, exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Shared library", exact: true }),
  ).toBeVisible();
  await waitForOfflineReady(page);
}

async function expectRendered(page: Page, number: number) {
  await expect(
    page.getByRole("spinbutton", { name: "Page number" }),
  ).toHaveValue(String(number));
  const current = page.locator(`.pdf-page-slot[data-page-number="${number}"]`);
  await expect(current.locator(".pdf-page")).toHaveAttribute(
    "data-rendered",
    "true",
  );
  await expect(current.locator(".textLayer span").first()).toBeVisible();
  return current;
}

async function selectParagraph(page: Page) {
  await page
    .locator('.pdf-page-slot[data-current="true"] .textLayer')
    .evaluate((layer) => {
      const span = [...layer.querySelectorAll("span")].find(
        (item) => (item.textContent?.length ?? 0) > 40,
      )!;
      const range = document.createRange();
      range.selectNodeContents(span);
      const selection = window.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      layer.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
    });
  await expect(
    page.getByRole("toolbar", { name: "Selected text actions" }),
  ).toBeVisible();
}

test("the production manifest provides installable icons and an activated service worker", async ({
  page,
  request,
}) => {
  await page.goto("/login");
  const manifestHref = await page
    .locator('link[rel="manifest"]')
    .getAttribute("href");
  expect(manifestHref).toBeTruthy();
  const response = await request.get(manifestHref!);
  expect(response.ok()).toBe(true);
  expect(response.headers()["content-type"]).toMatch(/json|manifest/);
  const manifest = (await response.json()) as {
    name: string;
    short_name: string;
    id: string;
    start_url: string;
    scope: string;
    display: string;
    theme_color: string;
    icons: { src: string; sizes: string; type: string; purpose?: string }[];
  };
  expect(manifest.name).toContain("StudyMark");
  expect(manifest.short_name).toBe("StudyMark");
  expect(manifest.id).toBe("/");
  expect(manifest.scope).toBe("/");
  expect(manifest.start_url).toBe("/library");
  expect(manifest.display).toBe("standalone");
  expect(manifest.theme_color).toMatch(/^#[0-9a-f]{6}$/i);
  for (const size of [192, 512]) {
    const icon = manifest.icons.find(
      (item) => item.sizes === `${size}x${size}` && item.type === "image/png",
    );
    expect(icon).toBeDefined();
    const image = await request.get(icon!.src);
    expect(image.ok()).toBe(true);
    expect(image.headers()["content-type"]).toContain("image/png");
    const png = await image.body();
    expect(
      png.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
    ).toBe(true);
    expect(png.readUInt32BE(16)).toBe(size);
    expect(png.readUInt32BE(20)).toBe(size);
  }
  expect(
    manifest.icons.some((icon) =>
      icon.purpose?.split(" ").includes("maskable"),
    ),
  ).toBe(true);
  const appleIcon = await page
    .locator('link[rel="apple-touch-icon"]')
    .getAttribute("href");
  expect(appleIcon).toBeTruthy();
  expect((await request.get(appleIcon!)).headers()["content-type"]).toContain(
    "image/png",
  );
  await waitForOfflineReady(page);
  const scriptUrl = await page.evaluate(
    async () =>
      (await navigator.serviceWorker.getRegistration())?.active?.scriptURL,
  );
  expect(scriptUrl).toMatch(/\/sw\.js$/);
});

test("a first offline reader visit loads PDF resources and persists highlights and notes", async ({
  page,
  context,
}) => {
  await login(page);
  // No reader route or PDF has been opened before disconnecting: lazy chunks,
  // the PDF worker and sample bytes must all come from the production precache.
  await context.setOffline(true);
  await page.goto("/reader/java-collections?page=2", {
    waitUntil: "domcontentloaded",
  });
  await expectRendered(page, 2);
  await selectParagraph(page);
  await expect(page.getByRole("button", { name: "Search Google", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Meaning", exact: true })).toBeDisabled();
  await expect(page.getByRole("toolbar").getByRole("link")).toHaveCount(0);
  await context.setOffline(false);
  await expect(page.getByRole("link", { name: "Search Google (opens in new tab)" })).toHaveAttribute("href", /google\.com\/search/);
  await context.setOffline(true);
  await expect(page.getByRole("button", { name: "Meaning", exact: true })).toBeDisabled();
  await page
    .getByRole("button", { name: "Highlight blue", exact: true })
    .click();
  await expect(
    page.locator('.pdf-page-slot[data-current="true"] .pdf-highlight'),
  ).not.toHaveCount(0);
  await page.getByRole("button", { name: "Add note", exact: true }).click();
  await page
    .getByRole("textbox", { name: "Your note" })
    .fill("Saved while studying offline.");
  await page.getByRole("button", { name: "Save note", exact: true }).click();
  await expect(
    page.getByText("Saved while studying offline.", { exact: true }),
  ).toBeVisible();
  await page.reload({ waitUntil: "domcontentloaded" });
  await expectRendered(page, 2);
  const clip = page.getByRole("button", { name: "Open note on page 2", exact: true });
  await clip.hover();
  await expect(page.getByRole("tooltip")).toContainText("Saved while studying offline.");
  await clip.click();
  const savedNote = page.getByRole("article").filter({ hasText: "Saved while studying offline." });
  await expect(savedNote).toBeFocused();
  await expect(
    page.locator('.pdf-page-slot[data-current="true"] .pdf-highlight'),
  ).not.toHaveCount(0);
  await expect(
    savedNote.getByText("Saved while studying offline.", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("link", { name: "Back to library", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Shared library", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("progressbar", {
      name: "Java Collections reading progress",
    }),
  ).toHaveJSProperty("value", 10);
  await page
    .getByRole("link", { name: "Java Collections", exact: true })
    .click();
  await expectRendered(page, 2);
});

test("PDFs uploaded offline survive reload and stay private when switching accounts offline", async ({
  page,
  context,
}) => {
  await login(page, "Alex · Student");
  await context.setOffline(true);
  await page.goto("/my-pdfs", { waitUntil: "domcontentloaded" });
  await page
    .getByRole("button", { name: "Upload PDF", exact: true })
    .first()
    .click();
  const dialog = page.getByRole("dialog");
  await dialog
    .getByLabel("Choose PDF file")
    .setInputFiles("public/samples/rotated-regression.pdf");
  await dialog.getByLabel("Document title").fill("Offline private PDF");
  await dialog.getByRole("button", { name: "Upload PDF", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await page
    .getByRole("link", { name: "Offline private PDF", exact: true })
    .click();
  await expectRendered(page, 1);
  const privateUrl = page.url();
  await page.getByRole("button", { name: "Add note", exact: true }).click();
  await page
    .getByRole("textbox", { name: "Your note" })
    .fill("Only Alex can see this offline note.");
  await page.getByRole("button", { name: "Save note", exact: true }).click();
  await expect(
    page.getByText("Only Alex can see this offline note.", { exact: true }),
  ).toBeVisible();
  await page.reload({ waitUntil: "domcontentloaded" });
  await expectRendered(page, 1);
  await expect(
    page.getByText("Only Alex can see this offline note.", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("link", { name: "Back to library", exact: true })
    .click();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await page
    .getByRole("button", { name: "Sam · Student", exact: true })
    .click();
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("link", { name: "My PDFs", exact: true })
    .click();
  await expect(
    page.getByRole("link", { name: "Offline private PDF", exact: true }),
  ).toHaveCount(0);
  await page.goto(privateUrl, { waitUntil: "domcontentloaded" });
  await expect(
    page.getByRole("heading", {
      name: "This document is unavailable",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByText("Only Alex can see this offline note.", { exact: true }),
  ).toHaveCount(0);
  await page.goto("/my-pdfs", { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await page
    .getByRole("button", { name: "Alex · Student", exact: true })
    .click();
  await expect(page.getByRole("button", { name: "Sign out", exact: true })).toBeVisible();
  await page.goto(privateUrl, { waitUntil: "domcontentloaded" });
  await expectRendered(page, 1);
  await expect(
    page.getByText("Only Alex can see this offline note.", { exact: true }),
  ).toBeVisible();
});

test("offline navigation fallback and browser caches exclude private APIs", async ({
  page,
  context,
}) => {
  await login(page);
  const cachedPaths = await page.evaluate(async () => {
    const requests = await Promise.all(
      (await caches.keys()).map(async (name) =>
        (await caches.open(name)).keys(),
      ),
    );
    return requests.flat().map((request) => new URL(request.url).pathname);
  });
  expect(cachedPaths).toContain("/samples/java-collections.pdf");
  expect(
    cachedPaths.some((path) => /\/pdfjs\/standard_fonts\//.test(path)),
  ).toBe(true);
  expect(cachedPaths.some((path) => /\/pdfjs\/cmaps\//.test(path))).toBe(true);
  expect(cachedPaths.some((path) => /\/pdfjs\/wasm\//.test(path))).toBe(true);
  expect(
    cachedPaths.filter((path) => /^\/(api|uploads|reader)(\/|$)/.test(path)),
  ).toEqual([]);
  await context.setOffline(true);
  const apiFailed = await page.evaluate(async () => {
    try {
      await fetch("/api/v1/private-pdf", { credentials: "include" });
      return false;
    } catch {
      return true;
    }
  });
  expect(apiFailed).toBe(true);
  const apiTab = await context.newPage();
  await expect(
    apiTab.goto("/api/v1/private-pdf", { waitUntil: "domcontentloaded" }),
  ).rejects.toThrow();
  await apiTab.close();
});

test("an approved update preserves an unfinished note in another tab", async ({
  page,
  context,
}) => {
  await login(page);
  await page.goto("/reader/java-collections?page=1");
  await expectRendered(page, 1);
  await page.getByRole("button", { name: "Add note", exact: true }).click();
  await page
    .getByRole("textbox", { name: "Your note" })
    .fill("Keep this unfinished note during another tab update.");
  let readerNavigations = 0;
  page.on("framenavigated", (frame) => {
    if (frame === page.mainFrame()) readerNavigations += 1;
  });
  const settings = await context.newPage();
  await settings.goto("/settings");
  await waitForOfflineReady(settings);
  const workerPath = "dist/sw.js";
  const original = await readFile(workerPath, "utf8");
  try {
    // Changing only a comment creates a real waiting service-worker version
    // without rebuilding or changing the running application.
    await writeFile(
      workerPath,
      original + "\n// update regression " + Date.now() + "\n",
    );
    await settings.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration();
      await registration!.update();
    });
    const update = settings.getByRole("button", {
      name: "Update and reload",
      exact: true,
    });
    await expect(update).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Your note" })).toHaveValue(
      "Keep this unfinished note during another tab update.",
    );
    await expect(page.locator(".pwa-update-notice")).toHaveCount(0);
    await Promise.all([
      settings.waitForEvent("domcontentloaded"),
      update.click(),
    ]);
    await expect(
      settings.getByRole("heading", { name: "Settings", exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Your note" })).toHaveValue(
      "Keep this unfinished note during another tab update.",
    );
    expect(readerNavigations).toBe(0);
    await page.getByRole("link", { name: "Back to library", exact: true }).click();
    const reloadUpdate = page.getByRole("button", { name: "Update and reload" });
    await Promise.all([
      page.waitForEvent("dialog").then(async (dialog) => {
        expect(dialog.type()).toBe("beforeunload");
        await dialog.dismiss();
      }),
      reloadUpdate.click(),
    ]);
    await expect(reloadUpdate).toBeEnabled();
    await page.getByRole("link", { name: "Java Collections", exact: true }).click();
    await expect(page.getByRole("textbox", { name: "Your note" })).toHaveValue(
      "Keep this unfinished note during another tab update.",
    );
    await page.getByRole("button", { name: "Save note", exact: true }).click();
    await expect(
      page.getByText("Keep this unfinished note during another tab update.", {
        exact: true,
      }),
    ).toBeVisible();
    await page
      .getByRole("link", { name: "Back to library", exact: true })
      .click();
    await expect(page.locator(".pwa-update-notice")).toBeVisible();
    await page.getByRole("button", { name: "Later", exact: true }).click();
    await expect(page.locator(".pwa-update-notice")).toHaveCount(0);
    await page
      .getByRole("navigation", { name: "Account navigation" })
      .getByRole("link", { name: "Settings", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Update and reload", exact: true }),
    ).toBeVisible();
  } finally {
    await writeFile(workerPath, original);
    await settings.close();
  }
});

test("mobile install and offline controls fit a narrow header and Settings", async ({
  page,
  context,
}) => {
  await login(page);
  await page.setViewportSize({ width: 320, height: 740 });
  await page.evaluate(() => {
    const event = new Event("beforeinstallprompt", { cancelable: true });
    Object.assign(event, {
      prompt: async () => undefined,
      userChoice: Promise.resolve({ outcome: "dismissed" }),
    });
    window.dispatchEvent(event);
  });
  await context.setOffline(true);
  const install = page.getByRole("button", {
    name: "Install StudyMark",
    exact: true,
  });
  await expect(install).toBeVisible();
  await expect(page.locator(".pwa-offline-badge")).toBeVisible();
  const header = await page.locator(".app-header").evaluate((element) => {
    const left = element.querySelector(".breadcrumb")!.getBoundingClientRect();
    const right = element
      .querySelector(".header-right")!
      .getBoundingClientRect();
    return {
      fits: element.scrollWidth <= element.clientWidth,
      overlap: left.right > right.left,
    };
  });
  expect(header).toEqual({ fits: true, overlap: false });
  const bounds = (await install.boundingBox())!;
  expect(bounds.width).toBeGreaterThanOrEqual(44);
  expect(bounds.height).toBeGreaterThanOrEqual(44);
  await page.goto("/settings", { waitUntil: "domcontentloaded" });
  await expect(
    page.getByRole("heading", { name: "StudyMark on your device" }),
  ).toBeVisible();
  await expect(
    page.getByText("Ready for offline use.", { exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: ".qa/pwa-settings-mobile.png",
    fullPage: true,
  });
});
