import { createHash, randomUUID } from "node:crypto";
import { readdir } from "node:fs/promises";
import { relative, isAbsolute } from "node:path";
import { normalizePath, type Plugin, type ViteDevServer } from "vite";

// Vite serves ES modules in development. Production uses Workbox's build manifest.
const manifestId = "virtual:studymark-dev-offline";

async function offlineAssets(server: ViteDevServer) {
  const client = server.environments.client;
  const modules = new Set([
    "/src/main.tsx",
    "/@vite/client",
    "/@react-refresh",
    "/@vite-plugin-pwa/pwa-entry-point-loaded",
  ]);
  const assets = new Set<string>();
  for (const url of modules) {
    await client.transformRequest(url);
    const module = await client.moduleGraph.getModuleByUrl(url);
    for (const dependency of module?.importedModules ?? []) {
      modules.add(dependency.url);
      // Vite can track a CSS image by its /@fs/ URL and emit a root-relative
      // URL for the same image in the stylesheet.
      if (dependency.url.startsWith("/@fs/") && dependency.file) {
        const file = normalizePath(
          relative(server.config.root, dependency.file),
        );
        if (!isAbsolute(file) && !file.startsWith("../"))
          assets.add("/" + file);
      }
    }
  }
  // PDF.js starts the worker from a URL at runtime, outside the ES import graph.
  modules.add("/node_modules/pdfjs-dist/build/pdf.worker.min.mjs");
  modules.add("/index.html");
  modules.add("/manifest.webmanifest");
  const files = await readdir(server.config.publicDir, { recursive: true });
  for (const file of files.map(normalizePath)) {
    if (
      /^(?:favicon\.svg|icons\/[^/]+\.png|samples\/[^/]+\.pdf|pdfjs\/.+\.(?:bcmap|pfb|ttf|wasm))$/.test(
        file,
      )
    ) {
      modules.add("/" + file);
    }
  }
  return [...new Set([...modules, ...assets])].sort();
}

export function devOffline(navigation: RegExp[]): Plugin {
  let server: ViteDevServer;
  const session = randomUUID();
  return {
    name: "studymark-dev-offline",
    apply: "serve",
    configureServer(instance) {
      server = instance;
    },
    handleHotUpdate() {
      const graph = server.environments.client.moduleGraph;
      const manifest = graph.getModuleById("\0" + manifestId);
      if (manifest) graph.invalidateModule(manifest);
    },
    resolveId(id) {
      if (id === manifestId) return "\0" + manifestId;
    },
    async load(id) {
      if (id !== "\0" + manifestId) return;
      const assets = await offlineAssets(server);
      const version = createHash("sha256")
        .update(session + JSON.stringify(assets))
        .digest("hex")
        .slice(0, 16);
      return [
        "export const assetPaths = " + JSON.stringify(assets),
        "export const navigation = " +
          JSON.stringify(navigation.map((route) => route.source)),
        "export const version = " + JSON.stringify(version),
      ].join(";\n");
    },
  };
}
