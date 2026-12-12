import { assetPaths, navigation, version } from "virtual:studymark-dev-offline";

const prefix = "studymark-vite-offline-";
const cacheName = prefix + version;
const assets = new Set(assetPaths);
const pages = navigation.map((pattern) => new RegExp(pattern));

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(cacheName).then((cache) => cache.addAll(assetPaths)),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) {
        if (name.startsWith(prefix) && name !== cacheName)
          await caches.delete(name);
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("message", (event) => {
  if (event.data?.type === "SKIP_WAITING") event.waitUntil(self.skipWaiting());
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  // Drop only Vite's HMR timestamp. A bare ?url requests a JS module that
  // exports the URL, while the same path without a query returns the file.
  const query = url.search
    .slice(1)
    .split("&")
    .filter((part) => part && !/^t=\d+$/.test(part));
  let key = url.pathname + (query.length ? "?" + query.join("&") : "");
  if (request.mode === "navigate") {
    if (!pages.some((route) => route.test(key))) return;
    key = "/index.html";
  } else if (!assets.has(key)) {
    return;
  }
  event.respondWith(
    (async () => {
      let response;
      try {
        response = await fetch(request);
      } catch (error) {
        const copy = await caches.match(key, { cacheName });
        if (copy) return copy;
        throw error;
      }
      if (response.ok && !response.redirected) {
        const copy = response.clone();
        event.waitUntil(
          caches.open(cacheName).then((cache) => cache.put(key, copy)),
        );
      }
      return response;
    })(),
  );
});
