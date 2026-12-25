/**
 * Public holidays in British Columbia, and the operator's holiday timetables.
 *
 * Until 0.3.0 this file warned from four days before a holiday to three days
 * after. That window was a guess. On 24 December 2026 I measured instead
 * (docs/accuracy.md), and two things came out of it:
 *
 *   - On the holiday itself, Christmas Day and New Year's Day, the feed was
 *     wrong on 9 of the 12 routes I compared. It lists first and last
 *     sailings that do not run. Family Day and Easter Monday were wrong where
 *     the operator's page has a note about them.
 *   - The operator publishes a separate timetable for a stretch around
 *     Christmas, Family Day and Easter, with dates. The feed had the ordinary
 *     one for those stretches on the two busiest routes out of Tsawwassen.
 *
 * So the warning is now for the holiday itself, computed, and for the
 * operator's own holiday periods, recorded with their dates in accuracy.ts.
 * The recorded periods end with the timetable they came from. After that only
 * the computed part is left, and the general notice that nobody has checked.
 *
 * The web app and the MCP server both import this file, so they warn about
 * the same dates in the same words.
 */
import { ACCURACY, holidayPeriodOn } from "./accuracy.js";
import { type LocalDate, addDays, compactDate, formatDay } from "./time.js";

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

export const sameDay = (a: LocalDate, b: LocalDate): boolean => compactDate(a) === compactDate(b);

/** The public holiday that falls on this date, if one does. */
export function holidayOn(date: LocalDate): Holiday | undefined {
  return holidaysIn(date.year).find((holiday) => sameDay(holiday.date, date));
}

/** What is said, on the page and by the server, when a date on show is a holiday or in a holiday timetable. */
export interface HolidayWarning {
  /** public_holiday: the date is one. holiday_timetable: the operator runs a separate timetable that covers it. */
  readonly kind: "public_holiday" | "holiday_timetable";
  /** The holiday, and its date as YYYY-MM-DD. */
  readonly holiday: string;
  readonly holidayDate: string;
  readonly title: string;
  readonly detail: string;
}

export const HOLIDAY_TITLE = "Public holiday: this list is probably wrong";
export const HOLIDAY_PERIOD_TITLE = "Holiday timetable: this list is probably wrong";

const iso = (date: LocalDate): string => `${date.year}-${String(date.month).padStart(2, "0")}-${String(date.day).padStart(2, "0")}`;
const day = (compact: string): LocalDate => ({ year: Number(compact.slice(0, 4)), month: Number(compact.slice(4, 6)), day: Number(compact.slice(6, 8)) });

/**
 * The warning for a set of dates, or nothing. The first date that is a public
 * holiday names it. Failing that, the first date inside one of the operator's
 * recorded holiday timetables.
 */
export function holidayWarning(dates: readonly LocalDate[]): HolidayWarning | undefined {
  for (const date of dates) {
    const holiday = holidayOn(date);
    if (!holiday) continue;
    return {
      kind: "public_holiday",
      holiday: holiday.name,
      holidayDate: iso(holiday.date),
      title: HOLIDAY_TITLE,
      detail:
        `${formatDay(date)} is ${holiday.name}. On Christmas Day and New Year's Day the schedule file I read was wrong on ` +
        `${ACCURACY.routesWrongOnHoliday} of the ${ACCURACY.routesCompared} routes I compared: it listed sailings that did not run. ` +
        "Use BC Ferries' own schedule for this date.",
    };
  }
  for (const date of dates) {
    const period = holidayPeriodOn(date);
    if (!period) continue;
    return {
      kind: "holiday_timetable",
      holiday: period.holiday,
      holidayDate: period.holidayDate,
      title: HOLIDAY_PERIOD_TITLE,
      detail:
        `BC Ferries runs a separate timetable from ${formatDay(day(period.from))} to ${formatDay(day(period.to))}, around ${period.holiday}. ` +
        "The schedule file I read had the ordinary one for those dates on the busiest routes: sailings were added, moved and missing. " +
        "Use BC Ferries' own schedule for this date.",
    };
  }
  return undefined;
}
