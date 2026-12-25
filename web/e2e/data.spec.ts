import { THURSDAY_1305, axe, big, confirm, controlled, expect, kicker, leaveBy, open, sailings, settled, test } from "./fixtures.js";

const again = (page: import("@playwright/test").Page) => page.getByRole("button", { name: "Check again now" });

test.describe("old, expired and unreachable schedules", () => {
  test("says loudly when the data is more than two days old, above whatever else it says", async ({ page, site }) => {
    await open(page, site, new Date("2027-01-17T20:05:00Z")); // three days and an hour after the build
    const warning = page.locator("#answer .warning");
    await expect(warning).toHaveAttribute("role", "alert");
    await expect(warning.locator(".warning-title")).toHaveText("This schedule is 3 days old");
    await expect(warning).toContainText("The data build has not succeeded in more than two days. The schedule may have changed since. Do not rely on this list.");
    await expect(big(page)).toHaveCount(0);
    await expect(kicker(page)).toHaveText("Not confirmed");
    await expect(page.locator("#sailings-note")).toContainText("This copy of the file is old or cannot be checked.");
    await expect(sailings(page).first()).toHaveClass(/old/);
    await expect(page.locator("#data-status")).toContainText("Data built Thu 14 Jan at 12:00, 3 days ago.");
    await expect(page.locator("#data-status")).toHaveClass(/stale/);
    await expect(page.locator("#announce")).toContainText("This schedule is 3 days old. Not confirmed. The schedule file expects a 14:00 sailing.");
    await axe(page);
    // A sailing the person checked themselves does not depend on how old the file is. The warning stays.
    await confirm(page).click();
    await leaveBy(page, "13:15");
    await expect(warning.locator(".warning-title")).toHaveText("This schedule is 3 days old");
    await expect(page.locator("#announce")).toHaveText("This schedule is 3 days old. Leave by 13:15 for the 14:00 sailing. That is in 9 min.");
  });

  test("is not loud at 47 hours", async ({ page, site }) => {
    await open(page, site, new Date("2027-01-16T18:00:00Z"));
    await expect(page.locator("#answer .warning")).toHaveCount(0);
    await leaveBy(page, /^\d\d:\d\d$/);
    await expect(page.locator("#data-status")).toContainText("47 h ago");
  });

  test("shows no times at all once the feed's last day has passed", async ({ page, site }) => {
    await open(page, site, new Date("2027-04-02T20:05:00Z"));
    await expect(page.locator("#answer .warning-title")).toHaveText("This schedule has run out");
    await expect(page.locator("#answer .warning")).toContainText("ends on Wed 31 Mar 2027. I have nothing honest to say about today. Check BC Ferries.");
    await expect(big(page)).toHaveCount(0);
    await expect(page.locator("#answer .demoted")).toHaveCount(0);
    await expect(sailings(page)).toHaveCount(0);
    await expect(page.locator("#sailings-note")).toHaveText("No times to show.");
    await axe(page);
  });

  test("covers the feed's last day to its last minute", async ({ page, site }) => {
    // 20:00 Pacific on 31 March 2027, built that morning.
    site.serve({ data: "a" });
    await page.clock.install({ time: new Date("2027-03-25T03:00:00Z") });
    await page.goto(site.url);
    await settled(page);
    await page.clock.setFixedTime(new Date("2027-04-01T03:00:00Z"));
    await page.clock.runFor(1100);
    await expect(page.locator("#date")).toHaveValue("2027-03-31");
    await expect(page.getByRole("button", { name: "Tomorrow", exact: true })).toBeDisabled();
    await expect(page.locator("#date")).toHaveAttribute("max", "2027-03-31");
  });

  test("calls out a device clock that is set before the data was built", async ({ page, site }) => {
    await open(page, site, new Date("2027-01-13T20:05:00Z"));
    await expect(page.locator("#answer .warning-title")).toHaveText("Your device's clock looks wrong");
    await expect(big(page)).toHaveCount(0);
    // Even for a sailing that was checked: the sum is right, the countdown would not be.
    await confirm(page).click();
    await expect(big(page)).toHaveCount(0);
    await expect(page.locator("#answer .demoted")).toContainText("By your device's clock: leave by");
  });

  test("with no network and nothing stored, says so instead of showing an empty page", async ({ page, site }) => {
    site.dataDown(true);
    await page.clock.install({ time: THURSDAY_1305 });
    await page.goto(site.url);
    await expect(page.locator("#answer .warning-title")).toHaveText("No schedule yet");
    await expect(big(page)).toHaveCount(0);
    site.dataDown(false);
    await page.evaluate(() => dispatchEvent(new Event("online")));
    await leaveBy(page, "13:15");
  });
});

