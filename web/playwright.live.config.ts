import { defineConfig, devices } from "@playwright/test";

/**
 * The deployed site, with the real clock and the real schedule.
 *   SITE_URL=https://achultman.github.io/make-the-ferry/ npx playwright test -c playwright.live.config.ts
 * The Site workflow runs the Chromium project after every deploy.
 */
export default defineConfig({
  testDir: "e2e-live",
  fullyParallel: true,
  retries: 1,
  reporter: [["list"]],
  timeout: 60_000,
  expect: { timeout: 15_000 },
  use: { baseURL: process.env["SITE_URL"] ?? "https://achultman.github.io/make-the-ferry/", locale: "en-CA", trace: "retain-on-failure" },
  projects: [
    { name: "chromium-phone", use: { ...devices["Pixel 7"] } },
    { name: "firefox-desktop", use: { ...devices["Desktop Firefox"] } },
    { name: "webkit-phone", use: { ...devices["iPhone 14"] } },
    // A phone that thinks it is in Tokyo.
    { name: "chromium-tokyo", use: { ...devices["Pixel 7"], timezoneId: "Asia/Tokyo" } },
  ],
});
