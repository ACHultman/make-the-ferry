import { afterEach, describe, expect, it } from "vitest";
import {
  addDays,
  formatClock,
  formatDate,
  formatDay,
  formatDuration,
  formatIso,
  localDateOf,
  localNoon,
  offsetMinutes,
  parseClock,
  parseDate,
  serviceTimeToInstant,
  toLocal,
  wallTimeToInstant,
  weekdayIndex,
  zoneDataIsCurrent,
} from "../src/time.js";

const utc = (text: string): Date => new Date(text);
const day = (year: number, month: number, d: number) => ({ year, month, day: d });
const HOUR = 3600;

describe("Vancouver offsets", () => {
  it("was UTC-8 in winter while the clocks still changed", () => {
    expect(offsetMinutes(utc("2025-01-15T20:00:00Z"))).toBe(-480);
    expect(offsetMinutes(utc("2026-02-15T20:00:00Z"))).toBe(-480);
  });

  it("is UTC-7 in summer", () => {
    expect(offsetMinutes(utc("2025-07-01T20:00:00Z"))).toBe(-420);
    expect(offsetMinutes(utc("2026-07-01T20:00:00Z"))).toBe(-420);
  });

  it("stays on UTC-7 through the winter from 2026 on, because BC stopped changing clocks", () => {
    expect(offsetMinutes(utc("2026-11-01T12:00:00Z"))).toBe(-420);
    expect(offsetMinutes(utc("2026-12-24T20:00:00Z"))).toBe(-420);
    expect(offsetMinutes(utc("2027-01-15T20:00:00Z"))).toBe(-420);
  });

  it("gets the same answers when the runtime's zone database predates the change", () => {
    // trustIntl = false is the path a stale runtime takes.
    for (const instant of ["2026-03-08T09:59:59Z", "2026-03-08T10:00:00Z", "2026-07-01T20:00:00Z", "2026-12-24T20:00:00Z", "2027-02-01T08:00:00Z"]) {
      expect(offsetMinutes(utc(instant), false)).toBe(offsetMinutes(utc(instant), true));
      expect(toLocal(utc(instant), false)).toEqual(toLocal(utc(instant), true));
    }
    expect(offsetMinutes(utc("2025-01-15T20:00:00Z"), false)).toBe(-480);
  });

  it("knows whether this runtime's zone database is current", () => {
    expect(typeof zoneDataIsCurrent()).toBe("boolean");
  });
});

describe("today in Vancouver is not today in UTC", () => {
  it("is still the 24th in Vancouver when UTC has moved on to the 25th", () => {
    const eveningOfThe24th = utc("2026-12-25T03:30:00Z");
    expect(formatDate(localDateOf(eveningOfThe24th))).toBe("2026-12-24");
    expect(formatClock(eveningOfThe24th)).toBe("20:30");
  });

  it("rolls over at local midnight, not UTC midnight", () => {
    expect(formatDate(localDateOf(utc("2026-12-25T06:59:59Z")))).toBe("2026-12-24");
    expect(formatDate(localDateOf(utc("2026-12-25T07:00:00Z")))).toBe("2026-12-25");
  });

  it("handles the year boundary", () => {
    expect(formatDate(localDateOf(utc("2027-01-01T05:00:00Z")))).toBe("2026-12-31");
  });
});

describe("the host machine's timezone is irrelevant", () => {
  const original = process.env["TZ"];
  afterEach(() => {
    if (original === undefined) delete process.env["TZ"];
    else process.env["TZ"] = original;
  });

  it.each(["UTC", "Asia/Tokyo", "America/St_Johns", "Pacific/Kiritimati"])("gives the same answers with TZ=%s", (tz) => {
    process.env["TZ"] = tz;
    const instant = serviceTimeToInstant(day(2026, 12, 24), 15 * HOUR);
    expect(instant.toISOString()).toBe("2026-12-24T22:00:00.000Z");
    expect(formatIso(instant)).toBe("2026-12-24T15:00:00-07:00");
    expect(formatDate(localDateOf(utc("2026-12-25T03:30:00Z")))).toBe("2026-12-24");
  });
});

