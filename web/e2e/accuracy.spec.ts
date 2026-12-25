/**
 * What the page says about the schedule file, route by route, and the two
 * ways out of it: the operator's page for the route, and a time you type in.
 *
 * The record is src/accuracy.ts. docs/accuracy.md is how it was made.
 */
import { axe, big, confirm, expect, kicker, open, sailings, test } from "./fixtures.js";

const NO_TIME_TO_LEAVE = /leave (now, )?by \d\d:\d\d/i;

test.describe("the record for the route on show", () => {
  test("a route that matched on every day compared still gets no time to leave until it is checked", async ({ page, site }) => {
    await open(page, site);
    await page.locator("#from").selectOption("horseshoe-bay-vancouver");
    await page.locator("#to").selectOption("langdale-gibsons");
    await expect(page.locator("#record")).toHaveClass(/matched/);
    await expect(page.locator("#record")).toContainText("The same on all 82 days I compared, Christmas Day and New Year's Day included.");
    await expect(page.locator("#record a")).toHaveAttribute("href", "https://github.com/ACHultman/make-the-ferry/blob/main/docs/accuracy.md");
    await expect(page.locator("#check-link")).toHaveAttribute("href", "https://www.bcferries.com/routes-fares/schedules/seasonal/HSB-LNG");
    await expect(page.locator("#answer .check")).toContainText("Their schedule for this route. Pick the date there.");
    await expect(kicker(page)).toHaveText("Not confirmed");
    await expect(big(page)).toHaveCount(0);
    await expect(page.locator("main")).not.toContainText(NO_TIME_TO_LEAVE);
  });

  test("a route that was wrong only on holidays says which", async ({ page, site }) => {
    await open(page, site);
    await page.locator("#to").selectOption("duke-point");
    await expect(page.locator("#record")).toHaveClass(/wrong_on_holidays/);
    await expect(page.locator("#record")).toContainText("The same on ordinary days. Wrong from 25 to 28 December and on New Year's Day.");
    await expect(page.locator("#check-link")).toHaveAttribute("href", "https://www.bcferries.com/routes-fares/schedules/seasonal/TSA-DUK");
  });

  test("the link is for the route, whichever way you are going", async ({ page, site }) => {
    await open(page, site);
    await page.locator("#swap").click();
    await expect(page.locator("#from")).toHaveValue("victoria-swartz-bay");
    await expect(page.locator("#check-link")).toHaveAttribute("href", "https://www.bcferries.com/routes-fares/schedules/seasonal/TSA-SWB");
    await expect(page.locator("#record")).toContainText("Wrong on 119 of the 180 days");
  });

  test("a route nobody compared says so, and links to the operator's list of schedules instead of a guessed page", async ({ page, site }) => {
    await open(page, site);
    await page.locator("#from").selectOption("port-mcneill");
    await page.locator("#to").selectOption("alert-bay");
    await expect(page.locator("#record")).toHaveClass(/not_checked/);
    await expect(page.locator("#record")).toContainText("I have not compared this route with BC Ferries' site.");
    await expect(page.locator("#check-link")).toHaveAttribute("href", "https://www.bcferries.com/routes-fares/schedules");
    await expect(page.locator("#answer .check")).toContainText("Their list of schedules. Pick this route and the date there.");
    await expect(big(page)).toHaveCount(0);
  });

  test("a route the file lists one leg at a time gets the worst record", async ({ page, site }) => {
    await open(page, site);
    await page.locator("#to").selectOption("sturdies-bay-galiano-island");
    await expect(page.locator("#record")).toHaveClass(/wrong_on_ordinary_days/);
    await expect(page.locator("#record")).toContainText("The file lists the Southern Gulf Islands route one leg at a time");
  });

  test("a schedule file that has changed since the comparison is one nobody has checked", async ({ page, site }) => {
    await open(page, site);
    await expect(page.locator("#record")).toContainText("Wrong on 119 of the 180 days");
    site.serve({ data: "b" }); // a later feed version
    await page.clock.setFixedTime(new Date("2027-01-14T21:02:00Z"));
    await page.getByRole("button", { name: "Check again now" }).click();
    await expect(page.locator("#record")).toHaveClass(/not_checked/);
    await expect(page.locator("#record")).toContainText("The file in use now is a different one, or that timetable has ended. Nobody has checked this one.");
    await expect(page.locator("#record")).not.toContainText("119");
    // The operator's page for the route has not moved.
    await expect(page.locator("#check-link")).toHaveAttribute("href", "https://www.bcferries.com/routes-fares/schedules/seasonal/TSA-SWB");
    await expect(big(page)).toHaveCount(0);
    await axe(page);
  });

  test("explains itself further down the page, with the comparison one tap away", async ({ page, site }) => {
    await open(page, site);
    await page.locator("#standing a").click();
    const section = page.locator("section[aria-labelledby='accuracy-title']");
    await expect(section).toBeInViewport();
    await expect(section).toContainText("Not far enough to leave the house on.");
    await expect(section).toContainText("wrong on 119 of the 180 days I compared");
    await expect(section.getByRole("link", { name: "The whole comparison, route by route" })).toHaveAttribute("href", "https://github.com/ACHultman/make-the-ferry/blob/main/docs/accuracy.md");
  });
});

