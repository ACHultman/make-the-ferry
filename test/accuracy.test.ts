import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { compare, parseTables } from "../scripts/lib/operator-tables.mjs";
import { ACCURACY, accuracyIsCurrent, accuracyNote, holidayPeriodOn, operatorUrl, routeAccuracy } from "../src/accuracy.js";
import { findSailings } from "../src/gtfs.js";
import { HOLIDAY_PERIOD_TITLE, HOLIDAY_TITLE, holidayOn, holidayWarning } from "../src/holidays.js";
import * as time from "../src/time.js";
import { recordedFeed } from "./helpers.js";

const d = (text: string) => time.parseDate(text)!;
const TABLES = fileURLToPath(new URL("../docs/accuracy/operator-tables-2026-12-24.txt", import.meta.url));
const TODAY = d("2026-12-24");

describe("the accuracy record", () => {
  it("says what the operator's tables and the recorded feed say, route by route", () => {
    // The fixture is the feed that was compared, trimmed to eight routes. For the routes it kept,
    // the numbers in src/accuracy.ts have to be the ones the comparison produces.
    const api = { ...time, findSailings };
    const result = compare(recordedFeed(), parseTables(readFileSync(TABLES, "utf8"), api), api);
    const inFixture = ["TSA-SWB", "HSB-NAN", "TSA-DUK", "HSB-LNG", "HSB-BOW", "TSA-PLH", "PPH-PPR"];
    for (const code of inFixture) {
      const route = ACCURACY.routes.find((r) => r.code === code)!;
      expect(result.routes.get(code), code).toEqual({ days: route.days, matched: route.matched });
    }
    // And every route in the record is one whose tables were read.
    expect(ACCURACY.routes.map((r) => r.code).sort()).toEqual([...result.routes.keys()].sort());
    expect(ACCURACY.routesCompared).toBe(ACCURACY.routes.length);
  });

  it("is for the feed version the fixture recorded", () => {
    expect(recordedFeed().info.version).toBe(ACCURACY.feedVersion);
    expect(recordedFeed().info.validTo).toBe(ACCURACY.coversTo);
  });

  it("gives each route a record that agrees with its own numbers", () => {
    for (const route of ACCURACY.routes) {
      expect(route.record === "matched", route.code).toBe(route.matched === route.days);
      expect(route.finding.length, route.code).toBeGreaterThan(30);
      expect(route.finding, route.code).not.toMatch(/—/);
    }
  });

  it("finds a route either way round", () => {
    expect(routeAccuracy("victoria-swartz-bay", "vancouver-tsawwassen")?.code).toBe("TSA-SWB");
    expect(routeAccuracy("vancouver-tsawwassen", "victoria-swartz-bay")?.code).toBe("TSA-SWB");
    expect(routeAccuracy("vancouver-tsawwassen", "langdale-gibsons")).toBeUndefined();
  });

  it("links to the operator's page for a route it has opened, and to the list of schedules for any other", () => {
    expect(operatorUrl("langdale-gibsons", "horseshoe-bay-vancouver")).toEqual({ url: "https://www.bcferries.com/routes-fares/schedules/seasonal/HSB-LNG", exact: true });
    expect(operatorUrl("port-mcneill", "alert-bay")).toEqual({ url: "https://www.bcferries.com/routes-fares/schedules", exact: false });
  });

  it("is current for that feed version until the timetable it covered ends, and not a day longer", () => {
    expect(accuracyIsCurrent(ACCURACY.feedVersion, d("2027-03-31"))).toBe(true);
    expect(accuracyIsCurrent(ACCURACY.feedVersion, d("2027-04-01"))).toBe(false);
    expect(accuracyIsCurrent("UTC: 15-Jan-2027 09:00", TODAY)).toBe(false);
  });

  it("stops quoting a route's record when it is not current", () => {
    const note = accuracyNote("horseshoe-bay-vancouver", "langdale-gibsons", [], "something newer", TODAY);
    expect(note).toMatchObject({ record: "not_checked", current: false, checkedOn: "2026-12-24" });
    expect(note.finding).toMatch(/Nobody has checked this one\.$/);
    expect(note.link.exact).toBe(true);
  });

  it("says so when a route was never compared", () => {
    const note = accuracyNote("port-mcneill", "alert-bay", ["Port McNeill - Alert Bay - Sointula"], ACCURACY.feedVersion, TODAY);
    expect(note).toMatchObject({ record: "not_checked", current: true });
    expect(note.finding).toMatch(/^I have not compared this route with BC Ferries' site\./);
  });

  it("gives the worst record to any pair on a route the file lists by leg", () => {
    const note = accuracyNote("otter-bay-pender-island", "village-bay-mayne-island", ["Southern Gulf Islands"], ACCURACY.feedVersion, TODAY);
    expect(note).toMatchObject({ record: "wrong_on_ordinary_days", current: true });
    expect(note.link.exact).toBe(false);
  });
});

describe("holiday warnings", () => {
  it("knows a public holiday on the day, and only on the day", () => {
    expect(holidayOn(d("2026-12-25"))?.name).toBe("Christmas Day");
    expect(holidayOn(d("2027-01-01"))?.name).toBe("New Year's Day");
    expect(holidayOn(d("2027-02-15"))?.name).toBe("Family Day");
    expect(holidayOn(d("2027-02-14"))).toBeUndefined();
    expect(holidayOn(d("2027-01-02"))).toBeUndefined();
  });

  it("knows the operator's holiday timetables by their first and last days", () => {
    expect(holidayPeriodOn(d("2026-12-16"))).toBeUndefined();
    expect(holidayPeriodOn(d("2026-12-17"))?.holiday).toBe("Christmas Day");
    expect(holidayPeriodOn(d("2026-12-30"))?.holiday).toBe("Christmas Day");
    expect(holidayPeriodOn(d("2026-12-31"))).toBeUndefined();
    expect(holidayPeriodOn(d("2027-02-11"))?.holiday).toBe("Family Day");
    expect(holidayPeriodOn(d("2027-02-17"))).toBeUndefined();
    expect(holidayPeriodOn(d("2027-03-24"))?.holiday).toBe("Good Friday");
  });

  it("names the public holiday in preference to the timetable around it", () => {
    expect(holidayWarning([d("2026-12-24"), d("2026-12-25")])).toMatchObject({ kind: "public_holiday", holiday: "Christmas Day", holidayDate: "2026-12-25", title: HOLIDAY_TITLE });
    expect(holidayWarning([d("2026-12-24")])).toMatchObject({ kind: "holiday_timetable", holiday: "Christmas Day", title: HOLIDAY_PERIOD_TITLE });
  });

  it("still knows public holidays after the record of holiday timetables runs out", () => {
    // Canada Day 2027. No timetable for it is on record, and none is needed to know the day itself.
    expect(holidayWarning([d("2027-07-01")])).toMatchObject({ kind: "public_holiday", holiday: "Canada Day" });
    expect(holidayWarning([d("2027-06-28")])).toBeUndefined();
  });

  it("says nothing for ordinary dates, or for none", () => {
    expect(holidayWarning([d("2027-01-14"), d("2027-01-15")])).toBeUndefined();
    expect(holidayWarning([])).toBeUndefined();
  });
});
