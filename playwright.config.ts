import { existsSync } from "node:fs";
import { defineConfig, devices } from "@playwright/test";

// Runs against the production build (`npm run build` first), with the same base
// path, so the content security policy is tested too.
const base = process.env.VITE_BASE || "/";
const url = `http://localhost:4173${base}`;

// Cloud sessions ship a browser at this path; CI uses the Chrome of its image.
const bundled = "/opt/pw-browsers/chromium";

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  timeout: 30_000,
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  use: {
    ...devices["Pixel 7"],
    baseURL: url,
    locale: "en-GB",
    serviceWorkers: "block",
    screenshot: "only-on-failure",
    ...(existsSync(bundled)
      ? { launchOptions: { executablePath: bundled } }
      : { channel: "chrome" }),
  },
  webServer: { command: "npm run preview -- --strictPort", url, reuseExistingServer: !process.env.CI },
});