describe("service times", () => {
  it("puts a 15:00 sailing at 15:00 on an ordinary day", () => {
    expect(serviceTimeToInstant(day(2025, 1, 15), 15 * HOUR).toISOString()).toBe("2025-01-15T23:00:00.000Z");
    expect(serviceTimeToInstant(day(2026, 7, 1), 15 * HOUR).toISOString()).toBe("2026-07-01T22:00:00.000Z");
  });

  it("keeps a 15:00 sailing at 15:00 on the day the clocks went forward", () => {
    const instant = serviceTimeToInstant(day(2025, 3, 9), 15 * HOUR);
    expect(instant.toISOString()).toBe("2025-03-09T22:00:00.000Z");
    expect(formatClock(instant)).toBe("15:00");
  });

  it("keeps a 15:00 sailing at 15:00 on the day the clocks went back", () => {
    const instant = serviceTimeToInstant(day(2025, 11, 2), 15 * HOUR);
    expect(instant.toISOString()).toBe("2025-11-02T23:00:00.000Z");
    expect(formatClock(instant)).toBe("15:00");
  });

  it("measures from noon minus twelve hours, as the GTFS spec says, on a 23-hour day", () => {
    // Noon PDT minus 12 h is 23:00 PST the night before, so a nominal 01:30
    // lands at 00:30 by the clock. Spec-correct, and nothing sails then.
    const instant = serviceTimeToInstant(day(2025, 3, 9), 1.5 * HOUR);
    expect(instant.toISOString()).toBe("2025-03-09T08:30:00.000Z");
    expect(formatIso(instant)).toBe("2025-03-09T00:30:00-08:00");
  });

  it("carries times past 24:00 into the next calendar day", () => {
    const instant = serviceTimeToInstant(day(2026, 12, 24), 25 * HOUR + 600);
    expect(formatIso(instant)).toBe("2026-12-25T01:10:00-07:00");
  });

  it("does not fall back on 1 November 2026, the first autumn without a change", () => {
    expect(formatIso(serviceTimeToInstant(day(2026, 11, 1), 15 * HOUR))).toBe("2026-11-01T15:00:00-07:00");
    expect(localNoon(day(2026, 11, 1)).toISOString()).toBe("2026-11-01T19:00:00.000Z");
  });
});

describe("wall-clock input", () => {
  it("resolves an ordinary time", () => {
    expect(wallTimeToInstant(day(2026, 12, 24), 14, 30).toISOString()).toBe("2026-12-24T21:30:00.000Z");
  });

  it("resolves midnight to the start of the local day", () => {
    expect(wallTimeToInstant(day(2026, 12, 25), 0, 0).toISOString()).toBe("2026-12-25T07:00:00.000Z");
  });

  it("pushes a time that never happened to the hour after", () => {
    // 02:30 on 9 March 2025 was skipped.
    expect(formatIso(wallTimeToInstant(day(2025, 3, 9), 2, 30))).toBe("2025-03-09T03:30:00-07:00");
  });

  it("takes the first of a time that happened twice", () => {
    // 01:30 on 2 November 2025 happened in PDT and again in PST.
    expect(formatIso(wallTimeToInstant(day(2025, 11, 2), 1, 30))).toBe("2025-11-02T01:30:00-07:00");
  });

  it("round-trips every hour of the last day the clocks changed", () => {
    for (let hour = 0; hour < 24; hour++) {
      if (hour === 2) continue; // skipped on 8 March 2026
      const local = toLocal(wallTimeToInstant(day(2026, 3, 8), hour, 15));
      expect([local.day, local.hour, local.minute]).toEqual([8, hour, 15]);
    }
  });
});

describe("dates and formatting", () => {
  it("parses dates and refuses ones that do not exist", () => {
    expect(parseDate("2026-12-24")).toEqual(day(2026, 12, 24));
    expect(parseDate("20261224")).toEqual(day(2026, 12, 24));
    expect(parseDate("2026-02-31")).toBeUndefined();
    expect(parseDate("2027-02-29")).toBeUndefined();
    expect(parseDate("2028-02-29")).toEqual(day(2028, 2, 29));
    expect(parseDate("tomorrow")).toBeUndefined();
  });

  it("parses 24-hour clock times", () => {
    expect(parseClock("15:00")).toEqual({ hour: 15, minute: 0 });
    expect(parseClock("7:05")).toEqual({ hour: 7, minute: 5 });
    expect(parseClock("24:00")).toBeUndefined();
    expect(parseClock("3pm")).toBeUndefined();
  });

  it("does calendar arithmetic across month and year ends", () => {
    expect(addDays(day(2026, 12, 31), 1)).toEqual(day(2027, 1, 1));
    expect(addDays(day(2026, 3, 1), -1)).toEqual(day(2026, 2, 28));
  });

  it("counts weekdays from Monday, like calendar.txt", () => {
    expect(weekdayIndex(day(2026, 12, 21))).toBe(0); // Monday
    expect(weekdayIndex(day(2026, 12, 24))).toBe(3); // Thursday
    expect(weekdayIndex(day(2026, 12, 27))).toBe(6); // Sunday
  });

  it("formats for people", () => {
    expect(formatDay(day(2026, 12, 24))).toBe("Thu 24 Dec");
    expect(formatDuration(95)).toBe("1 h 35 min");
    expect(formatDuration(45)).toBe("45 min");
    expect(formatDuration(120)).toBe("2 h");
  });
});
