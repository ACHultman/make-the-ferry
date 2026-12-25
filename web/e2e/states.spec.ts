/**
 * Every state the page can be in, checked with axe in light and dark, and
 * photographed into .e2e/shots/<project>/ for a person to look at.
 */
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Page, TestInfo } from "@playwright/test";
import { axe, confirm, controlled, expect, leaveBy, open, sailings, settled, test } from "./fixtures.js";

const SHOTS = join(dirname(fileURLToPath(import.meta.url)), "..", ".e2e", "shots");

async function shoot(page: Page, info: TestInfo, name: string, scheme: string): Promise<void> {
  const dir = join(SHOTS, info.project.name);
  mkdirSync(dir, { recursive: true });
  await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
  await page.screenshot({ path: join(dir, `${name}-${scheme}.png`), fullPage: true, caret: "initial" });
  // And what is on screen before any scrolling: the part that has to carry the answer.
  await page.screenshot({ path: join(dir, `${name}-${scheme}-top.png`), caret: "initial" });
}

for (const scheme of ["light", "dark"] as const) {
  test.describe(`${scheme} scheme`, () => {
    test.use({ colorScheme: scheme });

    test("not confirmed: what the page opens on", async ({ page, site }, info) => {
      await open(page, site);
      await expect(page.locator("#answer .kicker")).toHaveText("Not confirmed");
      await expect(confirm(page)).toBeVisible();
      await axe(page);
      await shoot(page, info, "not-confirmed", scheme);
    });

    test("a time BC Ferries shows and the file does not", async ({ page, site }, info) => {
      await open(page, site);
      await page.locator("#other-open").click();
      await expect(page.locator("#other-time")).toBeFocused();
      await axe(page);
      await shoot(page, info, "other-time", scheme);
    });

    test("a route nobody has compared", async ({ page, site }, info) => {
      await open(page, site);
      await page.locator("#from").selectOption("port-mcneill");
      await expect(page.locator("#record")).toHaveClass(/not_checked/);
      await axe(page);
      await shoot(page, info, "not-compared", scheme);
    });

    test("the answer, with a favourite and a saved travel time", async ({ page, site }, info) => {
      await open(page, site);
      await page.locator("#favourite").click();
      await page.locator("#travel").fill("40");
      await page.getByRole("button", { name: "Save this travel time" }).click();
      await page.getByLabel(/Name for this travel time/).fill("from home");
      await page.getByRole("button", { name: "Save", exact: true }).click();
      await page.getByLabel("I have a reservation").check();
      await page.locator("#cutoff-details summary").click();
      await leaveBy(page, "13:40");
      await axe(page);
      await shoot(page, info, "answer", scheme);
      const background = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
      expect(background).toBe(scheme === "dark" ? "rgb(18, 17, 15)" : "rgb(246, 243, 236)");
    });

    test("leave now", async ({ page, site }, info) => {
      await open(page, site, new Date("2027-01-14T20:11:00Z"));
      await confirm(page).click();
      await expect(page.locator("#answer .kicker")).toHaveText("Leave now");
      await axe(page);
      await shoot(page, info, "leave-now", scheme);
    });

    test("too late for the one you picked", async ({ page, site }, info) => {
      await open(page, site, new Date("2027-01-14T20:20:00Z"));
      await sailings(page).first().click();
      await confirm(page).click();
      await expect(page.locator("#answer .kicker")).toHaveText("Too late for the 14:00 sailing");
      await axe(page);
      await shoot(page, info, "too-late", scheme);
    });

    test("stale", async ({ page, site }, info) => {
      await open(page, site, new Date("2027-01-17T20:05:00Z"));
      await expect(page.locator("#answer .warning")).toBeVisible();
      await axe(page);
      await shoot(page, info, "stale", scheme);
    });

    test.describe("near a holiday", () => {
      test.use({ variant: "holiday" });
      test("holiday week", async ({ page, site }, info) => {
        await open(page, site, new Date("2026-12-24T20:05:00Z"));
        await expect(page.locator("#answer .warning-title")).toHaveText("Holiday timetable: this list is probably wrong");
        await axe(page);
        await shoot(page, info, "holiday", scheme);
      });
    });

    test("expired", async ({ page, site }, info) => {
      await open(page, site, new Date("2027-04-02T20:05:00Z"));
      await expect(page.locator("#answer .warning")).toBeVisible();
      await axe(page);
      await shoot(page, info, "expired", scheme);
    });

    test("offline, far from home, with an update waiting", async ({ page, site, context }, info) => {
      await open(page, site);
      await controlled(page);
      site.serve({ app: "b" });
      await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.update());
      await expect(page.locator("#notices")).toContainText("A new version of this app is ready.");
      await context.setOffline(true);
      await page.getByRole("button", { name: "Check again now" }).click();
      await expect(page.locator("#data-status")).toContainText("Offline.");
      await axe(page);
      await shoot(page, info, "offline-update", scheme);
    });

    test("a reservation is required", async ({ page, site }, info) => {
      await open(page, site);
      await page.locator("#from").selectOption("horseshoe-bay-vancouver");
      await page.locator("#to").selectOption("departure-bay-nanaimo");
      await expect(page.locator("#answer .kicker")).toHaveText("A reservation is required");
      await axe(page);
      await shoot(page, info, "reservation-required", scheme);
    });
  });
}

