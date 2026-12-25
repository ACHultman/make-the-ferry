/**
 * The sentences on the page that are made from numbers. Kept apart from the
 * DOM so they can be tested without one.
 */
import type { CutoffRule } from "../../../src/cutoffs.js";
import { type LocalDate, addDays, formatClock, formatDate, formatDay, formatDuration, localDateOf, parseDate } from "../../../src/time.js";
import type { Row } from "./view.js";

const pad = (n: number): string => String(n).padStart(2, "0");

/** "1 h 12 min 05 s", "12 min 05 s", "2 days 3 h". Never negative: callers decide what a past time means. */
export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(total / 86_400);
  const hours = Math.floor((total % 86_400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (days > 0) return `${days} ${days === 1 ? "day" : "days"} ${hours} h`;
  if (hours > 0) return `${hours} h ${pad(minutes)} min ${pad(seconds)} s`;
  return `${minutes} min ${pad(seconds)} s`;
}

/** "", "tomorrow", or "Sat 26 Dec": how to name a date next to today. */
export function dayWord(date: LocalDate, today: LocalDate): string {
  if (formatDate(date) === formatDate(today)) return "";
  if (formatDate(date) === formatDate(addDays(today, 1))) return "tomorrow";
  if (formatDate(date) === formatDate(addDays(today, -1))) return "yesterday";
  return formatDay(date);
}

/** "13:40", or "13:40 tomorrow" when the instant is not on `today`. */
export function clockOn(instant: Date, today: LocalDate): string {
  const word = dayWord(localDateOf(instant), today);
  return word ? `${formatClock(instant)} ${word}` : formatClock(instant);
}

/** "Thu 26 Nov 2026" from the feed's 20261126. */
export function longDay(compact: string): string {
  const date = parseDate(compact);
  return date ? `${formatDay(date)} ${date.year}` : compact;
}

/** The working, in the order the subtraction happens. */
export function working(row: Row, rule: CutoffRule, travelMinutes: number, bufferMinutes: number): string {
  return (
    `${formatClock(row.departure)} sailing, minus ${rule.closesMinutes} min check-in cutoff, ` +
    `minus ${travelMinutes} min travel, minus ${bufferMinutes} min buffer.`
  );
}

/**
 * The cutoff rule as the page states it. The rule text is the server's. The
 * one sentence that tells an MCP caller which parameter to pass is reworded
 * for a person with a form in front of them.
 */
export function cutoffSentence(rule: CutoffRule): string {
  const text = rule.text.replace("or pass cutoff_minutes.", "or set your own below.");
  if (rule.basis === "terminal" && rule.asRead) return `${text} Read from BC Ferries’ site on ${rule.asRead}. Not live.`;
  return text;
}

/** One sentence for a screen reader when the answer changes. */
export function spoken(row: Row | undefined, now: Date, lead: number): string {
  if (!row) return "No sailing to aim for.";
  const today = localDateOf(now);
  const sailing = clockOn(row.departure, today);
  if (!row.confirmed) {
    return `Not confirmed. The schedule file expects a ${sailing} sailing. Check it with BC Ferries. You need to leave ${formatDuration(lead)} before the sailing you confirm.`;
  }
  if (row.verdict === "too_late") return `Too late for the ${sailing} sailing. You needed to leave by ${clockOn(row.by, today)}.`;
  if (row.verdict === "leave_now") return `Leave now for the ${sailing} sailing. Leave by ${clockOn(row.by, today)}.`;
  return `Leave by ${clockOn(row.by, today)} for the ${sailing} sailing. That is in ${formatDuration(row.leaveIn)}.`;
}