test.describe("a time BC Ferries shows and the file does not", () => {
  test("can be typed in, and gets the same sum", async ({ page, site }) => {
    await open(page, site);
    await page.locator("#other-open").click();
    await expect(page.locator("#other-form label")).toHaveText("Departure time on BC Ferries’ page for Thu 14 Jan");
    await page.locator("#other-time").fill("16:00");
    await page.getByRole("button", { name: "Use this time" }).click();
    // 16:00, minus 5, 30 and 10.
    await expect(kicker(page)).toHaveText("Leave by");
    await expect(big(page)).toHaveText("15:15");
    await expect(page.locator("#answer")).toContainText("To make the 16:00 sailing from Vancouver (Tsawwassen), which you checked with BC Ferries. The schedule file does not list it, so there is no arrival time here.");
    await expect(sailings(page).locator(".sailing-time")).toHaveText(["14:00", "15:00", "16:00", "17:00", "18:00", "19:00", "21:00"]);
    await expect(sailings(page).nth(2)).toContainText("the time you read on BC Ferries’ page. Not in the schedule file");
    await expect(sailings(page).nth(2)).toContainText("confirmed, leave by 15:15");
    await expect(sailings(page).nth(2)).toHaveAttribute("aria-pressed", "true");
    await axe(page);

    // It survives a reload, as the sailing the page is about.
    await page.reload();
    await expect(big(page)).toHaveText("15:15");

    // Taking it back removes it from the list: the file never had it.
    await page.locator("#unconfirm").click();
    await expect(sailings(page).locator(".sailing-time")).toHaveText(["14:00", "15:00", "17:00", "18:00", "19:00", "21:00"]);
    await expect(kicker(page)).toHaveText("Not confirmed");
    expect(await page.evaluate(() => localStorage.getItem("make-the-ferry:confirmed:v1"))).toBeNull();
  });

  test("a time the file does list is confirmed, not added twice", async ({ page, site }) => {
    await open(page, site);
    await page.locator("#other-open").click();
    await page.locator("#other-time").fill("17:00");
    await page.getByRole("button", { name: "Use this time" }).click();
    await expect(big(page)).toHaveText("16:15");
    await expect(sailings(page)).toHaveCount(6);
    await expect(sailings(page).nth(2)).toContainText("arrives 18:35");
  });

  test("refuses a time that has passed, and can be cancelled", async ({ page, site }) => {
    await open(page, site);
    await page.locator("#other-open").click();
    await page.locator("#other-time").fill("09:00");
    await page.getByRole("button", { name: "Use this time" }).click();
    await expect(page.locator("#other-error")).toHaveText("That time has already passed. Pick a later day below if it is for another date.");
    await expect(page.locator("#other-time")).toHaveValue("09:00");
    await expect(big(page)).toHaveCount(0);
    await axe(page);
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.locator("#other-form")).toHaveCount(0);
    await expect(page.locator("#other-open")).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem("make-the-ferry:confirmed:v1"))).toBeNull();
  });

  test("is for the day on show", async ({ page, site }) => {
    await open(page, site);
    await page.getByRole("button", { name: "Tomorrow", exact: true }).click();
    await page.locator("#other-open").click();
    await expect(page.locator("#other-form label")).toHaveText("Departure time on BC Ferries’ page for Fri 15 Jan");
    await page.locator("#other-time").fill("08:00");
    await page.getByRole("button", { name: "Use this time" }).click();
    await expect(kicker(page)).toHaveText("Leave by · tomorrow");
    await expect(big(page)).toHaveText("07:15");
  });
});

test("the expired schedule sends you to the operator, and offers nothing else", async ({ page, site }) => {
  await open(page, site, new Date("2027-04-02T20:05:00Z"));
  await expect(page.locator("#answer .warning").getByRole("link", { name: "Schedules at bcferries.com" })).toHaveAttribute("href", "https://www.bcferries.com/routes-fares/schedules");
  await expect(confirm(page)).toHaveCount(0);
});