test.describe("offline", () => {
  test("opens with no network after one visit, shows the stored schedule, and says it is offline", async ({ page, site, context }) => {
    await open(page, site);
    await controlled(page);
    await context.setOffline(true);
    await page.reload();
    await expect(page.locator("#data-status")).toContainText("Offline.");
    await expect(page.locator("#data-status")).toHaveText(
      "Offline. Published schedule for Thu 26 Nov 2026 to Wed 31 Mar 2027. Data built Thu 14 Jan at 12:00, 1 h 5 min ago.",
    );
    await expect(page.locator("#data-status")).toHaveClass(/offline/);
    await leaveBy(page, "13:15");
    await expect(sailings(page)).toHaveCount(6);
    await expect(page.locator("#data-facts")).toContainText("could not reach the site");
    // Every route is there, not only the one that was on screen.
    await page.locator("#from").selectOption("horseshoe-bay-vancouver");
    await page.locator("#to").selectOption("bowen-island-snug-cove");
    await leaveBy(page, /^\d\d:\d\d$/);
    await axe(page);

    await context.setOffline(false);
    await again(page).click();
    await expect(page.locator("#data-status")).not.toContainText("Offline.");
    await expect(page.locator("#data-facts")).toContainText("reached the site");
  });

  test("offline for three days is the loud case, worded for someone with no signal", async ({ page, site, context }) => {
    await open(page, site);
    await controlled(page);
    await context.setOffline(true);
    await page.clock.setFixedTime(new Date("2027-01-17T20:05:00Z"));
    await page.reload();
    await expect(page.locator("#answer .warning-title")).toHaveText("This schedule is 3 days old");
    await expect(page.locator("#answer .warning")).toContainText("You are offline and this copy has not been refreshed in more than two days.");
    await expect(big(page)).toHaveCount(0);
  });

  test("keeps the schedule it has when the site's data is broken, and marks it", async ({ page, site }) => {
    await open(page, site);
    site.dataDown(true);
    await again(page).click();
    await expect(page.locator("#data-status")).toContainText("Offline.");
    await leaveBy(page, "13:15");
    site.dataDown(false);
    await again(page).click();
    await expect(page.locator("#data-status")).not.toContainText("Offline.");
  });
});

test.describe("a new schedule", () => {
  test("replaces the old one without a reload, and is what the next offline start shows", async ({ page, site, context }) => {
    await open(page, site);
    await controlled(page);
    await expect(sailings(page).locator(".sailing-time").first()).toHaveText("14:00");
    await expect(page.locator("#data-facts")).toContainText("UTC: 26-Nov-2026 18:27");

    site.serve({ data: "b" }); // built 14:00 Pacific; every 14:00 sailing is now 14:20
    await page.clock.setFixedTime(new Date("2027-01-14T21:02:00Z"));
    await again(page).click();
    await expect(sailings(page).locator(".sailing-time").first()).toHaveText("14:20");
    await expect(page.locator("#data-facts")).toContainText("UTC: 24-Dec-2026 20:30");
    await expect(page.locator("#data-status")).toContainText("Data built Thu 14 Jan at 14:00, 2 min ago.");
    await leaveBy(page, "14:15"); // the 15:00, since the 14:20 needs you gone by 13:35

    // The stored copy is the new schedule, whole, and the old route files are gone.
    const stored = await page.evaluate(async () => {
      const cache = await caches.open("make-the-ferry-data-v1");
      const index = await (await cache.match("data/index.json"))!.json();
      const keys = (await cache.keys()).map((r) => new URL(r.url).pathname.split("/data/")[1]);
      return { build: index.build, version: index.source.feedVersion, keys: keys.sort(), listed: ["index.json", ...index.routes.map((r: { file: string }) => r.file)].sort() };
    });
    expect(stored.version).toBe("UTC: 24-Dec-2026 20:30");
    expect(stored.keys).toEqual(stored.listed);

    await context.setOffline(true);
    await page.reload();
    await expect(page.locator("#data-status")).toContainText("Offline.");
    await expect(sailings(page).locator(".sailing-time").first()).toHaveText("14:20");
  });

  test("is picked up on return to the tab, without anyone pressing anything", async ({ page, site }) => {
    await open(page, site);
    site.serve({ data: "b" });
    await page.clock.setFixedTime(new Date("2027-01-14T21:02:00Z"));
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expect(sailings(page).locator(".sailing-time").first()).toHaveText("14:20");
  });

  test("with the same sailings only moves the build time, and fetches no route file twice", async ({ page, site }) => {
    await open(page, site);
    const before = site.requests.filter((path) => path.startsWith("data/r/")).length;
    expect(before).toBe(8);
    await again(page).click();
    await expect(page.locator("#data-facts")).toContainText("reached the site");
    await again(page).click();
    await page.waitForTimeout(300);
    expect(site.requests.filter((path) => path.startsWith("data/r/")).length).toBe(before);
    expect(site.requests.filter((path) => path === "data/index.json").length).toBeGreaterThanOrEqual(3);
  });

  test("in a format this copy of the app cannot read is refused, and the app asks to be reloaded", async ({ page, site }) => {
    await open(page, site);
    site.serve({ data: "future" });
    await again(page).click();
    await expect(page.locator("#notices .notice.strong")).toContainText("a format this copy of the app cannot read. Reload to get the current app.");
    // The schedule it could read is still on screen, marked as not confirmed.
    await leaveBy(page, "13:15");
    await expect(page.locator("#data-status")).toContainText("Offline.");
    await expect(kicker(page)).toHaveText("Leave by");
  });
});
