/**
 * Public holidays are where the schedule file is worst: on Christmas Day 2026
 * it was wrong on nine of the twelve routes compared. The page says so on a
 * public holiday and inside the holiday timetables BC Ferries had published
 * when the comparison was made, and nowhere else. The week either side of a
 * holiday that 0.2.1 guessed at is gone.
 */
import { big, confirm, expect, open, test } from "./fixtures.js";

const warning = (page: import("@playwright/test").Page) => page.locator("#answer .warning");

test.describe("the week of Christmas", () => {
  test.use({ variant: "holiday" });

  test("warns above the answer, inside the operator's holiday timetable", async ({ page, site }) => {
    await open(page, site, new Date("2026-12-24T20:05:00Z")); // 13:05 on Thursday 24 December
    await expect(warning(page).locator(".warning-title")).toHaveText("Holiday timetable: this list is probably wrong");
    await expect(warning(page)).toContainText("BC Ferries runs a separate timetable from Thu 17 Dec to Wed 30 Dec, around Christmas Day.");
    await expect(warning(page)).toHaveAttribute("role", "alert");
    await expect(big(page)).toHaveCount(0);
    await expect(page.locator("#check-link")).toHaveAttribute("href", "https://www.bcferries.com/routes-fares/schedules/seasonal/TSA-SWB");
    await expect(page.locator("#announce")).toContainText("Holiday timetable: this list is probably wrong. Not confirmed.");
    // The list is the file's 14:00, 15:00, 17:00, 18:00. BC Ferries ran no 18:00 that day. Nothing here says leave for it.
    await expect(page.locator("main")).not.toContainText(/leave (now, )?by \d\d:\d\d/i);
  });

  test("still does the sum for a sailing you checked, and keeps the warning over the list", async ({ page, site }) => {
    await open(page, site, new Date("2026-12-24T20:05:00Z"));
    await confirm(page).click();
    await expect(big(page)).toHaveText("13:15");
    await expect(warning(page).locator(".warning-title")).toHaveText("Holiday timetable: this list is probably wrong");
  });

  test("names the public holiday when the day picked is one, weeks ahead", async ({ page, site }) => {
    await open(page, site, new Date("2026-12-24T20:05:00Z"));
    await page.locator("#date").fill("2027-02-15"); // Family Day
    await expect(warning(page).locator(".warning-title")).toHaveText("Public holiday: this list is probably wrong");
    await expect(warning(page)).toContainText("Mon 15 Feb is Family Day. On Christmas Day and New Year's Day the schedule file I read was wrong on 9 of the 12 routes I compared");
    await page.locator("#date").fill("2027-01-01");
    await expect(warning(page)).toContainText("Fri 1 Jan is New Year's Day.");
  });

  test("an ordinary day picked from inside a holiday timetable is not warned about", async ({ page, site }) => {
    await open(page, site, new Date("2026-12-24T20:05:00Z"));
    await page.locator("#date").fill("2027-01-14");
    await expect(warning(page)).toHaveCount(0);
    // Nor are the days the old rule guessed at: three after New Year's Day, two after Family Day's timetable ends.
    await page.locator("#date").fill("2027-01-04");
    await expect(warning(page)).toHaveCount(0);
    await page.locator("#date").fill("2027-02-18");
    await expect(warning(page)).toHaveCount(0);
    await page.locator("#date").fill("2027-02-16");
    await expect(warning(page)).toContainText("BC Ferries runs a separate timetable from Thu 11 Feb to Tue 16 Feb, around Family Day.");
  });
});

test("an ordinary Thursday in January has no holiday warning", async ({ page, site }) => {
  await open(page, site);
  await expect(warning(page)).toHaveCount(0);
});

test("a holiday picked from an ordinary day brings the warning", async ({ page, site }) => {
  await open(page, site);
  await page.locator("#date").fill("2027-03-26"); // Good Friday
  await expect(warning(page)).toContainText("Fri 26 Mar is Good Friday.");
  await page.getByRole("button", { name: "Today", exact: true }).click();
  await expect(warning(page)).toHaveCount(0);
});
