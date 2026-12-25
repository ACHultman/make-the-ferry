/**
 * Working back from a sailing to the time you have to leave.
 *
 * departure, minus the check-in cutoff, minus the trip to the terminal, minus
 * a buffer. The MCP server's leave_by tool and the web app both call this, so
 * they cannot disagree about the arithmetic or about what "too late" means.
 */
import type { CutoffRule } from "./cutoffs.js";
import type { Sailing } from "./schedule.js";

export type Verdict = "too_late" | "leave_now" | "on_time";

/** At or under this many whole minutes to spare, the answer is "leave now". */
export const LEAVE_NOW_WITHIN_MINUTES = 5;

export interface LeaveInputs {
  readonly rule: Pick<CutoffRule, "closesMinutes" | "opensMinutes">;
  /** Minutes from where you are to the terminal. Yours to supply. */
  readonly driveMinutes: number;
  readonly bufferMinutes: number;
}

/** The sum for one departure time, whoever supplied it. */
export interface DeparturePlan {
  /** Latest time to leave and still reach the booth before the cutoff. */
  readonly by: Date;
  /** Whole minutes from `at` until `by`, rounded down. Negative once it has passed. */
  readonly leaveIn: number;
  /** With a booking: leave before this and you arrive before check-in opens. */
  readonly earliest: Date | undefined;
  readonly checkInCloses: Date;
  readonly verdict: Verdict;
}

export interface LeavePlan extends DeparturePlan {
  readonly sailing: Sailing;
}

/** Said with every answer, by the server and on the page. */
export const CAVEAT_SCHEDULE_ONLY = "Scheduled times only. No delays, cancellations, or how full a sailing is.";
export const CAVEAT_NO_EXCEPTIONS = "This feed version carries no date-specific exceptions, so holiday changes will not show.";
export const CAVEAT_UNCONFIRMED =
  "Times from the schedule file are expected, not confirmed. When I compared it with BC Ferries' site on 24 December 2026 it was wrong about the busiest route on most days.";
export const CAVEAT_NO_BOOKING = "Making the cutoff without a booking gets you into the line-up. It does not get you onto the boat.";

export function minutesBetween(from: Date, to: Date): number {
  return Math.floor((to.getTime() - from.getTime()) / 60_000);
}

export function leaveByInstant(departure: Date, inputs: LeaveInputs): Date {
  return new Date(departure.getTime() - leadMinutes(inputs) * 60_000);
}

/** Minutes before a departure that you have to leave: cutoff, plus the trip, plus the buffer. */
export function leadMinutes(inputs: LeaveInputs): number {
  return inputs.rule.closesMinutes + inputs.driveMinutes + inputs.bufferMinutes;
}

/** The sum for a departure time. The time can be one a person read off the operator's page, which the feed may not list. */
export function planDeparture(departure: Date, inputs: LeaveInputs, at: Date): DeparturePlan {
  const by = leaveByInstant(departure, inputs);
  const leaveIn = minutesBetween(at, by);
  const opens = inputs.rule.opensMinutes;
  return {
    by,
    leaveIn,
    earliest: opens === undefined ? undefined : new Date(departure.getTime() - (opens + inputs.driveMinutes) * 60_000),
    checkInCloses: new Date(departure.getTime() - inputs.rule.closesMinutes * 60_000),
    verdict: leaveIn < 0 ? "too_late" : leaveIn <= LEAVE_NOW_WITHIN_MINUTES ? "leave_now" : "on_time",
  };
}

export function planLeave(sailing: Sailing, inputs: LeaveInputs, at: Date): LeavePlan {
  return { sailing, ...planDeparture(sailing.departure, inputs, at) };
}
