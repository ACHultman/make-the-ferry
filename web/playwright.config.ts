import { defineConfig, devices } from "@playwright/test";

const phone = { width: 390, height: 844 };
const desktop = { width: 1280, height: 900 };

/**
 * Three engines at two sizes. Each test starts its own copy of the site on its
 * own port (e2e/fixtures.ts), so tests can take the server down or swap what
 * it serves without treading on each other.
 */
export default defineConfig({
  testDir: "e2e",
  globalSetup: "./e2e/global-setup.ts",
  fullyParallel: true,
  forbidOnly: !!process.env["CI"],
  retries: process.env["CI"] ? 1 : 0,
  reporter: process.env["CI"] ? [["list"], ["html", { open: "never" }]] : [["list"]],
  timeout: 45_000,
  expect: { timeout: 10_000 },
  use: {
    locale: "en-CA",
    // The machine the tests run on is not in Vancouver unless a test says so.
    timezoneId: "America/Vancouver",
    trace: "retain-on-failure",
  },
  projects: [
    { name: "chromium-phone", use: { ...devices["Pixel 7"], viewport: phone } },
    { name: "chromium-desktop", use: { ...devices["Desktop Chrome"], viewport: desktop } },
    { name: "firefox-phone", use: { ...devices["Desktop Firefox"], viewport: phone, hasTouch: true } },
    { name: "firefox-desktop", use: { ...devices["Desktop Firefox"], viewport: desktop } },
    { name: "webkit-phone", use: { ...devices["iPhone 14"], viewport: phone } },
    { name: "webkit-desktop", use: { ...devices["Desktop Safari"], viewport: desktop } },
  ],
});
