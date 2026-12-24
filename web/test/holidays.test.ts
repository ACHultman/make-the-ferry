import { describe, expect, it } from "vitest";
import { formatDate } from "../../src/time.js";
import { assessTrust, holidayTrust } from "../src/core/freshness.js";
import { holidayNear, holidaysIn } from "../src/core/holidays.js";

const d = (text: string) => {
  const [year, month, day] = text.split("-").map(Number) as [number, number, number];
  return { year, month, day };
};
const dates = (year: number) => Object.fromEntries(holidaysIn(year).map((h) => [h.name, formatDate(h.date)]));

describe("BC public holidays", () => {
  // Checked against a calendar by hand.
  it("2026", () => {
    expect(dates(2026)).toMatchObject({
      "Family Day": "2026-02-16",
      "Good Friday": "2026-04-03",
      "Easter Monday": "2026-04-06",
      "Victoria Day": "2026-05-18",
      "BC Day": "2026-08-03",
      "Labour Day": "2026-09-07",
      Thanksgiving: "2026-10-12",
    });
  });
  it("2027", () => {
    expect(dates(2027)).toMatchObject({
      "Family Day": "2027-02-15",
      "Good Friday": "2027-03-26",
      "Easter Monday": "2027-03-29",
      "Victoria Day": "2027-05-24",
      "BC Day": "2027-08-02",
      "Labour Day": "2027-09-06",
      Thanksgiving: "2027-10-11",
    });
  });
  it("2025, when Victoria Day was the 19th", () => {
    expect(dates(2025)).toMatchObject({ "Victoria Day": "2025-05-19", "Good Friday": "2025-04-18", "Labour Day": "2025-09-01" });
  });
});

describe("holidayNear", () => {
  it("covers every day of the operator's holiday timetables seen so far", () => {
    const periods = [
      ["2026-12-24", "2026-12-30"],
      ["2027-02-11", "2027-02-16"],
      ["2027-03-24", "2027-03-31"],
    ] as const;
    for (const [from, to] of periods) {
      for (let at = new Date(`${from}T12:00:00Z`); at <= new Date(`${to}T12:00:00Z`); at = new Date(at.getTime() + 86_400_000)) {
        const day = at.toISOString().slice(0, 10);
        expect(holidayNear(d(day)), day).toBeDefined();
      }
    }
  });

  it("names the nearest holiday", () => {
    expect(holidayNear(d("2026-12-24"))?.name).toBe("Christmas Day");
    expect(holidayNear(d("2026-12-30"))?.name).toBe("New Year's Day");
    expect(holidayNear(d("2027-01-03"))?.name).toBe("New Year's Day");
    expect(holidayNear(d("2027-02-11"))?.name).toBe("Family Day");
  });

  it("leaves ordinary weeks alone", () => {
    for (const day of ["2027-01-05", "2027-01-14", "2027-02-10", "2027-02-19", "2027-03-10", "2026-12-20", "2027-06-10"]) {
      expect(holidayNear(d(day)), day).toBeUndefined();
    }
  });
});

describe("holidayTrust", () => {
  const data = { builtAt: "2026-12-24T19:00:00Z", validFrom: "20261126", validTo: "20270331" };
  const now = new Date("2026-12-24T20:00:00Z");
  const ok = assessTrust(data, now, "live");

  it("is loud near a holiday when the feed carries no exceptions", () => {
    const trust = holidayTrust(ok, false, [d("2026-12-24")]);
    expect(trust).toMatchObject({ level: "holiday", loud: true, blocked: false });
    expect(trust.title).toBe("Holiday week: these may not be the real times");
    expect(trust.detail).toContain("Christmas Day");
  });

  it("looks at every date on show, so tomorrow's holiday counts", () => {
    expect(holidayTrust(ok, false, [d("2027-02-10"), d("2027-02-11")]).level).toBe("holiday");
  });

  it("says nothing when the feed does carry exceptions, or on an ordinary day", () => {
    expect(holidayTrust(ok, true, [d("2026-12-24")])).toBe(ok);
    expect(holidayTrust(ok, false, [d("2027-01-14")])).toBe(ok);
  });

  it("does not hide a worse problem", () => {
    const stale = assessTrust(data, new Date("2026-12-28T20:00:00Z"), "live");
    expect(holidayTrust(stale, false, [d("2026-12-28")])).toBe(stale);
    const offline = assessTrust(data, now, "offline");
    const both = holidayTrust(offline, false, [d("2026-12-24")]);
    expect(both.level).toBe("holiday");
    expect(both.detail).toContain("You are also offline");
  });
});
