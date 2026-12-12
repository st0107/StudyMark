import { defineConfig } from "@playwright/test";

// Service workers are tested against the real build, never Vite's dev server.
export default defineConfig({
  testDir: "./e2e",
  testMatch: ["**/pwa.spec.ts", "**/offline-sync.spec.ts"],
  outputDir: "test-results/pwa",
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  reporter: "list",
  use: {
    baseURL: "http://127.0.0.1:4174",
    channel:
      process.env.PLAYWRIGHT_CHANNEL ||
      (process.platform === "win32" ? "msedge" : undefined),
    headless: true,
    viewport: { width: 1440, height: 1000 },
    serviceWorkers: "allow",
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  webServer: [
    {
      command: "npm run preview -- --port 4174 --strictPort",
      url: "http://127.0.0.1:4174",
      reuseExistingServer: !process.env.CI,
    },
    {
      command:
        "npm run build -- --outDir .qa/http-pwa && npm run preview -- --outDir .qa/http-pwa --port 4175 --strictPort",
      env: { VITE_API_MODE: "http", VITE_API_BASE_URL: "/api/v1" },
      url: "http://127.0.0.1:4175",
      reuseExistingServer: !process.env.CI,
    },
  ],
});
