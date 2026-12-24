/**
 * How far to trust the schedule in hand.
 *
 * Three things can make it untrustworthy: the data build has not succeeded for
 * a while, today is outside the dates the feed says it covers, or the device's
 * own clock is wrong. Each of those is said loudly, in place of a confident
 * time. Being offline with a recent copy is said plainly, and is not an alarm.
 */
import { type LocalDate, compactDate, formatDuration, localDateOf, parseDate, formatDay } from "../../../src/time.js";
import { holidayNear } from "./holidays.js";

/** The build runs every six hours. Seven missed runs in a row is not a blip. */
export const STALE_AFTER_MS = 48 * 3_600_000;
/** A device clock this far behind the build time is wrong about more than seconds. */
export const CLOCK_SLACK_MS = 10 * 60_000;

export type Link = "live" | "offline" | "unknown";

export type TrustLevel =
  /** Fresh, inside the window. */
  | "ok"
  /** Could not reach the site just now. The copy is recent. */
  | "offline"
  /** Near a public holiday, with a feed that carries no holiday changes. Times are shown, demoted and labelled. */
  | "holiday"
  /** Older than STALE_AFTER_MS. Times are shown, demoted and labelled. */
  | "stale"
  /** Today is after the feed's last date. No times. */
  | "expired"
  /** Today is before the feed's first date. No times. */
  | "not-started"
  /** The device clock is behind the moment the data was built. Countdowns would be wrong. */
  | "clock";

export interface Trust {
  readonly level: TrustLevel;
  /** True when the big answer must not be shown as if it were reliable. */
  readonly loud: boolean;
  /** True when no times should be shown at all. */
  readonly blocked: boolean;
  readonly ageMs: number;
  readonly title: string;
  readonly detail: string;
}

export interface TrustInput {
  readonly builtAt: string;
  readonly validFrom: string;
  readonly validTo: string;
}

const day = (compact: string): string => {
  const date = parseDate(compact);
  return date ? `${formatDay(date)} ${date.year}` : compact;
};

/** "3 h 10 min", "2 days". Days once it is more than two of them, because nobody counts 71 hours. */
export function formatAge(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / 60_000));
  if (minutes < 1) return "less than a minute";
  if (minutes >= 48 * 60) return `${Math.floor(minutes / 1440)} days`;
  return formatDuration(minutes);
}

export function assessTrust(data: TrustInput, now: Date, link: Link): Trust {
  const built = Date.parse(data.builtAt);
  const ageMs = now.getTime() - built;
  const today = compactDate(localDateOf(now));
  const base = { ageMs: Math.max(0, ageMs) };

  if (ageMs < -CLOCK_SLACK_MS) {
    return {
      ...base,
      level: "clock",
      loud: true,
      blocked: false,
      title: "Your device's clock looks wrong",
      detail:
        "This schedule was built after the time your device says it is now. Countdowns here use your device's clock, so fix the clock before trusting them.",
    };
  }
  if (data.validTo && today > data.validTo) {
    return {
      ...base,
      level: "expired",
      loud: true,
      blocked: true,
      title: "This schedule has run out",
      detail: `The published schedule I have ends on ${day(data.validTo)}. I have nothing honest to say about today. Check BC Ferries.`,
    };
  }
  if (data.validFrom && today < data.validFrom) {
    return {
      ...base,
      level: "not-started",
      loud: true,
      blocked: true,
      title: "This schedule has not started",
      detail: `The published schedule I have starts on ${day(data.validFrom)}. I have nothing honest to say about today. Check BC Ferries.`,
    };
  }
  if (ageMs > STALE_AFTER_MS) {
    return {
      ...base,
      level: "stale",
      loud: true,
      blocked: false,
      title: `This schedule is ${formatAge(ageMs)} old`,
      detail:
        link === "offline"
          ? "You are offline and this copy has not been refreshed in more than two days. The schedule may have changed since. Do not rely on these times."
          : "The data build has not succeeded in more than two days. The schedule may have changed since. Do not rely on these times.",
    };
  }
  if (link === "offline") {
    return {
      ...base,
      level: "offline",
      loud: false,
      blocked: false,
      title: "Offline",
      // No age in here: this text is part of what decides a re-render, and an age changes every minute.
      detail: "Showing the schedule as last downloaded.",
    };
  }
  return { ...base, level: "ok", loud: false, blocked: false, title: "", detail: "" };
}

/**
 * The schedule is fresh, and still not to be trusted: a date on show is near a
 * public holiday and the feed has no date-specific exceptions, so what it has
 * for that date is the ordinary weekly timetable. See holidays.ts for why.
 * Anything already loud (old data, a wrong clock) stays as it is.
 */
export function holidayTrust(trust: Trust, feedHasExceptions: boolean, dates: readonly LocalDate[]): Trust {
  if (trust.loud || feedHasExceptions) return trust;
  const holiday = dates.map(holidayNear).find((found) => found !== undefined);
  if (!holiday) return trust;
  return {
    ...trust,
    level: "holiday",
    loud: true,
    blocked: false,
    title: "Holiday week: these may not be the real times",
    detail:
      `It is close to ${holiday.name}. BC Ferries changes its timetable around holidays and the schedule file I read does not carry those changes, so these are the ordinary weekly times. ` +
      "Sailings can be added, moved or missing. Check the day's schedule at bcferries.com before you leave." +
      (trust.level === "offline" ? " You are also offline, so this copy has not been checked against the site just now." : ""),
  };
}
