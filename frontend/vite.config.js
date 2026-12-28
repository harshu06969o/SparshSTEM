// Vite configuration with /api/ dev proxy and a small offline PWA shell emitter (no CDN).
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const frontendDir = path.dirname(fileURLToPath(import.meta.url));
const apiTarget = process.env.SPARSH_API_TARGET || "http://127.0.0.1:8000";

function sparshOfflinePlugin() {
  return {
    name: "sparshstem-offline-pwa",
    apply: "build",
    generateBundle(_options, bundle) {
      // Emit locally authored 192px and 512px icons directly into dist/ (flat repo layout).
      for (const iconFile of ["icon-192.png", "icon-512.png"]) {
        const sourcePath = path.join(frontendDir, iconFile);
        this.emitFile({
          type: "asset",
          fileName: iconFile,
          source: fs.readFileSync(sourcePath),
        });
      }

      const manifest = {
        name: "SparshSTEM — विद्युत पाठ",
        short_name: "SparshSTEM",
        description:
          "Accessible offline Class 10 Hindi Science (Vidyut) lesson reader with diagrams, sonified graphs, equations, and practice.",
        lang: "hi",
        start_url: "/",
        scope: "/",
        display: "standalone",
        background_color: "#F5F7F4",
        theme_color: "#102F39",
        icons: [
          { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
          { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
        ],
      };
      this.emitFile({
        type: "asset",
        fileName: "manifest.webmanifest",
        source: JSON.stringify(manifest, null, 2),
      });

      // Collect every local emitted JS, CSS, HTML, icon, and lazy chunk for shell precaching.
      const emittedUrls = new Set([
        "/",
        "/index.html",
        "/manifest.webmanifest",
        "/icon-192.png",
        "/icon-512.png",
      ]);
      for (const fileName of Object.keys(bundle)) {
        if (fileName === "sw.js" || fileName.endsWith(".map")) {
          continue;
        }
        emittedUrls.add(`/${fileName}`);
      }
      const precacheList = [...emittedUrls].sort();
      const cacheDigest = crypto
        .createHash("sha256")
        .update(precacheList.join("\n"))
        .digest("hex")
        .slice(0, 12);
      const cacheName = `sparshstem-shell-${cacheDigest}`;

      const swSource = `// Small documented service worker for SparshSTEM offline app shell (no /api caching, no CDN).
const CACHE_NAME = ${JSON.stringify(cacheName)};
const PRECACHE_URLS = ${JSON.stringify(precacheList, null, 2)};
const PRECACHE_SET = new Set(PRECACHE_URLS);

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_URLS))
  );
  // Deliberately wait for user confirmation before activating a new version.
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith("sparshstem-shell-") && key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") {
    return;
  }
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) {
    return;
  }
  // Never cache or fall back to index.html for /api, Studio, raw PDFs, AI drafts, tokens, or tutor calls.
  if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
    return;
  }
  if (request.mode === "navigate") {
    event.respondWith(
      caches.match("/index.html").then((cached) => cached || fetch(request))
    );
    return;
  }
  if (PRECACHE_SET.has(url.pathname) || url.pathname.startsWith("/assets/")) {
    event.respondWith(
      caches.match(request).then((cached) => cached || fetch(request))
    );
  }
});
`;
      this.emitFile({
        type: "asset",
        fileName: "sw.js",
        source: swSource,
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), sparshOfflinePlugin()],
  server: {
    host: "127.0.0.1",
    port: 5173,
    proxy: {
      // Trailing slash prevents Vite from proxying flat source module /api.js to FastAPI.
      "/api/": {
        target: apiTarget,
        changeOrigin: true,
      },
    },
  },
});
