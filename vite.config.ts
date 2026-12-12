import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import { devOffline } from "./scripts/devOffline";

const appNavigation = [
  /^\/(?:\?.*)?$/,
  /^\/(?:login|register|library|my-pdfs|highlights|settings|admin)\/?(?:\?.*)?$/,
  /^\/reader\/[^/?]+\/?(?:\?.*)?$/,
];

export default defineConfig(({ command, isPreview, mode }) => {
  const development = command === "serve" && !isPreview && mode !== "test";
  return {
    plugins: [
      react(),
      development && devOffline(appNavigation),
      VitePWA({
        ...(development && {
          strategies: "injectManifest" as const,
          srcDir: "scripts",
          filename: "dev-sw.js",
        }),
        registerType: "prompt",
        injectRegister: false,
        includeAssets: ["favicon.svg", "icons/apple-touch-icon.png"],
        manifest: {
          id: "/",
          name: "StudyMark",
          short_name: "StudyMark",
          description:
            "Read study PDFs, highlight passages, and keep your private notes together.",
          lang: "en",
          start_url: "/library",
          scope: "/",
          display: "standalone",
          theme_color: "#176b58",
          background_color: "#f6f8f5",
          categories: ["education", "productivity"],
          icons: [
            {
              src: "/icons/pwa-192.png",
              sizes: "192x192",
              type: "image/png",
              purpose: "any",
            },
            {
              src: "/icons/pwa-512.png",
              sizes: "512x512",
              type: "image/png",
              purpose: "any",
            },
            {
              src: "/icons/pwa-maskable-512.png",
              sizes: "512x512",
              type: "image/png",
              purpose: "maskable",
            },
          ],
          shortcuts: [
            {
              name: "My PDFs",
              url: "/my-pdfs",
              description: "Open your personal PDF library",
            },
            {
              name: "My highlights",
              url: "/highlights",
              description: "Review your private notes and highlights",
            },
          ],
        },
        workbox: {
          // Cache public application resources only. Private PDFs and account data
          // stay in the existing authenticated API / IndexedDB layer.
          globPatterns: [
            "**/*.{js,mjs,css,html,svg,png,webmanifest}",
            "samples/*.pdf",
            "pdfjs/**/*.{bcmap,pfb,ttf,wasm}",
          ],
          navigateFallback: "/index.html",
          navigateFallbackAllowlist: appNavigation,
          cleanupOutdatedCaches: true,
          clientsClaim: true,
          skipWaiting: false,
        },
        devOptions: { enabled: development, type: "module" },
      }),
    ],
    test: {
      environment: "jsdom",
      setupFiles: ["./src/test/setup.ts"],
      include: ["src/**/*.test.{ts,tsx}"],
      clearMocks: true,
    },
  };
});