test.describe("on a device set to Tokyo", () => {
  test.use({ timezoneId: "Asia/Tokyo" });
  test("the time zone note", async ({ page, site }, info) => {
    await open(page, site);
    await expect(page.locator("#zone-notice")).toBeVisible();
    await shoot(page, info, "tokyo", "light");
  });
});

test.describe("choosing a theme", () => {
  test.use({ colorScheme: "light" });
  test("dark on a light device holds across a reload, applied before the app starts", async ({ page, site }) => {
    await open(page, site);
    await page.locator("#theme").selectOption("dark");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe("rgb(18, 17, 15)");
    await axe(page);

    // Hold the app's script back: the theme must already be there from the small blocking one.
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route(/assets\/app\..*\.js$/, async (route) => {
      await held;
      await route.continue();
    });
    await page.reload({ waitUntil: "commit" });
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe("rgb(18, 17, 15)");
    release();
    await settled(page);
    await expect(page.locator("#theme")).toHaveValue("dark");

    await page.locator("#theme").selectOption("auto");
    await expect(page.locator("html")).not.toHaveAttribute("data-theme", /.+/);
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe("rgb(246, 243, 236)");
  });
});

test("is installable: a manifest with icons that exist, and a worker that controls the start URL", async ({ page, site, request }) => {
  await open(page, site);
  await controlled(page);
  const href = await page.locator('link[rel="manifest"]').getAttribute("href");
  const manifest = await (await request.get(new URL(href!, site.url).href)).json();
  expect(manifest).toMatchObject({ name: "Make the Ferry (unofficial)", short_name: "Make the Ferry", display: "standalone", start_url: "./", scope: "./" });
  expect(manifest.icons.map((i: { sizes: string; purpose: string }) => `${i.sizes} ${i.purpose}`)).toEqual(["192x192 any", "512x512 any", "512x512 maskable", "any any"]);
  for (const icon of manifest.icons) {
    const response = await request.get(new URL(icon.src, new URL(href!, site.url)).href);
    expect(response.status(), icon.src).toBe(200);
    expect(response.headers()["content-type"]).toContain(icon.type.split("+")[0]);
  }
  const touch = await page.locator('link[rel="apple-touch-icon"]').getAttribute("href");
  expect((await request.get(new URL(touch!, site.url).href)).status()).toBe(200);
  // Nothing in the name or the page claims to be the operator.
  await expect(page.locator("h1")).toHaveText("Make the Ferry unofficial");
  await expect(page.locator("main")).toContainText("Not affiliated with, endorsed by, or connected to BC Ferries.");
  await expect(page.getByRole("link", { name: "current conditions at bcferries.com" })).toHaveAttribute("href", "https://www.bcferries.com/current-conditions");
});

test("thumb-sized targets on a phone", async ({ page, site }, info) => {
  test.skip(!info.project.name.includes("phone"));
  await open(page, site);
  const small = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("button, select, input, summary")]
      .filter((node) => node.offsetParent !== null && !node.closest(".facts") && node.getAttribute("type") !== "radio" && node.getAttribute("type") !== "checkbox")
      .map((node) => ({ id: node.id || node.textContent?.trim().slice(0, 20), height: Math.round(node.getBoundingClientRect().height), width: Math.round(node.getBoundingClientRect().width) }))
      .filter((box) => box.height < 44 || box.width < 44),
  );
  expect(small).toEqual([]);
  // And nothing wider than the screen.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
