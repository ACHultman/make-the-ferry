/**
 * How far the schedule feed can be trusted, as measured, with dates.
 *
 * On 24 December 2026 I read BC Ferries' own seasonal schedule pages for
 * twelve routes and compared every day they covered with what this project
 * says for the same day. docs/accuracy.md has the tables. This file is the
 * part of that the server and the web app act on.
 *
 * It is a dated record, not live data. It describes one feed version and it
 * runs out when that timetable does. Past either point `accuracyIsCurrent` is
 * false and both the server and the page stop quoting it and say that nobody
 * has checked. The Site workflow opens an issue when that happens.
 *
 * Nothing here changes the rule that matters: no time from the feed is an
 * answer until a person has checked it with the operator.
 */
import { type LocalDate, compactDate } from "./time.js";

export type RouteRecord =
  /** Every day compared was the same. */
  | "matched"
  /** The same on ordinary days. Different on public holidays or in a holiday timetable. */
  | "wrong_on_holidays"
  /** Different on ordinary days too. */
  | "wrong_on_ordinary_days"
  /** I have not compared this route. */
  | "not_checked";

export interface RouteAccuracy {
  /** The operator's code for its page about this route. */
  readonly code: string;
  /** The two terminals, by this project's ids. The record covers both directions. */
  readonly terminals: readonly [string, string];
  readonly record: Exclude<RouteRecord, "not_checked">;
  /** Direction-days compared, and how many were the same. */
  readonly days: number;
  readonly matched: number;
  /** What was found, in a sentence or two. */
  readonly finding: string;
}

/** A stretch of dates for which the operator publishes a separate, busier or thinner, timetable. */
export interface HolidayPeriod {
  readonly holiday: string;
  /** The public holiday the period is built around, YYYY-MM-DD. */
  readonly holidayDate: string;
  /** First and last dates, YYYYMMDD, as on the operator's period picker. */
  readonly from: string;
  readonly to: string;
}

export const ACCURACY = {
  /** The day the operator's pages were read. */
  checkedOn: "2026-12-24",
  /** feed_version of the feed they were compared with. */
  feedVersion: "UTC: 26-Nov-2026 18:27",
  /** The last date the operator's tables and that feed covered, YYYYMMDD. The record says nothing past it. */
  coversTo: "20270331",
  /** The operator's next timetable starts the day after. A feed that does not reach it by then is out of date. */
  nextTimetableFrom: "20270401",
  reportUrl: "https://github.com/ACHultman/make-the-ferry/blob/main/docs/accuracy.md",
  /** Of the routes compared, how many were wrong on Christmas Day. New Year's Day was the same. */
  routesCompared: 12,
  routesWrongOnHoliday: 9,
  routes: [
    {
      code: "TSA-SWB",
      terminals: ["vancouver-tsawwassen", "victoria-swartz-bay"],
      record: "wrong_on_ordinary_days",
      days: 180,
      matched: 61,
      finding:
        "Wrong on 119 of the 180 days I compared, ordinary weeks included. It lists sailings that do not run and leaves out ones that do.",
    },
    {
      code: "TSA-DUK",
      terminals: ["vancouver-tsawwassen", "duke-point"],
      record: "wrong_on_holidays",
      days: 196,
      matched: 186,
      finding: "The same on ordinary days. Wrong from 25 to 28 December and on New Year's Day.",
    },
    {
      code: "HSB-NAN",
      terminals: ["horseshoe-bay-vancouver", "departure-bay-nanaimo"],
      record: "wrong_on_ordinary_days",
      days: 82,
      matched: 76,
      finding: "The same on 76 of 82 days. On Saturdays in January it lists a 19:05 from Horseshoe Bay that BC Ferries does not.",
    },
    {
      code: "HSB-LNG",
      terminals: ["horseshoe-bay-vancouver", "langdale-gibsons"],
      record: "matched",
      days: 82,
      matched: 82,
      finding: "The same on all 82 days I compared, Christmas Day and New Year's Day included.",
    },
    {
      code: "HSB-BOW",
      terminals: ["horseshoe-bay-vancouver", "bowen-island-snug-cove"],
      record: "wrong_on_holidays",
      days: 196,
      matched: 190,
      finding:
        "The same on ordinary days. Wrong on Christmas Day, New Year's Day, Family Day and Easter Monday, when the first sailings do not run.",
    },
    {
      code: "SWB-FUL",
      terminals: ["victoria-swartz-bay", "fulford-harbour-salt-spring-island"],
      record: "wrong_on_holidays",
      days: 48,
      matched: 44,
      finding: "The same on ordinary days. Wrong on Christmas Day and New Year's Day, when the first sailing does not run.",
    },
    {
      code: "CFT-VES",
      terminals: ["crofton-osborne-bay", "vesuvius-bay-salt-spring-island"],
      record: "wrong_on_ordinary_days",
      days: 48,
      matched: 28,
      finding: "Wrong on 20 of 48 days. It leaves out the 22:00 from Crofton on most days and lists holiday sailings that do not run.",
    },
    {
      code: "NAH-GAB",
      terminals: ["nanaimo-harbour", "gabriola-island"],
      record: "wrong_on_holidays",
      days: 196,
      matched: 192,
      finding: "The same on ordinary days. On Christmas Day and New Year's Day it lists nearly twice the sailings that run.",
    },
    {
      code: "CMX-PWR",
      terminals: ["comox-little-river", "powell-river-westview"],
      record: "wrong_on_holidays",
      days: 196,
      matched: 192,
      finding: "The same on ordinary days. Wrong on Christmas Day and New Year's Day, when the first sailing does not run.",
    },
    {
      code: "ERL-SLT",
      terminals: ["earls-cove", "saltery-bay"],
      record: "matched",
      days: 22,
      matched: 22,
      finding: "The same on all 22 days I compared, Christmas Day and New Year's Day included.",
    },
    {
      code: "TSA-PLH",
      terminals: ["vancouver-tsawwassen", "salt-spring-island-long-harbour"],
      record: "wrong_on_ordinary_days",
      days: 196,
      matched: 0,
      finding:
        "The same on none of the days I compared. The file lists this route one leg at a time, so sailings that call at other islands on the way are missing.",
    },
    {
      code: "PPH-PPR",
      terminals: ["port-hardy-bear-cove", "prince-rupert"],
      record: "wrong_on_ordinary_days",
      days: 84,
      matched: 66,
      finding: "It has none of the sailings BC Ferries lists. The file splits the trip into legs, so the days that match are the days nothing sails.",
    },
  ] as readonly RouteAccuracy[],
  /**
   * Routes the feed lists one leg at a time. A sailing that calls at several
   * terminals is missing between any two that are not next to each other. Any
   * pair on one of these gets the worst record, compared or not.
   */
  routesListedByLeg: ["Southern Gulf Islands", "Inside Passage"] as readonly string[],
  /** From the period picker on the operator's Tsawwassen to Swartz Bay page, which splits the year most finely. */
  holidayPeriods: [
    { holiday: "Christmas Day", holidayDate: "2026-12-25", from: "20261217", to: "20261230" },
    { holiday: "Family Day", holidayDate: "2027-02-15", from: "20270211", to: "20270216" },
    { holiday: "Good Friday", holidayDate: "2027-03-26", from: "20270324", to: "20270331" },
  ] as readonly HolidayPeriod[],
} as const;

