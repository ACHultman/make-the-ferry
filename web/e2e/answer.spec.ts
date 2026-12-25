import { THURSDAY_1305, axe, big, confirm, expect, kicker, leaveBy, open, sailings, settled, test } from "./fixtures.js";

test.describe("the answer", () => {
  test("opens on Tsawwassen to Swartz Bay with what the file expects, and no time to leave", async ({ page, site }) => {
    await open(page, site);
    await expect(page.locator("#from")).toHaveValue("vancouver-tsawwassen");
    await expect(page.locator("#to")).toHaveValue("victoria-swartz-bay");
    await expect(kicker(page)).toHaveText("Not confirmed");
    await expect(big(page)).toHaveCount(0);
    await expect(page.locator("#answer .expected")).toHaveText("The schedule file expects a 14:00 sailing from Vancouver (Tsawwassen).");
    await expect(page.locator("#record")).toContainText("Compared with BC Ferries' site on 2026-12-24. Wrong on 119 of the 180 days I compared, ordinary weeks included.");
    await expect(page.locator("#record")).toHaveClass(/wrong_on_ordinary_days/);
    // 5-minute drive-up cutoff, 30 travel, 10 buffer. How long before, and not when.
    await expect(page.locator("#lead")).toHaveText("Leave 45 min before the sailing you confirm.");
    await expect(page.locator("#check-link")).toHaveText("Check this sailing with BC Ferries");
    await expect(page.locator("#check-link")).toHaveAttribute("href", "https://www.bcferries.com/routes-fares/schedules/seasonal/TSA-SWB");
    await expect(confirm(page)).toHaveText("I checked. The 14:00 is sailing");
    await expect(sailings(page).locator(".sailing-time")).toHaveText(["14:00", "15:00", "17:00", "18:00", "19:00", "21:00"]);
    await expect(sailings(page).first()).toContainText("expected, not checked");
    await expect(sailings(page).first()).toContainText("next, if it runs");
    await expect(page.locator("#sailings-note")).toContainText("From the schedule file: expected, not confirmed.");
    // Nowhere on the page is there a time to leave: not in the answer, the list, or what a screen reader is told.
    await expect(page.locator("main")).not.toContainText(/leave (now, )?by \d\d:\d\d/i);
    await expect(page.locator("main")).not.toContainText("13:15");
    await expect(page.locator("#count")).toHaveCount(0);
    await expect(page.locator("#announce")).toHaveText(
      "Not confirmed. The schedule file expects a 14:00 sailing. Check it with BC Ferries. You need to leave 45 min before the sailing you confirm.",
    );
    await expect(page.locator("#standing")).toHaveText("Sailing times here are expected, not confirmed. Why, and what to do.");
    await expect(page.locator("#data-status")).toHaveText(
      "Published schedule for Thu 26 Nov 2026 to Wed 31 Mar 2027. Data built Thu 14 Jan at 12:00, 1 h 5 min ago.",
    );
    expect(await page.evaluate(() => Object.keys(localStorage))).toEqual([]);
    await axe(page);
  });

  test("gives the time to leave once you say you have checked the sailing, keeps the link beside it, and can be undone", async ({ page, site }) => {
    await open(page, site);
    await confirm(page).click();
    // 14:00, minus the 5-minute drive-up cutoff, minus 30 travel, minus 10 buffer.
    await expect(kicker(page)).toHaveText("Leave by");
    await leaveBy(page, "13:15");
    await expect(big(page).locator("time")).toHaveAttribute("datetime", "2027-01-14T13:15:00-07:00");
    await expect(page.locator("#answer")).toBeFocused();
    await expect(page.locator("#answer")).toContainText(
      "To make the 14:00 sailing from Vancouver (Tsawwassen), which you checked with BC Ferries. The schedule file expects it at Victoria (Swartz Bay) at 15:35.",
    );
    await expect(page.locator("#answer .working")).toHaveText("14:00 sailing, minus 5 min check-in cutoff, minus 30 min travel, minus 10 min buffer.");
    await expect(page.locator("#answer .caveat")).toHaveText("Making the cutoff without a booking gets you into the line-up. It does not get you onto the boat.");
    await expect(page.locator("#count")).toHaveText(/^9 min \d\d s$/);
    await expect(page.locator("#check-link")).toHaveText("Check this sailing with BC Ferries again");
    await expect(page.locator("#check-link")).toHaveAttribute("href", "https://www.bcferries.com/routes-fares/schedules/seasonal/TSA-SWB");
    await expect(sailings(page).first()).toContainText("confirmed, leave by 13:15");
    await expect(sailings(page).first()).toContainText("next you can make");
    // Only the one that was checked. The rest of the list is as it was.
    await expect(sailings(page).nth(1)).toContainText("expected, not checked");
    await expect(sailings(page).nth(1)).not.toContainText("leave by");
    await axe(page);

    // It is remembered in this browser, under its own key, and nowhere else.
    expect(await page.evaluate(() => Object.keys(localStorage))).toEqual(["make-the-ferry:confirmed:v1"]);
    expect(await page.evaluate(() => localStorage.getItem("make-the-ferry:confirmed:v1"))).toBe(
      JSON.stringify([{ from: "vancouver-tsawwassen", to: "victoria-swartz-bay", at: Date.parse("2027-01-14T14:00:00-07:00") }]),
    );
    await page.reload();
    await settled(page);
    await leaveBy(page, "13:15");
    // The other direction was not checked.
    await page.locator("#swap").click();
    await expect(kicker(page)).toHaveText("Not confirmed");
    await page.locator("#swap").click();
    await leaveBy(page, "13:15");

    await page.locator("#unconfirm").click();
    await expect(kicker(page)).toHaveText("Not confirmed");
    await expect(big(page)).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem("make-the-ferry:confirmed:v1"))).toBeNull();
  });

  test("counts down, says leave now inside five minutes, then moves on when it is too late", async ({ page, site }) => {
    await open(page, site);
    await confirm(page).click();
    const first = await page.locator("#count").textContent();
    await page.clock.runFor(2000);
    await expect(page.locator("#count")).not.toHaveText(first ?? "");

    await page.clock.setFixedTime(new Date("2027-01-14T20:10:30Z")); // 13:10:30, four and a half minutes left
    await page.clock.runFor(1100);
    await expect(kicker(page)).toHaveText("Leave now");
    await leaveBy(page, "13:15");
    await expect(page.locator("#answer .count")).toHaveText("4 min 30 s to spare");
    await expect(page.locator("#announce")).toHaveText("Leave now for the 14:00 sailing. Leave by 13:15.");

    await page.clock.setFixedTime(new Date("2027-01-14T20:15:01Z")); // 13:15:01
    await page.clock.runFor(1100);
    // The 14:00 can no longer be made. The page moves on to the 15:00, which nobody has checked.
    await expect(kicker(page)).toHaveText("Not confirmed");
    await expect(big(page)).toHaveCount(0);
    await expect(sailings(page).first()).toContainText("confirmed, too late to make");
    await expect(sailings(page).nth(1)).toContainText("next, if it runs");
    await expect(page.locator("#announce")).toContainText("Not confirmed. The schedule file expects a 15:00 sailing.");
    await confirm(page).click();
    await expect(kicker(page)).toHaveText("Leave by");
    await leaveBy(page, "14:15");
    await expect(sailings(page).nth(1)).toContainText("next you can make");
    await expect(page.locator("#announce")).toHaveText("Leave by 14:15 for the 15:00 sailing. That is in 59 min.");

    await page.clock.setFixedTime(new Date("2027-01-14T21:00:01Z")); // the 14:00 has left
    await page.clock.runFor(1100);
    await expect(sailings(page).locator(".sailing-time")).toHaveText(["15:00", "17:00", "18:00", "19:00", "21:00"]);
  });

  test("works the answer back from travel time, buffer, how you travel and whether you have a reservation", async ({ page, site }) => {
    await open(page, site);
    await page.locator("#travel-more").click();
    await page.locator("#travel-more").click();
    await expect(page.locator("#travel")).toHaveValue("40");
    await leaveBy(page, "14:05"); // the 14:00 is out of reach now; this is for the 15:00

    await page.getByLabel("I have a reservation").check();
    // With a booking at Tsawwassen for Swartz Bay: closes 30 before, opens 60 before.
    await leaveBy(page, "13:40");
    await expect(page.locator("#answer")).toContainText("Not before 13:20, or you arrive before check-in opens.");
    await expect(page.locator("#answer .caveat")).toHaveCount(0);
    await expect(page.locator("#answer .working")).toHaveText("15:00 sailing, minus 30 min check-in cutoff, minus 40 min travel, minus 10 min buffer.");

    await page.getByLabel("I have a reservation").uncheck();
    await page.getByRole("radio", { name: "On foot" }).check();
    await expect(page.locator("#answer .working")).toContainText("minus 10 min check-in cutoff");
    await leaveBy(page, "14:00");

    await page.locator("#buffer").fill("25");
    await leaveBy(page, "13:45");
    await page.locator("#buffer-less").click();
    await expect(page.locator("#buffer")).toHaveValue("20");
    await leaveBy(page, "13:50");

    await page.locator("#cutoff-details summary").click();
    await expect(page.locator("#cutoff-text")).toContainText("Ticket sales and check-in for foot passengers at Vancouver (Tsawwassen) close 10 minutes before the scheduled departure.");
    await expect(page.locator("#cutoff-text")).toContainText("Read from BC Ferries’ site on 2026-12-24. Not live.");
    await expect(page.locator("#cutoff-text a")).toHaveAttribute("href", "https://www.bcferries.com/routes-fares/schedules/seasonal/TSA-SWB");
    await page.locator("#cutoff").fill("45");
    await expect(page.locator("#answer .working")).toContainText("minus 45 min check-in cutoff");
    await expect(page.locator("#cutoff-text")).toHaveText("Using the 45-minute cutoff you supplied.");
    await page.locator("#cutoff").fill("");
    await expect(page.locator("#answer .working")).toContainText("minus 10 min check-in cutoff");
    await axe(page);
  });

  test("remembers the route, the settings, favourites and saved travel times across a reload", async ({ page, site }) => {
    await open(page, site);
    await page.locator("#from").selectOption("horseshoe-bay-vancouver");
    await page.locator("#to").selectOption("langdale-gibsons");
    await page.locator("#travel").fill("25");
    await page.locator("#favourite").click();
    await expect(page.locator("#favourite")).toHaveAttribute("aria-pressed", "true");

    await page.getByRole("button", { name: "Save this travel time" }).click();
    await page.getByLabel(/Name for this travel time/).fill("from home");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.locator("#presets")).toContainText("from home: 25 min");

    await page.locator("#swap").click();
    await expect(page.locator("#from")).toHaveValue("langdale-gibsons");
    await page.locator("#travel").fill("5");
    await page.getByRole("radio", { name: "On foot" }).check();

    await page.reload();
    await settled(page);
    await expect(page.locator("#from")).toHaveValue("langdale-gibsons");
    await expect(page.locator("#to")).toHaveValue("horseshoe-bay-vancouver");
    await expect(page.locator("#travel")).toHaveValue("5");
    await expect(page.locator('input[name="mode"][value="foot"]')).toBeChecked();

    // The favourite is a one-tap way back, and the saved travel time one tap more.
    await page.locator("#favourites").getByRole("button", { name: /Horseshoe Bay.*Langdale/ }).click();
    await expect(page.locator("#from")).toHaveValue("horseshoe-bay-vancouver");
    await page.getByRole("button", { name: "from home: 25 min" }).click();
    await expect(page.locator("#travel")).toHaveValue("25");
    await expect(page.getByRole("button", { name: "from home: 25 min" })).toHaveAttribute("aria-pressed", "true");

    await page.getByRole("button", { name: "Remove the saved travel time “from home”" }).click();
    await expect(page.locator("#presets")).toBeHidden();
    await page.locator("#favourite").click();
    await expect(page.locator("#favourites")).toBeHidden();
    expect(await page.evaluate(() => Object.keys(localStorage))).toEqual(["make-the-ferry:v1"]);
  });

  test("shows tomorrow, and any date the feed covers, and nothing it does not", async ({ page, site }) => {
    await open(page, site);
    await page.getByRole("button", { name: "Tomorrow", exact: true }).click();
    await expect(page.locator("#date")).toHaveValue("2027-01-15");
    await expect(page.locator("#sailings-note")).toContainText("tomorrow (Fri 15 Jan). The whole day.");
    await expect(sailings(page).locator(".sailing-time").first()).toHaveText("07:00");
    // Asked about tomorrow, the big type is tomorrow's first sailing, as the server's leave_by answers with a date.
    await leaveBy(page, "06:15");
    await expect(kicker(page)).toHaveText("Leave by · tomorrow");

    await page.locator("#date").fill("2027-02-01");
    await expect(page.locator("#sailings-note")).toContainText("Mon 1 Feb");
    await expect(sailings(page).first()).toContainText("expected, not checked");
    await leaveBy(page, "06:15");
    await expect(sailings(page).first()).toContainText("confirmed, leave by 06:15 Mon 1 Feb");
    await expect(page.getByRole("button", { name: "Tomorrow", exact: true })).toHaveAttribute("aria-pressed", "false");
    await expect(page.locator("#date")).toHaveAttribute("min", "2027-01-14");
    await expect(page.locator("#date")).toHaveAttribute("max", "2027-03-31");

    await page.locator("#date").fill("2027-04-02");
    await expect(page.locator("#answer .warning")).toContainText("Outside the published schedule");
    await expect(page.locator("#answer .warning")).toContainText("covers Thu 26 Nov 2026 to Wed 31 Mar 2027. Fri 2 Apr is outside that");
    await expect(big(page)).toHaveCount(0);
    await expect(sailings(page)).toHaveCount(0);

    await page.getByRole("button", { name: "Today", exact: true }).click();
    await leaveBy(page, "13:15");
  });

  test("lets you aim for a particular sailing, including one you have already missed", async ({ page, site }) => {
    await open(page, site, new Date("2027-01-14T20:20:00Z")); // 13:20: too late for the 14:00
    await leaveBy(page, "14:15");
    await sailings(page).nth(3).click();
    await leaveBy(page, "17:15");
    await expect(sailings(page).nth(3)).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("#answer")).toContainText("To make the 18:00 sailing");

    await sailings(page).first().click();
    await expect(kicker(page)).toHaveText("Not confirmed");
    await expect(page.locator("#answer .expected")).toHaveText("The schedule file expects a 14:00 sailing from Vancouver (Tsawwassen). If it runs as listed, it is too late to make.");
    await confirm(page).click();
    await expect(kicker(page)).toHaveText("Too late for the 14:00 sailing");
    await expect(page.locator("#answer .count")).toHaveText(/You needed to leave by then\. That was 5 min \d\d s ago\./);
    await axe(page);
    await page.getByRole("button", { name: "Show the next sailing I can make instead" }).click();
    await leaveBy(page, "14:15");
    await expect(page.locator("#answer")).toBeFocused();
  });

  test("says a reservation is required where BC Ferries sells no drive-up fare", async ({ page, site }) => {
    await open(page, site);
    await page.locator("#from").selectOption("horseshoe-bay-vancouver");
    await page.locator("#to").selectOption("departure-bay-nanaimo");
    await expect(kicker(page)).toHaveText("A reservation is required");
    await expect(page.locator("#answer")).toContainText("Vehicles from Horseshoe Bay to Departure Bay must be booked and paid in advance.");
    await expect(big(page)).toHaveCount(0);
    await expect(sailings(page).first()).toContainText("reservation required");
    await page.getByLabel("I have a reservation").check();
    await leaveBy(page, /^\d\d:\d\d$/);
    await expect(kicker(page)).toHaveText("Leave by");
  });

  test("names the next day when nothing more sails today", async ({ page, site }) => {
    await open(page, site, new Date("2027-01-15T06:30:00Z")); // 23:30 on the 14th in Vancouver
    await expect(page.locator("#date")).toHaveValue("2027-01-14");
    await expect(page.locator("#sailings-note")).toContainText("The schedule file lists nothing more today. That does not mean nothing sails.");
    await expect(page.locator("#answer .expected")).toHaveText("The schedule file expects a 07:00 tomorrow sailing from Vancouver (Tsawwassen).");
    await leaveBy(page, "06:15");
    await expect(kicker(page)).toHaveText("Leave by · tomorrow");
    await expect(page.locator("#answer")).toContainText("To make the 07:00 tomorrow sailing");
  });

  test("can be driven from the keyboard alone", async ({ page, site, browserName }, testInfo) => {
    test.skip(browserName === "webkit", "Safari only tabs to form fields unless a system setting is changed, and Playwright cannot change it.");
    test.skip(testInfo.project.name.includes("phone"), "A keyboard test. Run at desktop size.");
    await open(page, site);
    await page.keyboard.press("Tab");
    await expect(page.getByRole("link", { name: "Skip to the answer" })).toBeFocused();
    await page.keyboard.press("Enter");
    const order: string[] = [];
    for (let i = 0; i < 18; i++) {
      await page.keyboard.press("Tab");
      order.push(await page.evaluate(() => document.activeElement?.id || document.activeElement?.getAttribute("name") || document.activeElement?.tagName || ""));
    }
    // The answer first: how the file was checked, the operator's page, the confirmation, a different time. Then the trip.
    expect(order.slice(0, 13)).toEqual(["A", "check-link", "confirm", "other-open", "travel-less", "travel", "travel-more", "preset-open", "mode", "booking", "buffer-less", "buffer", "buffer-more"]);
    await page.locator("#confirm").focus();
    await page.keyboard.press("Enter");
    await leaveBy(page, "13:15");
    await page.locator("#unconfirm").focus();
    await page.keyboard.press("Enter");
    await expect(big(page)).toHaveCount(0);
    await page.locator("#travel-more").focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("#travel")).toHaveValue("35");
    await page.locator('input[name="mode"][value="vehicle"]').focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.locator('input[name="mode"][value="foot"]')).toBeChecked();
    await sailings(page).nth(2).focus();
    await page.keyboard.press("Space");
    await expect(sailings(page).nth(2)).toHaveAttribute("aria-pressed", "true");
    // Re-rendering the list must not drop the keyboard's place in it.
    await expect(sailings(page).nth(2)).toBeFocused();
    const outline = await sailings(page).nth(2).evaluate((node) => getComputedStyle(node).outlineStyle);
    expect(outline).not.toBe("none");
  });

  test("sends nothing anywhere but its own site, and keeps a strict content security policy", async ({ page, site }) => {
    await open(page, site);
    const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute("content");
    expect(csp).toBe(
      "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'",
    );
    expect(await page.locator("script:not([src]), style, [style], [onclick]").count()).toBe(0);
    for (const link of await page.locator('a[href^="http"]').all()) await expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(await page.evaluate(() => document.cookie)).toBe("");
    // The "errors" fixture fails this test if any request left the origin.
    expect(site.requests.filter((path) => path.startsWith("data/")).length).toBeGreaterThan(1);
    expect(THURSDAY_1305.getTime()).toBeGreaterThan(0);
  });
});
