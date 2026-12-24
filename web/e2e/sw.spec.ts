import { big, controlled, expect, open, sailings, settled, test } from "./fixtures.js";

const version = (page: import("@playwright/test").Page) => page.locator("#app-version");
const shellCaches = (page: import("@playwright/test").Page) =>
  page.evaluate(async () => (await caches.keys()).filter((name) => name.startsWith("make-the-ferry-shell-")));
const checkForUpdate = (page: import("@playwright/test").Page) =>
  page.evaluate(async () => {
    await (await navigator.serviceWorker.getRegistration())?.update();
  });

test.describe("the service worker", () => {
  test("installs on the first visit without reloading the page, and precaches the shell and nothing else", async ({ page, site }) => {
    await open(page, site);
    // A mark on this document. A reload, by the page or by anything else, would wipe it.
    await page.evaluate(() => ((window as unknown as { firstDocument?: boolean }).firstDocument = true));
    await controlled(page);
    // Long enough for a second, spurious change of controller to have been acted on.
    await page.waitForTimeout(500);
    // Not a count of "load" events: Firefox on the Linux CI runner reports two for one document here,
    // with the page's own reload mark unset, which sent me after a reload that was not happening.
    const seen = await page.evaluate(() => ({
      sameDocument: (window as unknown as { firstDocument?: boolean }).firstDocument === true,
      reloadedForUpdate: sessionStorage.getItem("make-the-ferry:reloaded-for-update"),
    }));
    expect(seen).toEqual({ sameDocument: true, reloadedForUpdate: null });
    await expect(page.locator("#notices")).not.toContainText("new version");
    const cached = await page.evaluate(async () => {
      const [name] = (await caches.keys()).filter((n) => n.startsWith("make-the-ferry-shell-"));
      const keys = await (await caches.open(name!)).keys();
      return keys.map((r) => new URL(r.url).pathname.replace("/make-the-ferry/", "")).sort();
    });
    expect(cached.filter((path) => path.startsWith("data"))).toEqual([]);
    expect(cached).toEqual(expect.arrayContaining(["index.html", "manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png", "icons/icon-maskable-512.png", "icons/apple-touch-icon.png", "icons/icon.svg"]));
    expect(cached.filter((path) => /^assets\/(app|style|theme)\.[0-9a-f]{10}\.(js|css)$/.test(path))).toHaveLength(3);
    expect(cached).toHaveLength(10);
  });

  test("never answers for schedule data: with the worker in control, a changed schedule on the server is what the page gets", async ({ page, site }) => {
    await open(page, site);
    await controlled(page);
    await page.reload();
    await settled(page);
    const before = site.requests.filter((path) => path === "data/index.json").length;
    site.serve({ data: "b" });
    await page.reload();
    await settled(page);
    // The shell came from the worker's cache. The index did not: the server saw the request, and the page shows the new times.
    expect(site.requests.filter((path) => path === "data/index.json").length).toBe(before + 1);
    await expect(sailings(page).locator(".sailing-time").first()).toHaveText("14:20");
    const anywhere = await page.evaluate(async () => {
      const found: string[] = [];
      for (const name of (await caches.keys()).filter((n) => n.startsWith("make-the-ferry-shell-"))) {
        for (const request of await (await caches.open(name)).keys()) if (request.url.includes("/data/")) found.push(request.url);
      }
      return found;
    });
    expect(anywhere).toEqual([]);
  });

  test("offers a new version instead of swapping it in, and reloads into it when asked", async ({ page, site }) => {
    await open(page, site);
    await controlled(page);
    await expect(version(page)).toContainText(" a.");
    const [first] = await shellCaches(page);

    site.serve({ app: "b" });
    await checkForUpdate(page);
    const notice = page.locator("#notices .notice", { hasText: "A new version of this app is ready." });
    await expect(notice).toBeVisible();
    await expect(notice).toHaveAttribute("role", "status");
    // Still the old app, still working, until the person says otherwise.
    await expect(version(page)).toContainText(" a.");
    await expect(big(page)).toHaveText("13:15");
    expect(await shellCaches(page)).toHaveLength(2);

    await Promise.all([page.waitForEvent("load"), notice.getByRole("button", { name: "Reload" }).click()]);
    await settled(page);
    await expect(version(page)).toContainText(" b.");
    await expect(page.locator("#notices")).not.toContainText("new version");
    // The old shell is gone once the new worker is active.
    await expect.poll(() => shellCaches(page)).toHaveLength(1);
    expect((await shellCaches(page))[0]).not.toBe(first);
  });

  test("still offers the waiting version after a plain reload, which on its own does not apply it", async ({ page, site }) => {
    await open(page, site);
    await controlled(page);
    site.serve({ app: "b" });
    await checkForUpdate(page);
    await expect(page.locator("#notices")).toContainText("A new version of this app is ready.");
    await page.reload();
    await settled(page);
    await expect(version(page)).toContainText(" a.");
    await expect(page.locator("#notices")).toContainText("A new version of this app is ready.");
  });

  test("reloads a second open tab when the first one applies the update", async ({ page, site, context }) => {
    await open(page, site);
    await controlled(page);
    const other = await context.newPage();
    await other.clock.install({ time: new Date("2027-01-14T20:05:00Z") });
    await other.goto(site.url);
    await settled(other);
    await expect(version(other)).toContainText(" a.");

    site.serve({ app: "b" });
    await checkForUpdate(page);
    const reload = page.locator("#notices").getByRole("button", { name: "Reload" });
    await expect(reload).toBeVisible();
    await Promise.all([other.waitForEvent("load"), reload.click()]);
    await expect(version(other)).toContainText(" b.");
    await expect(version(page)).toContainText(" b.");
  });

  test("takes the new version on its own once every tab has been closed", async ({ page, site, context }) => {
    await open(page, site);
    await controlled(page);
    site.serve({ app: "b" });
    await checkForUpdate(page);
    await expect(page.locator("#notices")).toContainText("A new version of this app is ready.");
    await page.close();
    const next = await context.newPage();
    await next.clock.install({ time: new Date("2027-01-14T20:05:00Z") });
    await next.goto(site.url);
    await settled(next);
    await expect(version(next)).toContainText(" b.");
  });
});