const SCHEDULES = "https://www.bcferries.com/routes-fares/schedules";

/** The record for a pair of terminals, either way round. */
export function routeAccuracy(fromId: string, toId: string): RouteAccuracy | undefined {
  return ACCURACY.routes.find((r) => (r.terminals[0] === fromId && r.terminals[1] === toId) || (r.terminals[0] === toId && r.terminals[1] === fromId));
}

export interface OperatorLink {
  readonly url: string;
  /** True when the link is the operator's page for this route. False when it is their list of all schedules. */
  readonly exact: boolean;
}

/**
 * Where to check a sailing. The operator's page for the route when I have
 * opened it myself and seen that it is that route (one page shows both
 * directions). Otherwise their list of schedules: a guessed address that
 * turns out to be a different route is worse than one more tap.
 */
export function operatorUrl(fromId: string, toId: string): OperatorLink {
  const route = routeAccuracy(fromId, toId);
  return route ? { url: `${SCHEDULES}/seasonal/${route.code}`, exact: true } : { url: SCHEDULES, exact: false };
}

/** Whether the record still describes the feed in hand on this date. */
export function accuracyIsCurrent(feedVersion: string, today: LocalDate): boolean {
  return feedVersion === ACCURACY.feedVersion && compactDate(today) <= ACCURACY.coversTo;
}

export interface AccuracyNote {
  readonly record: RouteRecord;
  /** False when the feed has changed since the check, or the timetable it covered has ended. */
  readonly current: boolean;
  /** What to say about this route. Always a whole sentence or more. */
  readonly finding: string;
  readonly checkedOn: string;
  readonly link: OperatorLink;
}

/**
 * What is known about a route, for the feed in hand, today.
 * `routeNames` are the feed's names for the routes that join the two terminals.
 */
export function accuracyNote(fromId: string, toId: string, routeNames: Iterable<string>, feedVersion: string, today: LocalDate): AccuracyNote {
  const link = operatorUrl(fromId, toId);
  const base = { checkedOn: ACCURACY.checkedOn, link };
  if (!accuracyIsCurrent(feedVersion, today)) {
    return {
      ...base,
      record: "not_checked",
      current: false,
      finding:
        `I last compared this schedule file with BC Ferries' site on ${ACCURACY.checkedOn}, for a timetable that ran to 31 March 2027. ` +
        "The file in use now is a different one, or that timetable has ended. Nobody has checked this one.",
    };
  }
  const route = routeAccuracy(fromId, toId);
  if (route) return { ...base, record: route.record, current: true, finding: `Compared with BC Ferries' site on ${ACCURACY.checkedOn}. ${route.finding}` };
  const byLeg = [...routeNames].find((name) => ACCURACY.routesListedByLeg.includes(name));
  if (byLeg) {
    return {
      ...base,
      record: "wrong_on_ordinary_days",
      current: true,
      finding:
        `Compared with BC Ferries' site on ${ACCURACY.checkedOn}. The file lists the ${byLeg} route one leg at a time, ` +
        "so sailings that call somewhere else on the way are missing. On the pair I compared, no day was the same.",
    };
  }
  return {
    ...base,
    record: "not_checked",
    current: true,
    finding:
      `I have not compared this route with BC Ferries' site. On ${ACCURACY.checkedOn} I compared twelve others: ` +
      "two were the same every day, five were wrong only on public holidays, and five were wrong on ordinary days.",
  };
}

/** The holiday-timetable period a date falls in, if the record has one for it. */
export function holidayPeriodOn(date: LocalDate): HolidayPeriod | undefined {
  const key = compactDate(date);
  return ACCURACY.holidayPeriods.find((p) => key >= p.from && key <= p.to);
}
