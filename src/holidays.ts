/**
 * Public holidays in British Columbia, and the days around them.
 *
 * BC Ferries runs a different timetable around holidays. The schedule feed is
 * supposed to carry that as date-specific exceptions, and as of December 2026
 * it carries none: on Thursday 24 December 2026 it listed an 18:00 from
 * Tsawwassen to Swartz Bay that the operator's own page did not, and lacked
 * the 08:00 and 12:00 that it did. So while the feed has no exceptions, a date
 * near a holiday gets a warning in place of a confident time.
 *
 * The window is four days before a holiday to three days after. The operator's
 * holiday timetables seen so far (24 to 30 December 2026, 11 to 16 February
 * 2027 around Family Day, 24 to 31 March 2027 around Easter) all fall inside
 * that. It is a guess at the operator's habits, on the cautious side.
 *
 * The web app and the MCP server both import this file, so they warn about
 * the same dates in the same words.
 */
import { type LocalDate, addDays, compactDate } from "./time.js";

export const DAYS_BEFORE = 4;
export const DAYS_AFTER = 3;

/** 0 is Sunday. */
const weekday = (year: number, month: number, day: number): number => new Date(Date.UTC(year, month - 1, day)).getUTCDay();

/** The nth (1-based) Monday of a month. */
function nthMonday(year: number, month: number, n: number): LocalDate {
  const first = weekday(year, month, 1);
  return { year, month, day: 1 + ((8 - first) % 7) + (n - 1) * 7 };
}

/** Easter Sunday, by the anonymous Gregorian algorithm. */
function easter(year: number): LocalDate {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return { year, month, day };
}

/** The Monday on or before 24 May. */
function victoriaDay(year: number): LocalDate {
  const back = (weekday(year, 5, 24) + 6) % 7;
  return { year, month: 5, day: 24 - back };
}

export interface Holiday {
  readonly name: string;
  readonly date: LocalDate;
}

export function holidaysIn(year: number): Holiday[] {
  const sunday = easter(year);
  return [
    { name: "New Year's Day", date: { year, month: 1, day: 1 } },
    { name: "Family Day", date: nthMonday(year, 2, 3) },
    { name: "Good Friday", date: addDays(sunday, -2) },
    { name: "Easter Monday", date: addDays(sunday, 1) },
    { name: "Victoria Day", date: victoriaDay(year) },
    { name: "Canada Day", date: { year, month: 7, day: 1 } },
    { name: "BC Day", date: nthMonday(year, 8, 1) },
    { name: "Labour Day", date: nthMonday(year, 9, 1) },
    { name: "the National Day for Truth and Reconciliation", date: { year, month: 9, day: 30 } },
    { name: "Thanksgiving", date: nthMonday(year, 10, 2) },
    { name: "Remembrance Day", date: { year, month: 11, day: 11 } },
    { name: "Christmas Day", date: { year, month: 12, day: 25 } },
    { name: "Boxing Day", date: { year, month: 12, day: 26 } },
  ];
}

const span = (a: LocalDate, b: LocalDate): number => Math.round((Date.UTC(b.year, b.month - 1, b.day) - Date.UTC(a.year, a.month - 1, a.day)) / 86_400_000);

/** The holiday this date is close to, if any. The nearest one when there are several. */
export function holidayNear(date: LocalDate): Holiday | undefined {
  let best: { holiday: Holiday; distance: number } | undefined;
  for (const year of [date.year - 1, date.year, date.year + 1]) {
    for (const holiday of holidaysIn(year)) {
      const days = span(holiday.date, date);
      if (days < -DAYS_BEFORE || days > DAYS_AFTER) continue;
      if (!best || Math.abs(days) < best.distance) best = { holiday, distance: Math.abs(days) };
    }
  }
  return best?.holiday;
}

export const sameDay = (a: LocalDate, b: LocalDate): boolean => compactDate(a) === compactDate(b);

/** What is said, on the page and by the server, when a date on show is near a holiday. */
export interface HolidayWarning {
  readonly holiday: Holiday;
  readonly title: string;
  readonly detail: string;
}

export const HOLIDAY_WARNING_TITLE = "Holiday week: these may not be the real times";

/**
 * The warning for a set of dates, or nothing. There is none when the feed
 * carries date-specific exceptions, because then it may well have the holiday
 * timetable, and none when no date is inside a holiday window. The first date
 * that is near a holiday names it.
 */
export function holidayWarning(feedHasExceptions: boolean, dates: readonly LocalDate[]): HolidayWarning | undefined {
  if (feedHasExceptions) return undefined;
  const holiday = dates.map(holidayNear).find((found) => found !== undefined);
  if (!holiday) return undefined;
  return {
    holiday,
    title: HOLIDAY_WARNING_TITLE,
    detail:
      `It is close to ${holiday.name}. BC Ferries changes its timetable around holidays and the schedule file I read does not carry those changes, so these are the ordinary weekly times. ` +
      "Sailings can be added, moved or missing. Check the day's schedule at bcferries.com before you leave.",
  };
}
