import react from "@vitejs/plugin-react";
import type { Plugin } from "vite";
import { VitePWA } from "vite-plugin-pwa";
import { defineConfig } from "vitest/config";

// Sub-path the site is served from. VITE_BASE is only needed to host it under a folder.
const base = process.env.VITE_BASE || "/";

// The policy goes in a <meta> tag, so that it holds wherever the files are served. Adding
// a new API or image host means adding it here, or the browser will block it.
const CSP = {
  "default-src": ["'none'"],
  "script-src": ["'self'"],
  "style-src": ["'self'", "'unsafe-inline'"], // the board library sets inline styles
  "font-src": ["'self'"],
  "img-src": ["'self'", "data:", "https://cdn.jsdelivr.net"],
  "connect-src": [
    "'self'",
    "https://lichess.org",
    "https://explorer.lichess.org",
    "https://explorer.lichess.ovh",
    "https://api.chess.com",
  ],
  "manifest-src": ["'self'"],
  "worker-src": ["'self'"],
  "base-uri": ["'none'"],
  "form-action": ["'none'"],
};

function contentSecurityPolicy(): Plugin {
  const content = Object.entries(CSP)
    .map(([k, v]) => `${k} ${v.join(" ")}`)
    .join("; ");
  return {
    name: "csp",
    apply: "build", // the dev server needs inline scripts for hot reload
    transformIndexHtml: () => [
      {
        tag: "meta",
        attrs: { "http-equiv": "Content-Security-Policy", content },
        injectTo: "head-prepend",
      },
    ],
  };
}

export default defineConfig({
  base,
  plugins: [
    react(),
    contentSecurityPolicy(),
    VitePWA({
      registerType: "prompt", // never reload under someone who is practising
      includeAssets: ["logo-dark.png", "logo-light.png"],
      manifest: {
        name: "ChessReMind",
        short_name: "ChessReMind",
        description: "Memorise your chess openings with spaced repetition",
        theme_color: "#1f2933",
        background_color: "#1f2933",
        display: "standalone",
        icons: [
          { src: "icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "icon-512.png", sizes: "512x512", type: "image/png" },
          {
            src: "icon-maskable-512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable",
          },
        ],
      },
      workbox: {
        cleanupOutdatedCaches: true,
        globPatterns: ["**/*.{js,css,html,woff2}"],
        // These are pages of their own, not screens of the app.
        navigateFallbackDenylist: [/^\/auth\//, /^\/api\//, /^\/privacy/],
        importScripts: ["reminder-sw.js"], // daily reminder, in public/
        globIgnores: ["engine/**"], // 2 MB that not everyone needs
        runtimeCaching: [
          {
            // Kept from the first use on. A new version has another file name.
            urlPattern: ({ url, sameOrigin }) => sameOrigin && url.pathname.includes("/engine/"),
            handler: "CacheFirst",
            options: {
              cacheName: "engine",
              expiration: { maxEntries: 3 },
              cacheableResponse: { statuses: [200] },
            },
          },
          {
            // Piece images are pinned to a commit, so they never change.
            urlPattern: ({ url }) => url.origin === "https://cdn.jsdelivr.net",
            handler: "CacheFirst",
            options: {
              cacheName: "pieces",
              expiration: { maxEntries: 120 },
              cacheableResponse: { statuses: [200] },
            },
          },
        ],
      },
    }),
  ],
  test: { environment: "node", setupFiles: "./test/setup.ts", include: ["test/**/*.test.ts"] },
});
