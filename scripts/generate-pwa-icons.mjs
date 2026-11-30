import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

// Rasterize the app's book mark at the exact install-icon sizes. The opaque
// maskable variant keeps its artwork inside the central safe circle.
const directory = new URL("../public/icons/", import.meta.url);
await mkdir(directory, { recursive: true });
const browser = await chromium.launch({
  channel:
    process.env.PLAYWRIGHT_CHANNEL ||
    (process.platform === "win32" ? "msedge" : undefined),
});
try {
  for (const [name, size, inset] of [
    ["pwa-192.png", 192, 0],
    ["pwa-512.png", 512, 0],
    ["pwa-maskable-512.png", 512, 4],
    ["apple-touch-icon.png", 180, 0],
  ]) {
    const page = await browser.newPage({
      viewport: { width: size, height: size },
      deviceScaleFactor: 1,
    });
    await page.setContent(
      `<html><body style="margin:0;background:#176b58"><svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="${-inset} ${-inset} ${40 + inset * 2} ${40 + inset * 2}"><g fill="none" stroke="white" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M8 10h6c4 0 6 2 6 4 0-2 2-4 6-4h6v20h-6c-4 0-6 2-6 2s-2-2-6-2H8z"/><path d="M20 14v18"/></g></svg></body></html>`,
    );
    await page.screenshot({ path: fileURLToPath(new URL(name, directory)) });
    await page.close();
  }
} finally {
  await browser.close();
}
console.log("Generated StudyMark installation icons.");
