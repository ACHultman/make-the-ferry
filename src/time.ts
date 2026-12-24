/**
 * Wall-clock time on the coast.
 *
 * Everything here is America/Vancouver. The server may be running in UTC, in
 * Toronto, or on a laptop someone took to Lisbon; the ferry does not care.
 * No date library: Intl knows the zone rules, and the arithmetic is small
 * enough to test exhaustively around the two days a year it gets interesting.
 */

export const ZONE = "America/Vancouver";

/** A calendar date with no time and no zone. Months are 1-12. */
export interface LocalDate {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

export interface LocalDateTime extends LocalDate {
  readonly hour: number;
  readonly minute: number;
  readonly second: number;
}

const partsFormat = new Intl.DateTimeFormat("en-CA", {
  timeZone: ZONE,
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

function intlOffsetMinutes(instant: Date): number {
  const p: Record<string, number> = {};
  for (const part of partsFormat.formatToParts(instant)) {
    if (part.type !== "literal") p[part.type] = Number(part.value);
  }
  const asIfUtc = Date.UTC(p["year"] ?? 0, (p["month"] ?? 1) - 1, p["day"], p["hour"], p["minute"], p["second"]);
  return Math.round((asIfUtc - Math.floor(instant.getTime() / 1000) * 1000) / 60_000);
}

/**
 * British Columbia stopped changing its clocks in 2026. The spring-forward on
 * 8 March 2026 was the last one, and the province has been on UTC-7 since.
 * tzdata learned this in release 2026a. A runtime with an older database still
 * thinks Vancouver falls back every November and would be an hour out all
 * winter, so check what this runtime believes instead of assuming.
 */
const PERMANENT_OFFSET = -420;
const PERMANENT_SINCE = Date.UTC(2026, 2, 8, 10); // 02:00 PST on 8 March 2026

export function zoneDataIsCurrent(): boolean {
  return intlOffsetMinutes(new Date(Date.UTC(2027, 0, 15, 20))) === PERMANENT_OFFSET;
}

const TRUST_INTL = zoneDataIsCurrent();

/**
 * Minutes east of UTC at an instant, e.g. -420 for UTC-7. `trustIntl` exists
 * so the stale-database path can be tested on a runtime that is up to date.
 */
export function offsetMinutes(instant: Date, trustIntl: boolean = TRUST_INTL): number {
  if (!trustIntl && instant.getTime() >= PERMANENT_SINCE) return PERMANENT_OFFSET;
  return intlOffsetMinutes(instant);
}

/** The Vancouver wall-clock reading at an instant. */
export function toLocal(instant: Date, trustIntl: boolean = TRUST_INTL): LocalDateTime {
  const shifted = new Date(instant.getTime() + offsetMinutes(instant, trustIntl) * 60_000);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
    second: shifted.getUTCSeconds(),
  };
}

/** "Today" in Vancouver, which is not always today in UTC. */
export function localDateOf(instant: Date): LocalDate {
  const { year, month, day } = toLocal(instant);
  return { year, month, day };
}

/**
 * Local noon on a date, as an instant. Noon is the one time of day that every
 * date has exactly once, which is why GTFS anchors to it.
 */
export function localNoon(date: LocalDate): Date {
  const guess = Date.UTC(date.year, date.month - 1, date.day, 12);
  // The offset at the guess is within an hour of the offset at true noon, and
  // no transition happens within an hour of noon, so one correction lands.
  const first = new Date(guess - offsetMinutes(new Date(guess)) * 60_000);
  return new Date(guess - offsetMinutes(first) * 60_000);
}

/**
 * A GTFS time on a service day, as an instant.
 *
 * GTFS times count from "noon minus 12 hours", not from midnight, and may run
 * past 24:00:00 for trips that finish after midnight. On most days the
 * distinction is invisible. On a day the clocks change, "noon minus 12h" is
 * 01:00 or 23:00 the night before, and a 15:00 sailing is still at 15:00.
 */
export function serviceTimeToInstant(serviceDay: LocalDate, secondsIntoDay: number): Date {
  return new Date(localNoon(serviceDay).getTime() - 12 * 3_600_000 + secondsIntoDay * 1000);
}

/**
 * A wall-clock time on a date, as an instant. Used for "after 14:30" style
 * input. A time skipped by a spring-forward resolves to the instant an hour
 * later; a time repeated by a fall-back resolves to its first occurrence.
 */
export function wallTimeToInstant(date: LocalDate, hour: number, minute: number): Date {
  const asIfUtc = Date.UTC(date.year, date.month - 1, date.day, hour, minute);
  const before = offsetMinutes(new Date(asIfUtc - 86_400_000));
  const after = offsetMinutes(new Date(asIfUtc + 86_400_000));
  // The larger offset is the earlier instant, so try it first.
  for (const offset of [Math.max(before, after), Math.min(before, after)]) {
    const candidate = new Date(asIfUtc - offset * 60_000);
    if (offsetMinutes(candidate) === offset) return candidate;
  }
  // In the gap: read the clock as if the change had not happened yet.
  return new Date(asIfUtc - before * 60_000);
}

export function addDays(date: LocalDate, days: number): LocalDate {
  const d = new Date(Date.UTC(date.year, date.month - 1, date.day + days));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

/** 0 = Monday ... 6 = Sunday, matching the column order in calendar.txt. */
export function weekdayIndex(date: LocalDate): number {
  return (new Date(Date.UTC(date.year, date.month - 1, date.day)).getUTCDay() + 6) % 7;
}

const pad = (n: number, width = 2): string => String(n).padStart(width, "0");

/** 2026-12-24 */
export function formatDate(date: LocalDate): string {
  return `${pad(date.year, 4)}-${pad(date.month)}-${pad(date.day)}`;
}

/** 20261224, the form GTFS uses. */
export function compactDate(date: LocalDate): string {
  return `${pad(date.year, 4)}${pad(date.month)}${pad(date.day)}`;
}

export function parseDate(text: string): LocalDate | undefined {
  const m = /^(\d{4})-?(\d{2})-?(\d{2})$/.exec(text.trim());
  if (!m) return undefined;
  const date = { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
  // Reject 2026-02-31 instead of quietly sailing on March 3rd.
  return formatDate(addDays(date, 0)) === formatDate(date) ? date : undefined;
}

export function parseClock(text: string): { hour: number; minute: number } | undefined {
  const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(text.trim());
  return m ? { hour: Number(m[1]), minute: Number(m[2]) } : undefined;
}

/** 15:00 */
export function formatClock(instant: Date): string {
  const l = toLocal(instant);
  return `${pad(l.hour)}:${pad(l.minute)}`;
}

/** 2026-12-24T15:00:00-08:00. Unambiguous, and still readable as local time. */
export function formatIso(instant: Date): string {
  const l = toLocal(instant);
  const offset = offsetMinutes(instant);
  const sign = offset < 0 ? "-" : "+";
  const abs = Math.abs(offset);
  return (
    `${formatDate(l)}T${pad(l.hour)}:${pad(l.minute)}:${pad(l.second)}` +
    `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
  );
}

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Thu 24 Dec". Spelled out by hand so it does not vary with the host's locale data. */
export function formatDay(date: LocalDate): string {
  return `${WEEKDAYS[weekdayIndex(date)]} ${date.day} ${MONTHS[date.month - 1]}`;
}

/** "1 h 35 min", "45 min" */
export function formatDuration(minutes: number): string {
  const m = Math.round(Math.abs(minutes));
  const h = Math.floor(m / 60);
  const rest = m % 60;
  if (h === 0) return `${rest} min`;
  return rest === 0 ? `${h} h` : `${h} h ${rest} min`;
}
