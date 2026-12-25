import { axe, big, expect, kicker, leaveBy, open, sailings, test } from "./fixtures.js";

const elsewhere = ["Asia/Tokyo", "Pacific/Honolulu", "Europe/London", "America/St_Johns", "Australia/Lord_Howe", "America/Los_Angeles"];

for (const zone of elsewhere) {
  test.describe(`on a device set to ${zone}`, () => {
    test.use({ timezoneId: zone });

    test("shows the same Pacific times as a device in Vancouver, and says whose time it is", async ({ page, site }) => {
      await open(page, site);
      await leaveBy(page, "13:15");
      await expect(big(page).locator("time")).toHaveAttribute("datetime", "2027-01-14T13:15:00-07:00");
      await expect(page.locator("#count")).toHaveText(/^9 min \d\d s$/);
      await expect(sailings(page).locator(".sailing-time")).toHaveText(["14:00", "15:00", "17:00", "18:00", "19:00", "21:00"]);
      await expect(page.locator("#date")).toHaveValue("2027-01-14");
      await expect(page.locator("#data-status")).toContainText("Data built Thu 14 Jan at 12:00, 1 h 5 min ago.");
      await expect(page.locator("#zone-notice")).toContainText(`Times here are Pacific time, as in Vancouver. Your device is set to ${zone}`);
      await axe(page);
    });

    test("takes today, tomorrow and a picked date as Vancouver's days", async ({ page, site }) => {
      // 23:30 on the 14th in Vancouver. Already the 25th in Tokyo, London and St. John's.
      await open(page, site, new Date("2027-01-15T06:30:00Z"));
      await expect(page.locator("#date")).toHaveValue("2027-01-14");
      await leaveBy(page, "06:15");
      await expect(kicker(page)).toHaveText("Leave by · tomorrow");
      await page.getByRole("button", { name: "Tomorrow", exact: true }).click();
      await expect(page.locator("#date")).toHaveValue("2027-01-15");
      await expect(sailings(page).locator(".sailing-time").first()).toHaveText("07:00");
      await page.locator("#date").fill("2027-01-25");
      await expect(page.locator("#sailings-note")).toContainText("Mon 25 Jan");
      await leaveBy(page, "06:15");
      await expect(sailings(page).first()).toContainText("confirmed, leave by 06:15 Mon 25 Jan");
    });
  });
}

test("a device in Vancouver gets no note about time zones, unless its time zone rules predate 2026", async ({ page, site }) => {
  await open(page, site);
  // British Columbia has been on UTC-7 all year since March 2026. A browser built on older rules puts January at UTC-8.
  const current = await page.evaluate(() => new Date().getTimezoneOffset() === 420);
  if (current) {
    await expect(page.locator("#zone-notice")).toHaveCount(0);
  } else {
    await expect(page.locator("#zone-notice")).toContainText("Your device is set to America/Vancouver but its clock is 1 hour behind Vancouver");
  }
  // Either way the times on the page are Vancouver's.
  await leaveBy(page, "13:15");
  await expect(big(page).locator("time")).toHaveAttribute("datetime", "2027-01-14T13:15:00-07:00");
});

test.describe("on the days Vancouver's clocks changed, with the invented feed", () => {
  const route = async (page: import("@playwright/test").Page) => {
    await page.locator("#from").selectOption("alder-bay");
    await page.locator("#to").selectOption("cedar-cove-north");
    await page.locator("#cutoff-details summary").click();
    await page.locator("#cutoff").fill("20");
  };

  for (const zone of ["America/Vancouver", "Asia/Tokyo", "Europe/London"]) {
    test.describe(`device in ${zone}`, () => {
      test.use({ timezoneId: zone });

      test.describe("in March 2025", () => {
        test.use({ variant: "dst-2025-03" });
      test("spring forward, 9 March 2025: the 15:00 is at 15:00 and the countdown skips the missing hour", async ({ page, site }) => {
        await open(page, site, new Date("2025-03-09T09:00:00Z")); // 01:00 PST
        await route(page);
        // 15:00 PDT is 22:00 UTC. Minus 20, 30 and 10 minutes: 14:00 PDT, 21:00 UTC, twelve real hours away.
        await leaveBy(page, "14:00");
        await expect(big(page).locator("time")).toHaveAttribute("datetime", "2025-03-09T14:00:00-07:00");
        await expect(page.locator("#count")).toHaveText(/^11 h 59 min \d\d s$/);
        await expect(sailings(page).locator(".sailing-time")).toHaveText(["15:00"]);
      });

      });

      test.describe("in November 2025", () => {
        test.use({ variant: "dst-2025-11" });
      test("fall back, 2 November 2025: the 15:00 is at 15:00 and the countdown includes the repeated hour", async ({ page, site }) => {
        await open(page, site, new Date("2025-11-02T08:00:00Z")); // 01:00 PDT, the first one
        await route(page);
        // 15:00 PST is 23:00 UTC. Leave by 14:00 PST, 22:00 UTC, fourteen real hours away.
        await leaveBy(page, "14:00");
        await expect(big(page).locator("time")).toHaveAttribute("datetime", "2025-11-02T14:00:00-08:00");
        await expect(page.locator("#count")).toHaveText(/^13 h 59 min \d\d s$/);
      });

      });

      test.describe("in November 2026", () => {
        test.use({ variant: "dst-2026-11" });
      test("1 November 2026, the first fall that did not fall back: still UTC-7", async ({ page, site }) => {
        await open(page, site, new Date("2026-11-01T08:00:00Z")); // 01:00
        await route(page);
        await leaveBy(page, "14:00");
        await expect(big(page).locator("time")).toHaveAttribute("datetime", "2026-11-01T14:00:00-07:00");
        await expect(page.locator("#count")).toHaveText(/^12 h 59 min \d\d s$/);
        await expect(page.locator("#date")).toHaveValue("2026-11-01");
      });

      });

      test.describe("the night before", () => {
        test.use({ variant: "dst-2025-03" });
      test("the evening before a clock change, asking about tomorrow", async ({ page, site }) => {
        await open(page, site, new Date("2025-03-09T07:30:00Z")); // 23:30 PST on Saturday the 8th
        await route(page);
        await expect(page.locator("#date")).toHaveValue("2025-03-08");
        await page.getByRole("button", { name: "Tomorrow", exact: true }).click();
        await expect(page.locator("#date")).toHaveValue("2025-03-09");
        await expect(sailings(page).locator(".sailing-time")).toHaveText(["15:00"]);
        await leaveBy(page, "14:00");
        await expect(sailings(page).first()).toContainText("confirmed, leave by 14:00 tomorrow");
        await expect(big(page).locator("time")).toHaveAttribute("datetime", "2025-03-09T14:00:00-07:00");
      });
      });
    });
  }
});
