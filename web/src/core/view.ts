/**
 * The question the page asks, and the answer it draws.
 *
 * Everything that decides a time is imported from the server's source:
 * findSailings, resolveCutoff, planLeave. This file only chooses which
 * sailings to show for a day and which one goes in the big type.
 */
import { type CutoffRule, type TravelMode, resolveCutoff } from "../../../src/cutoffs.js";
import { type LeavePlan, planLeave } from "../../../src/plan.js";
import { type Feed, type Terminal, covers, destinationsFrom, findSailings } from "../../../src/schedule.js";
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
}

export interface Row extends LeavePlan {
  /** Calendar date of the departure in Vancouver. */
  readonly localDate: LocalDate;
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
      /** Sailings departing on `date`, from now if that is today. */
      readonly rows: readonly Row[];
      /** Everything found from the start of `date` (or from now), up to two weeks out. `rows` is the part of this on `date`. */
      readonly upcoming: readonly Row[];
      /** The sailing for the big type: the one picked, else the first still makeable, which may be on a later day. */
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
  const plans: Row[] = found.map((s) => ({ ...planLeave(s, inputs, now), localDate: localDateOf(s.departure) }));

  const rows = plans.filter((p) => p.sailing.departure < endOfDay);
  const chosen = q.selectedDeparture === undefined ? undefined : rows.find((p) => p.sailing.departure.getTime() === q.selectedDeparture);
  const headline = chosen ?? plans.find((p) => p.verdict !== "too_late");
  return { kind: "ok", from, to, date, isToday, rule, rows, upcoming: plans, headline, picked: chosen !== undefined };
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
