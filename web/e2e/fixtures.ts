import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import { type Page, test as base, expect } from "@playwright/test";
// @ts-expect-error A plain .mjs helper shared with tools/serve.mjs; it has no types.
import { BASE, staticHandler } from "../tools/static-handler.mjs";

const E2E = join(dirname(fileURLToPath(import.meta.url)), "..", ".e2e");

/** 13:05 on Thursday 14 January 2027 in Vancouver. The recorded feed's "a" build is an hour and five minutes old. */
export const THURSDAY_1305 = new Date("2027-01-14T20:05:00Z");

export interface Site {
  readonly url: string;
  /** Serve a different build from now on: the app, the schedule, or both. */
  serve(what: { app?: string; data?: string }): void;
  /** Answer every request for schedule data with a 503. */
  dataDown(down: boolean): void;
  /** Paths requested so far, relative to the site's base. */
  readonly requests: string[];
}

export const test = base.extend<{ site: Site; variant: string; errors: string[] }>({
  variant: ["a", { option: true }],

  site: async ({ variant }, use) => {
    let app = variant;
    let data = variant;
    let down = false;
    const requests: string[] = [];
    const handlerFor = (name: () => string) =>
      staticHandler(() => join(E2E, name()), {
        intercept: (url: URL, _request: unknown, response: { writeHead: (code: number) => { end: (body?: string) => void } }) => {
          if (down && url.pathname.startsWith(`${BASE}data/`)) {
            response.writeHead(503).end("down");
            return true;
          }
          return false;
        },
      });
    const appHandler = handlerFor(() => app);
    const dataHandler = handlerFor(() => data);
    const server = createServer((request, response) => {
      const path = (request.url ?? "").slice(BASE.length);
      requests.push(path);
      (path.startsWith("data/") ? dataHandler : appHandler)(request, response);
    });
    await new Promise<void>((resolve) => server.listen(0, "localhost", resolve));
    const port = (server.address() as AddressInfo).port;
    await use({
      url: `http://localhost:${port}${BASE}`,
      serve: (what) => {
        app = what.app ?? app;
        data = what.data ?? data;
      },
      dataDown: (value) => {
        down = value;
      },
      requests,
    });
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  },

  // Every test fails on a console error, a page error or a request that leaves the site's origin.
  errors: [
    async ({ page, site, browserName }, use) => {
      const errors: string[] = [];
      // Playwright takes WebKit screenshots by injecting a <style>, which this page's policy refuses, as it
      // should. Chromium and Firefox run the same DOM and would report an inline style of the app's own.
      const playwrightsOwn = /Refused to apply a stylesheet because its hash, its nonce, or 'unsafe-inline'/;
      const expectedOffline = /Failed to load resource|net::ERR_|NetworkError|Load failed|503|offline|Could not connect|ServiceWorker.*(update|script)/i;
      page.on("console", (message) => {
        if (browserName === "webkit" && playwrightsOwn.test(message.text())) return;
        if (message.type() === "error" && !expectedOffline.test(message.text())) errors.push(`console: ${message.text()}`);
      });
      page.on("pageerror", (error) => errors.push(`page: ${error.message}`));
      page.on("request", (request) => {
        const url = request.url();
        if (!url.startsWith(new URL(site.url).origin) && !url.startsWith("data:") && !url.startsWith("blob:")) errors.push(`third-party request: ${url}`);
      });
      await use(errors);
      expect(errors).toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };

/** Open the site with the page's clock set, and wait until it has an answer or a warning on screen. */
export async function open(page: Page, site: Site, at: Date = THURSDAY_1305): Promise<void> {
  await page.clock.install({ time: at });
  await page.goto(site.url);
  await settled(page);
}

export async function settled(page: Page): Promise<void> {
  await expect(page.locator("#answer-body")).not.toContainText("Loading the schedule");
  await expect(page.locator("#data-status")).not.toContainText("Checking for a newer schedule");
}

/** Wait until the service worker controls the page, which is when a reload can be answered offline. */
export async function controlled(page: Page): Promise<void> {
  await page.waitForFunction(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    return navigator.serviceWorker.controller !== null && registration?.active?.state === "activated";
  });
}

export async function axe(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(" ")).join("; ")})`)).toEqual([]);
}

export const big = (page: Page) => page.locator("#answer .big");

/** The button that says the sailing on show was checked with BC Ferries. */
export const confirm = (page: Page) => page.locator("#confirm");

/**
 * Expect a time to leave in the big type. The page shows none until the
 * sailing it is about has been confirmed, so this presses the button first
 * if the page is still asking.
 */
export async function leaveBy(page: Page, text: string | RegExp): Promise<void> {
  await expect(page.locator("#answer .big, #answer .demoted, #confirm").first()).toBeVisible();
  if (await confirm(page).isVisible()) await confirm(page).click();
  await expect(big(page)).toHaveText(text);
}
export const kicker = (page: Page) => page.locator("#answer .kicker");
export const sailings = (page: Page) => page.locator("#sailings .sailing");
