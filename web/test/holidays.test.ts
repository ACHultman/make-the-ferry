import { describe, expect, it } from "vitest";
import { formatDate } from "../../src/time.js";
import { holidayWarning, holidaysIn } from "../../src/holidays.js";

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

describe("the holiday warning, as the page uses it", () => {
  it("covers every day of the operator's holiday timetables on record", () => {
    const periods = [
      ["2026-12-17", "2026-12-30"],
      ["2027-02-11", "2027-02-16"],
      ["2027-03-24", "2027-03-31"],
    ] as const;
    for (const [from, to] of periods) {
      for (let at = new Date(`${from}T12:00:00Z`); at <= new Date(`${to}T12:00:00Z`); at = new Date(at.getTime() + 86_400_000)) {
        const day = at.toISOString().slice(0, 10);
        expect(holidayWarning([d(day)]), day).toBeDefined();
      }
    }
  });

  it("covers New Year's Day, which is outside all of them", () => {
    expect(holidayWarning([d("2027-01-01")])).toMatchObject({ kind: "public_holiday", holiday: "New Year's Day" });
  });

  it("looks at every date on show, so tomorrow's holiday counts", () => {
    expect(holidayWarning([d("2027-02-10"), d("2027-02-11")])?.kind).toBe("holiday_timetable");
    expect(holidayWarning([d("2026-12-31"), d("2027-01-01")])?.kind).toBe("public_holiday");
  });

  it("leaves ordinary weeks alone, including the days 0.2.1 guessed at", () => {
    for (const day of ["2026-12-31", "2027-01-02", "2027-01-04", "2027-01-14", "2027-02-10", "2027-02-17", "2027-02-18", "2027-03-10", "2027-03-23", "2027-06-10"]) {
      expect(holidayWarning([d(day)]), day).toBeUndefined();
    }
  });

  it("has no dash in anything it says", () => {
    for (const day of ["2026-12-24", "2026-12-25", "2027-02-12", "2027-03-26"]) {
      const warning = holidayWarning([d(day)])!;
      expect(`${warning.title} ${warning.detail}`).not.toMatch(/[—–]/);
    }
  });
});
