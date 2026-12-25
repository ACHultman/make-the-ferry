/**
 * The question the page asks, and the answer it draws.
 *
 * Everything that decides a time is imported from the server's source:
 * findSailings, resolveCutoff, planDeparture. This file only chooses which
 * sailings to show for a day and which one the answer is about.
 *
 * A sailing from the schedule file is "expected". It becomes "confirmed" when
 * the person says they have checked it with BC Ferries, and only a confirmed
 * sailing gets a time to leave. docs/accuracy.md says why.
 */
import { type CutoffRule, type TravelMode, resolveCutoff } from "../../../src/cutoffs.js";
import { type DeparturePlan, leadMinutes, planDeparture } from "../../../src/plan.js";
import { type Feed, type Sailing, type Terminal, covers, destinationsFrom, findSailings } from "../../../src/schedule.js";
import { type LocalDate, addDays, formatDate, localDateOf, wallTimeToInstant } from "../../../src/time.js";

export interface Question {
  readonly fromId: string;
  readonly toId: string;
  /** A calendar date in Vancouver. Undefined means today, whatever today is when asked. */
  readonly date: LocalDate | undefined;
  readonly mode: TravelMode;
  readonly hasBooking: boolean;
  readonly travelMinutes: number;
  readonly bufferMinutes: number;
  /** The person's own cutoff, if they know better than the transcription. */
  readonly cutoffMinutes: number | undefined;
  /** A sailing the person picked from the list, as epoch milliseconds. */
  readonly selectedDeparture: number | undefined;
  /** Departures on this route the person has checked with BC Ferries, as epoch milliseconds. */
  readonly confirmed: readonly number[];
}

export interface Row extends DeparturePlan {
  readonly departure: Date;
  /** What the schedule file says about this departure. Undefined when the person entered a time it does not list. */
  readonly sailing: Sailing | undefined;
  /** Calendar date of the departure in Vancouver. */
  readonly localDate: LocalDate;
  /** True when the person has said they checked this departure with BC Ferries. */
  readonly confirmed: boolean;
}

export type Answer =
  | { readonly kind: "no-route"; readonly from: Terminal | undefined; readonly to: Terminal | undefined }
  | { readonly kind: "outside-window"; readonly from: Terminal; readonly to: Terminal; readonly date: LocalDate }
  | {
      readonly kind: "ok";
      readonly from: Terminal;
      readonly to: Terminal;
      readonly date: LocalDate;
      readonly isToday: boolean;
      readonly rule: CutoffRule;
      /** Minutes before any departure that you have to leave: cutoff, travel and buffer. */
      readonly lead: number;
      /** Sailings departing on `date`, from now if that is today. */
      readonly rows: readonly Row[];
      /** Everything found from the start of `date` (or from now), up to two weeks out. `rows` is the part of this on `date`. */
      readonly upcoming: readonly Row[];
      /**
       * The sailing the answer is about: the one picked, else the first confirmed one on `date` that can still be
       * made, else the first the file expects that can, which may be on a later day.
       */
      readonly headline: Row | undefined;
      /** True when the headline is there because the person picked it. */
      readonly picked: boolean;
    };

/** How far ahead to look for the next makeable sailing. Some routes sail weekly. */
export const HORIZON_DAYS = 14;
const LIMIT = 200;

export function answer(feed: Feed, q: Question, now: Date): Answer {
  const from = feed.terminals.get(q.fromId);
  const to = feed.terminals.get(q.toId);
  if (!from || !to || from.id === to.id || !destinationsFrom(feed, from).has(to.id)) return { kind: "no-route", from, to };

  const today = localDateOf(now);
  const date = q.date ?? today;
  const isToday = formatDate(date) === formatDate(today);
  if (!covers(feed, date)) return { kind: "outside-window", from, to, date };

  const rule = resolveCutoff({
    fromName: from.name,
    toName: to.name,
    mode: q.mode,
    hasBooking: q.hasBooking,
    overrideMinutes: q.cutoffMinutes,
  });
  const inputs = { rule, driveMinutes: q.travelMinutes, bufferMinutes: q.bufferMinutes };

  const start = isToday ? now : wallTimeToInstant(date, 0, 0);
  const endOfDay = wallTimeToInstant(addDays(date, 1), 0, 0);
  const found = findSailings(feed, { from, to, notBefore: start, limit: LIMIT, horizonDays: HORIZON_DAYS });
  const confirmed = new Set(q.confirmed);
  const row = (departure: Date, sailing: Sailing | undefined): Row => ({
    ...planDeparture(departure, inputs, now),
    departure,
    sailing,
    localDate: localDateOf(departure),
    confirmed: confirmed.has(departure.getTime()),
  });
  const plans: Row[] = found.map((s) => row(s.departure, s));
  // A time the person read on BC Ferries' page that the file does not list. It is theirs, and it stays.
  const listed = new Set(found.map((s) => s.departure.getTime()));
  const horizon = start.getTime() + HORIZON_DAYS * 86_400_000;
  for (const at of confirmed) {
    if (!listed.has(at) && at >= start.getTime() && at < horizon) plans.push(row(new Date(at), undefined));
  }
  plans.sort((a, b) => a.departure.getTime() - b.departure.getTime());

  const rows = plans.filter((p) => p.departure < endOfDay);
  const chosen = q.selectedDeparture === undefined ? undefined : rows.find((p) => p.departure.getTime() === q.selectedDeparture);
  const makeable = (p: Row): boolean => p.verdict !== "too_late";
  const headline = chosen ?? rows.find((p) => p.confirmed && makeable(p)) ?? plans.find(makeable);
  return { kind: "ok", from, to, date, isToday, rule, lead: leadMinutes(inputs), rows, upcoming: plans, headline, picked: chosen !== undefined };
}

/** Terminals something sails from, and where each sails directly, both by name. */
export function network(feed: Feed): { terminal: Terminal; destinations: Terminal[] }[] {
  const byName = (a: Terminal, b: Terminal): number => a.name.localeCompare(b.name, "en");
  return [...feed.terminals.values()]
    .map((terminal) => ({
      terminal,
      destinations: [...destinationsFrom(feed, terminal).values()].map((d) => d.terminal).sort(byName),
    }))
    .filter((entry) => entry.destinations.length > 0)
    .sort((a, b) => byName(a.terminal, b.terminal));
}
