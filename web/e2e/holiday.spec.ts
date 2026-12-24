/**
 * The feed carries no holiday changes, and on 24 December 2026 it was wrong
 * about the busiest route. Near a holiday the page has to say so in place of
 * the big number, and go back to normal on an ordinary day.
 */
import { expect, open, test } from "./fixtures.js";

test.describe("the week of Christmas", () => {
  test.use({ variant: "holiday" });

  test("warns in place of the answer, and links to the operator's schedules", async ({ page, site }) => {
    await open(page, site, new Date("2026-12-24T20:05:00Z")); // 13:05 on Thursday 24 December
    const warning = page.locator("#answer .warning");
    await expect(warning.locator(".warning-title")).toHaveText("Holiday week: these may not be the real times");
    await expect(warning).toContainText("It is close to Christmas Day.");
    await expect(warning.getByRole("link", { name: "Schedules at bcferries.com" })).toHaveAttribute("href", "https://www.bcferries.com/routes-fares/schedules");
    await expect(page.locator("#answer .big")).toHaveCount(0);
    await expect(page.locator("#answer .demoted")).toHaveText("If the ordinary timetable is running: leave by 13:15 for the 14:00 sailing.");
    await expect(page.locator("#sailings-note")).toContainText("These are the ordinary weekly times.");
    await expect(page.locator("#data-status")).toHaveClass(/holiday/);
    await expect(page.locator("#holiday-note")).toBeVisible();
  });

  test("still warns when the day picked is the holiday, weeks ahead", async ({ page, site }) => {
    await open(page, site, new Date("2026-12-24T20:05:00Z"));
    await page.locator("#date").fill("2027-02-15"); // Family Day
    await expect(page.locator("#answer .warning")).toContainText("It is close to Family Day.");
  });

  test("an ordinary day picked from inside a holiday week is not warned about", async ({ page, site }) => {
    await open(page, site, new Date("2026-12-24T20:05:00Z"));
    await page.locator("#date").fill("2027-01-14");
    // The list is for 14 January and the headline is that day's first sailing: nothing near a holiday is on show.
    await expect(page.locator("#answer .warning")).toHaveCount(0);
    await expect(page.locator("#answer .big")).toBeVisible();
  });
});

test("an ordinary Thursday in January has no holiday warning", async ({ page, site }) => {
  await open(page, site);
  await expect(page.locator("#answer .warning")).toHaveCount(0);
  await expect(page.locator("#answer .big")).toHaveText("13:15");
});

test("a holiday picked from an ordinary day brings the warning", async ({ page, site }) => {
  await open(page, site);
  await page.locator("#date").fill("2027-03-26"); // Good Friday
  await expect(page.locator("#answer .warning")).toContainText("It is close to Good Friday.");
  await page.getByRole("button", { name: "Today", exact: true }).click();
  await expect(page.locator("#answer .warning")).toHaveCount(0);
});
