/**
 * Three things the scheduled build watches for that a successful download
 * cannot tell it. The feed can be fetched, parse, and pass every check, and
 * still be about to run out, or be the old timetable on the day a new one
 * starts, or be a version nobody has compared with the operator's site.
 *
 * The first two turn the run red and open the data-pipeline issue. The third
 * opens its own issue and leaves the run green: the page already says "nobody
 * has checked this one" by itself, and a person has to do the checking.
 */
import { ACCURACY } from "../../src/accuracy.js";
import { type LocalDate, addDays, compactDate, formatDate, parseDate } from "../../src/time.js";

/** How many days before the feed's last day, or the next timetable's first, the build starts to object. */
export const WATCH_DAYS = 14;

export interface FeedDates {
  readonly feedVersion: string;
  readonly validFrom: string;
  readonly validTo: string;
}

export interface Watch {
  /** The feed's own last day is close, or past. */
  readonly lapse: string | undefined;
  /** The operator's next timetable is close, or has started, and the feed is not a new one that covers it. */
  readonly boundary: string | undefined;
  /** The accuracy record does not describe this feed, or has run out. */
  readonly unchecked: string | undefined;
}

const iso = (compact: string): string => {
  const date = parseDate(compact);
  return date ? formatDate(date) : compact;
};
const daysUntil = (today: LocalDate, compact: string): number | undefined => {
  const target = parseDate(compact);
  if (!target) return undefined;
  for (let n = -400; n <= 400; n++) if (compactDate(addDays(today, n)) === compact) return n;
  return compact > compactDate(today) ? 401 : -401;
};
const inDays = (n: number): string => (n < 0 ? `${-n} ${n === -1 ? "day" : "days"} ago` : n === 0 ? "today" : `in ${n} ${n === 1 ? "day" : "days"}`);

export function watchFeed(feed: FeedDates, today: LocalDate): Watch {
  const now = compactDate(today);
  const toEnd = feed.validTo ? daysUntil(today, feed.validTo) : undefined;
  const lapse =
    toEnd !== undefined && toEnd <= WATCH_DAYS
      ? `The feed's last day is ${iso(feed.validTo)}, ${inDays(toEnd)}, and no feed that goes further has been published. After that day the page shows no times at all.`
      : undefined;

  const next = ACCURACY.nextTimetableFrom;
  const toNext = daysUntil(today, next);
  const same = feed.feedVersion === ACCURACY.feedVersion;
  const short = feed.validTo !== "" && feed.validTo < next;
  const boundary =
    toNext !== undefined && toNext <= WATCH_DAYS && (same || short)
      ? `BC Ferries' next timetable starts on ${iso(next)}, ${inDays(toNext)}. ` +
        (same
          ? `The feed has not changed: it is still version ${JSON.stringify(feed.feedVersion)}, the one compared on ${ACCURACY.checkedOn}.`
          : `The feed is version ${JSON.stringify(feed.feedVersion)} and ends on ${iso(feed.validTo)}, before that timetable starts.`)
      : undefined;

  const unchecked = !same
    ? `The site is serving feed version ${JSON.stringify(feed.feedVersion)}. The accuracy record in src/accuracy.ts describes ${JSON.stringify(ACCURACY.feedVersion)}, compared on ${ACCURACY.checkedOn}. ` +
      "The page and the server now say that nobody has checked this one."
    : now > ACCURACY.coversTo
      ? `The accuracy record in src/accuracy.ts covers the timetable to ${iso(ACCURACY.coversTo)}, and that has ended. The page and the server now say that nobody has checked.`
      : undefined;

  return { lapse, boundary, unchecked };
}
