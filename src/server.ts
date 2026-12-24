import { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { type CutoffRule, resolveCutoff } from "./cutoffs.js";
import { holidayWarning } from "./holidays.js";
import {
  type Feed,
  type Sailing,
  type Terminal,
  covers,
  destinationsFrom,
  findSailings,
  hasDateExceptions,
  matchTerminal,
} from "./gtfs.js";
import {
  CAVEAT_NO_BOOKING,
  CAVEAT_NO_EXCEPTIONS,
  CAVEAT_SCHEDULE_ONLY,
  leaveByInstant,
  minutesBetween,
  planLeave,
} from "./plan.js";
import { type FeedSnapshot, FeedUnavailableError } from "./source.js";
import {
  type LocalDate,
  ZONE,
  addDays,
  formatClock,
  formatDate,
  formatDay,
  formatDuration,
  formatIso,
  localDateOf,
  parseClock,
  parseDate,
  wallTimeToInstant,
} from "./time.js";
import { SERVER_NAME, SERVER_VERSION } from "./version.js";

export { SERVER_NAME, SERVER_VERSION };

export interface ServerDeps {
  /** The schedule, with a record of where it came from and when. */
  readonly loadFeed: () => Promise<FeedSnapshot>;
  readonly now?: () => Date;
}

/** A failure the caller can act on. Becomes an isError result, not a crash. */
class Refusal extends Error {}

/** What the model is told when the server itself is at fault. The details go to stderr. */
export const UNEXPECTED = "Something went wrong inside the server. The details are in its log (stderr), not here.";

const INSTRUCTIONS = [
  "Scheduled sailing times for BC Ferries routes, read from the operator's published GTFS schedule feed.",
  "Unofficial and not affiliated with BC Ferries.",
  "Schedules only: this server cannot see delays, cancellations, current conditions, fares, or how full a sailing is, and it cannot book anything.",
  "Do not tell anyone there is space on a sailing based on these results.",
  "All times are America/Vancouver. Every result says which feed version it came from and when that was last checked.",
].join(" ");

const READ_ONLY = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
} as const;

const terminalRef = z.object({
  id: z.string().describe("Stable terminal id. Accepted anywhere a terminal is asked for."),
  name: z.string(),
});

const sourceSchema = z
  .object({
    name: z.string(),
    publisher: z.string(),
    url: z.string(),
    license: z.string().describe("As stated in the feed. The publisher currently states none."),
    feed_version: z.string(),
    valid_from: z.string().describe("First date the feed covers, YYYY-MM-DD."),
    valid_to: z.string().describe("Last date the feed covers, YYYY-MM-DD."),
    downloaded_at: z.string().describe("When this copy of the feed was downloaded."),
    last_checked_at: z.string().describe("When the origin last confirmed this copy is current."),
    last_modified: z.string().nullable().describe("The origin's Last-Modified for the feed, if it sent one."),
    age_minutes: z.number().int().describe("Minutes since last_checked_at."),
    stale: z.boolean().describe("True when a refresh was due and failed."),
    stale_reason: z.string().nullable(),
  })
  .describe("Where the schedule came from and how old it is.");

const envelope = {
  as_of: z.string().describe("When this answer was computed."),
  timezone: z.literal(ZONE),
  source: sourceSchema,
  caveats: z.array(z.string()).describe("What this answer does not know. Pass these on."),
};

const holidayWarningSchema = z
  .object({
    holiday: z.string().describe("The BC public holiday the dates in this answer are close to."),
    holiday_date: z.string().describe("That holiday's date, YYYY-MM-DD."),
    title: z.string(),
    detail: z.string().describe("Why the times may be wrong and what to do about it. Pass this on before the times."),
  })
  .nullable()
  .describe(
    "Set when a date in this answer is within four days before to three days after a BC public holiday and the feed carries no date-specific exceptions. " +
      "The times are then the ordinary weekly ones and may not be the real ones. Null otherwise.",
  );

const sailingSchema = z.object({
  departs_at: z.string().describe("Scheduled departure, ISO 8601 with the Vancouver offset."),
  arrives_at: z.string(),
  departs_local: z.string().describe("HH:MM, Vancouver time."),
  arrives_local: z.string(),
  local_date: z.string().describe("Calendar date of the departure in Vancouver, YYYY-MM-DD."),
  duration_minutes: z.number().int(),
  from: terminalRef,
  to: terminalRef,
  route: z.string(),
  stops: z.array(z.string()).describe("Terminals called at on the way, in order. Empty for a direct crossing."),
  by_request: z.boolean().describe("True when the feed marks this call as by arrangement with the operator."),
});

const terminalInput = (role: string) =>
  z
    .string()
    .trim()
    .min(2)
    .max(80)
    .describe(`${role} terminal: an id from list_terminals, or enough of the name to be unambiguous ("tsawwassen", "swartz bay").`);

const dateInput = z
  .string()
  .trim()
  .max(40)
  .describe("Calendar date in Vancouver, YYYY-MM-DD. Defaults to today in Vancouver.");
const clockInput = (what: string) => z.string().trim().max(20).describe(`${what}, HH:MM on a 24-hour clock, Vancouver time.`);

/** Fixed locale, so the order does not depend on the machine the server runs on. */
const byName = (a: { name: string }, b: { name: string }): number => a.name.localeCompare(b.name, "en");

function iso(compact: string): string {
  return /^\d{8}$/.test(compact) ? `${compact.slice(0, 4)}-${compact.slice(4, 6)}-${compact.slice(6)}` : compact;
}

function describeSource(snapshot: FeedSnapshot, now: Date): z.infer<typeof sourceSchema> {
  const { feed, stamp } = snapshot;
  return {
    name: `${feed.info.agencyName || "Operator"} GTFS schedule feed`,
    publisher: feed.info.publisherName || "not stated",
    url: stamp.url,
    license: feed.info.license || "not stated by the publisher",
    feed_version: feed.info.version || "not stated",
    valid_from: iso(feed.info.validFrom),
    valid_to: iso(feed.info.validTo),
    downloaded_at: formatIso(stamp.downloadedAt),
    last_checked_at: formatIso(stamp.checkedAt),
    last_modified: stamp.lastModified ? formatIso(stamp.lastModified) : null,
    age_minutes: Math.max(0, minutesBetween(stamp.checkedAt, now)),
    stale: stamp.stale,
    stale_reason: stamp.staleReason ?? null,
  };
}

function sourceLine(source: z.infer<typeof sourceSchema>): string {
  const age = source.age_minutes < 1 ? "just now" : `${formatDuration(source.age_minutes)} ago`;
  return `Source: ${source.name}, version "${source.feed_version}", last checked ${age}.`;
}

function describeSailing(s: Sailing): z.infer<typeof sailingSchema> {
  return {
    departs_at: formatIso(s.departure),
    arrives_at: formatIso(s.arrival),
    departs_local: formatClock(s.departure),
    arrives_local: formatClock(s.arrival),
    local_date: formatDate(localDateOf(s.departure)),
    duration_minutes: minutesBetween(s.departure, s.arrival),
    from: { id: s.from.id, name: s.from.name },
    to: { id: s.to.id, name: s.to.name },
    route: s.route.name,
    stops: s.stops.map((t) => t.name),
    by_request: s.byRequest,
  };
}

function resolveTerminal(feed: Feed, input: string, role: string): Terminal {
  const match = matchTerminal(feed, input);
  if (match.kind === "found") return match.terminal;
  if (match.kind === "ambiguous") {
    const names = match.candidates.map((t) => `${t.name} (${t.id})`).join("; ");
    throw new Refusal(`"${input}" could be more than one ${role} terminal: ${names}. Say which.`);
  }
  throw new Refusal(`No terminal matches "${input}". Call list_terminals to see the ${feed.terminals.size} it knows.`);
}

function resolveDate(feed: Feed, input: string | undefined, now: Date): { date: LocalDate; isToday: boolean } {
  const today = localDateOf(now);
  const date = input === undefined ? today : parseDate(input);
  if (!date) throw new Refusal(`"${input}" is not a date. Use YYYY-MM-DD.`);
  if (!covers(feed, date)) {
    throw new Refusal(
      `The published schedule covers ${iso(feed.info.validFrom)} to ${iso(feed.info.validTo)}. ` +
        `${formatDate(date)} is outside that, so there is nothing honest to say about it yet.`,
    );
  }
  return { date, isToday: formatDate(date) === formatDate(today) };
}

function resolveClock(input: string, what: string): { hour: number; minute: number } {
  const clock = parseClock(input);
  if (!clock) throw new Refusal(`"${input}" is not a ${what}. Use HH:MM on a 24-hour clock, e.g. 15:00.`);
  return clock;
}

function requireConnection(feed: Feed, from: Terminal, to: Terminal): void {
  if (from.id === to.id) throw new Refusal(`${from.name} to ${to.name} is not a ferry trip.`);
  const destinations = destinationsFrom(feed, from);
  if (!destinations.has(to.id)) {
    const reachable = [...destinations.values()].map((d) => d.terminal.name).sort().join("; ");
    throw new Refusal(
      `The schedule has no direct sailing from ${from.name} to ${to.name}. ` +
        `From ${from.name} it sails to: ${reachable || "nowhere, according to this feed"}. ` +
        "This tool does not plan connections.",
    );
  }
}

export function createServer(deps: ServerDeps): McpServer {
  const now = deps.now ?? (() => new Date());
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION }, { instructions: INSTRUCTIONS });

  /** Run a tool body, turning expected failures into isError results. */
  async function answer<T extends { caveats: string[] }>(
    tool: string,
    body: (snapshot: FeedSnapshot, at: Date) => { data: Omit<T, "as_of" | "timezone" | "source"> & { caveats: string[] }; text: string[] },
  ) {
    try {
      const at = now();
      const snapshot = await deps.loadFeed();
      const { data, text } = body(snapshot, at);
      const source = describeSource(snapshot, at);

      const caveats = [...data.caveats];
      if (source.stale) {
        caveats.push(`The schedule could not be refreshed, so this uses the copy downloaded ${source.downloaded_at}. ${source.stale_reason ?? ""}`.trim());
      }
      const structuredContent = { ...data, caveats, as_of: formatIso(at), timezone: ZONE, source };
      const lines = [...text, "", ...caveats, sourceLine(source)];
      return { content: [{ type: "text" as const, text: lines.join("\n") }], structuredContent };
    } catch (error) {
      // Both of these were written to be read by the model: what was wrong, and what would be right.
      if (error instanceof Refusal || error instanceof FeedUnavailableError) {
        return { content: [{ type: "text" as const, text: error.message }], isError: true };
      }
      // Anything else is a bug. Rethrowing would hand the exception's message
      // to the model, which can do nothing with "Cannot read properties of
      // undefined" or a path under someone's home directory. The whole error
      // goes to stderr; the model is told the fault is the server's.
      console.error(`${SERVER_NAME}: unexpected error in ${tool}:`, error);
      return { content: [{ type: "text" as const, text: UNEXPECTED }], isError: true };
    }
  }

  /**
   * The same warning the web app shows, for the same dates: the day asked
   * about and the days of the sailings in the answer. One sentence for the
   * text, above the times, and one field for the structured result.
   */
  const holidayNote = (feed: Feed, dates: readonly LocalDate[]): { field: z.infer<typeof holidayWarningSchema>; lines: string[] } => {
    const warning = holidayWarning(hasDateExceptions(feed), dates);
    if (!warning) return { field: null, lines: [] };
    return {
      field: { holiday: warning.holiday.name, holiday_date: formatDate(warning.holiday.date), title: warning.title, detail: warning.detail },
      lines: [`${warning.title}. ${warning.detail}`, ""],
    };
  };

  const baseCaveats = (feed: Feed): string[] => {
    const caveats = [CAVEAT_SCHEDULE_ONLY];
    if (!hasDateExceptions(feed)) {
      caveats.push(CAVEAT_NO_EXCEPTIONS);
    }
    return caveats;
  };

  server.registerTool(
    "list_terminals",
    {
      title: "List ferry terminals",
      description:
        "List the ferry terminals in the published schedule and where each sails to directly. " +
        "Use it to find a terminal id, or to check whether two terminals are connected without a transfer.",
      inputSchema: z.strictObject({
        query: z
          .string()
          .trim()
          .max(80)
          .optional()
          .describe('Only terminals whose name contains this, e.g. "nanaimo" or "salt spring".'),
      }),
      outputSchema: z.object({
        terminals: z.array(
          z.object({
            id: z.string(),
            name: z.string(),
            latitude: z.number().nullable(),
            longitude: z.number().nullable(),
            sails_to: z.array(terminalRef.extend({ routes: z.array(z.string()) })),
          }),
        ),
        ...envelope,
      }),
      annotations: READ_ONLY,
    },
    ({ query }) =>
      answer("list_terminals", (snapshot) => {
        const { feed } = snapshot;
        const needle = (query ?? "").toLowerCase();
        const terminals = [...feed.terminals.values()]
          .filter((t) => [t.name, t.id, ...t.aliases].some((n) => n.toLowerCase().includes(needle)))
          .sort(byName)
          .map((t) => ({
            id: t.id,
            name: t.name,
            latitude: t.lat ?? null,
            longitude: t.lon ?? null,
            sails_to: [...destinationsFrom(feed, t).values()]
              .map((d) => ({ id: d.terminal.id, name: d.terminal.name, routes: [...d.routes].sort() }))
              .sort(byName),
          }))
          // A terminal nothing departs from in this feed version is not much use to list.
          .filter((t) => t.sails_to.length > 0);
        if (terminals.length === 0) {
          throw new Refusal(`No terminal name contains "${query}". Call list_terminals with no query to see all ${feed.terminals.size}.`);
        }
        const text = terminals.map(
          (t) => `${t.name} [${t.id}]\n  sails to: ${t.sails_to.map((d) => d.name).join("; ")}`,
        );
        return { data: { terminals, caveats: ["Direct sailings only. Connections are not planned."] }, text };
      }),
  );

  server.registerTool(
    "next_sailings",
    {
      title: "Next scheduled sailings",
      description:
        "Scheduled departures between two terminals. With no date, the next few from now. " +
        "With a date, that day's sailings. Scheduled times only: it does not know about delays, " +
        "cancellations, or whether a sailing is full.",
      inputSchema: z.strictObject({
        from: terminalInput("Departure"),
        to: terminalInput("Arrival").optional().describe("Arrival terminal. Omit for every departure from `from`."),
        date: dateInput.optional(),
        after: clockInput("Only sailings departing at or after this time").optional(),
        limit: z
          .number()
          .int()
          .min(1)
          .max(40)
          .optional()
          .describe("Most sailings to return. Defaults to 5 from now, or the whole day when a date is given."),
      }),
      outputSchema: z.object({
        from: terminalRef,
        to: terminalRef.nullable(),
        searched_from: z.string().describe("Earliest departure considered."),
        whole_day: z.boolean().describe("True when the answer is limited to one calendar date."),
        sailings: z.array(sailingSchema.extend({ departs_in_minutes: z.number().int() })),
        next_after: sailingSchema.nullable().describe("When nothing sails in the window: the next sailing that does."),
        holiday_warning: holidayWarningSchema,
        ...envelope,
      }),
      annotations: READ_ONLY,
    },
    (input) =>
      answer("next_sailings", (snapshot, at) => {
        const { feed } = snapshot;
        const from = resolveTerminal(feed, input.from, "departure");
        const to = input.to === undefined ? undefined : resolveTerminal(feed, input.to, "arrival");
        if (to) requireConnection(feed, from, to);
        const { date, isToday } = resolveDate(feed, input.date, at);
        const wholeDay = input.date !== undefined;

        let start: Date;
        if (input.after !== undefined) {
          const clock = resolveClock(input.after, "time");
          start = wallTimeToInstant(date, clock.hour, clock.minute);
        } else {
          start = isToday ? at : wallTimeToInstant(date, 0, 0);
        }
        const endOfDay = wallTimeToInstant(addDays(date, 1), 0, 0);

        const limit = input.limit ?? (wholeDay ? 40 : 5);
        const found = findSailings(feed, { from, to, notBefore: start, limit: limit + 1, horizonDays: 14 });
        const inWindow = wholeDay ? found.filter((s) => s.departure < endOfDay) : found;
        const sailings = inWindow.slice(0, limit);
        const nextAfter = sailings.length === 0 ? found[0] : undefined;

        const heading =
          `${from.name} to ${to ? to.name : "anywhere"}, ` +
          (wholeDay ? `${formatDay(date)}${input.after ? ` from ${formatClock(start)}` : ""}` : `from ${formatDay(date)} ${formatClock(start)}`);
        const holiday = holidayNote(feed, [date, ...[...sailings, ...(nextAfter ? [nextAfter] : [])].map((s) => localDateOf(s.departure))]);
        const text = [heading, "", ...holiday.lines];
        let lastDate = formatDate(date);
        for (const s of sailings) {
          const local = formatDate(localDateOf(s.departure));
          if (local !== lastDate) {
            text.push(`${formatDay(localDateOf(s.departure))}:`);
            lastDate = local;
          }
          const via = s.stops.length > 0 ? `, via ${s.stops.map((t) => t.name).join(", ")}` : "";
          const dest = to ? "" : ` to ${s.to.name}`;
          const request = s.byRequest ? " (by request: call the operator)" : "";
          text.push(
            `${formatClock(s.departure)}${dest}, arrives ${formatClock(s.arrival)} ` +
              `(${formatDuration(minutesBetween(s.departure, s.arrival))}${via})${request}`,
          );
        }
        if (sailings.length === 0) {
          text.push(wholeDay ? "Nothing scheduled in that window." : "Nothing scheduled in the next two weeks.");
          if (nextAfter) {
            text.push(`The next one is ${formatDay(localDateOf(nextAfter.departure))} at ${formatClock(nextAfter.departure)}.`);
          }
        }

        return {
          data: {
            from: { id: from.id, name: from.name },
            to: to ? { id: to.id, name: to.name } : null,
            searched_from: formatIso(start),
            whole_day: wholeDay,
            sailings: sailings.map((s) => ({ ...describeSailing(s), departs_in_minutes: minutesBetween(at, s.departure) })),
            next_after: nextAfter ? describeSailing(nextAfter) : null,
            holiday_warning: holiday.field,
            caveats: baseCaveats(feed),
          },
          text,
        };
      }),
  );

  const cutoffSchema = z.object({
    closes_minutes_before: z.number().int(),
    opens_minutes_before: z.number().int().nullable(),
    basis: z
      .enum(["terminal", "typical", "caller"])
      .describe("terminal: transcribed from the operator's page for this terminal. typical: an assumed fallback. caller: you supplied it."),
    rule: z.string(),
    source_url: z.string().nullable(),
    as_read: z.string().nullable().describe("Date of the published page the figure was read from. Not live."),
  });

  server.registerTool(
    "leave_by",
    {
      title: "When to leave for the ferry",
      description:
        "Work backwards from a scheduled sailing to the time you have to leave: departure, minus the terminal's " +
        "check-in cutoff, minus your drive, minus a buffer. Answers \"should I leave now?\" and \"can I still make the 3:00?\". " +
        "Drive time is yours to supply; this tool knows nothing about traffic. Making the cutoff without a booking does not mean there is room.",
      inputSchema: z.strictObject({
        from: terminalInput("Departure"),
        to: terminalInput("Arrival"),
        drive_minutes: z.number().min(0).max(1440).describe("Minutes from where you are to the terminal, by your own estimate."),
        travel_mode: z.enum(["vehicle", "foot"]).optional().describe("Driving on, or walking on. Defaults to vehicle."),
        has_booking: z.boolean().optional().describe("Whether you hold a booking for the sailing. Defaults to false."),
        sailing_time: clockInput("A specific scheduled departure to aim for").optional(),
        date: dateInput.optional(),
        buffer_minutes: z
          .number()
          .min(0)
          .max(240)
          .optional()
          .describe("Slack for the line at the booth, parking, and being wrong about the drive. Defaults to 10."),
        cutoff_minutes: z
          .number()
          .int()
          .min(0)
          .max(240)
          .optional()
          .describe("Override the check-in cutoff, in minutes before departure, if you know the terminal's current figure."),
      }),
      outputSchema: z.object({
        from: terminalRef,
        to: terminalRef,
        travel_mode: z.enum(["vehicle", "foot"]),
        has_booking: z.boolean(),
        drive_minutes: z.number(),
        buffer_minutes: z.number(),
        cutoff: cutoffSchema,
        options: z.array(
          sailingSchema.extend({
            check_in_closes_at: z.string(),
            leave_by: z.string().describe("Latest time to leave and still reach the booth before the cutoff."),
            leave_by_local: z.string(),
            leave_no_earlier_than: z
              .string()
              .nullable()
              .describe("With a booking: leave before this and you arrive before check-in opens."),
            leave_in_minutes: z.number().int().describe("Minutes from now until leave_by. Negative means that time has passed."),
            verdict: z.enum(["too_late", "leave_now", "on_time"]),
          }),
        ),
        recommended: z
          .number()
          .int()
          .nullable()
          .describe("Index into options of the first sailing still makeable, or null if none is."),
        holiday_warning: holidayWarningSchema,
        ...envelope,
      }),
      annotations: READ_ONLY,
    },
    (input) =>
      answer("leave_by", (snapshot, at) => {
        const { feed } = snapshot;
        const from = resolveTerminal(feed, input.from, "departure");
        const to = resolveTerminal(feed, input.to, "arrival");
        requireConnection(feed, from, to);
        const { date, isToday } = resolveDate(feed, input.date, at);
        const mode = input.travel_mode ?? "vehicle";
        const hasBooking = input.has_booking ?? false;
        const buffer = input.buffer_minutes ?? 10;

        const rule: CutoffRule = resolveCutoff({
          fromName: from.name,
          toName: to.name,
          mode,
          hasBooking,
          overrideMinutes: input.cutoff_minutes,
        });
        if (rule.notOffered) throw new Refusal(`${rule.notOffered} Ask again with has_booking: true.`);

        const inputs = { rule, driveMinutes: input.drive_minutes, bufferMinutes: buffer };
        const leaveBy = (s: Sailing): Date => leaveByInstant(s.departure, inputs);

        let sailings: Sailing[];
        if (input.sailing_time !== undefined) {
          const clock = resolveClock(input.sailing_time, "sailing time");
          const wanted = wallTimeToInstant(date, clock.hour, clock.minute);
          const found = findSailings(feed, { from, to, notBefore: wanted, limit: 2, horizonDays: 14 });
          const [first] = found;
          if (!first || first.departure.getTime() !== wanted.getTime()) {
            const day = findSailings(feed, { from, to, notBefore: wallTimeToInstant(date, 0, 0), limit: 40, horizonDays: 1 })
              .filter((s) => formatDate(localDateOf(s.departure)) === formatDate(date))
              .map((s) => formatClock(s.departure));
            throw new Refusal(
              `There is no ${formatClock(wanted)} sailing from ${from.name} to ${to.name} on ${formatDay(date)}. ` +
                (day.length > 0 ? `Scheduled that day: ${day.join(", ")}.` : "Nothing is scheduled that day."),
            );
          }
          sailings = found;
        } else {
          const start = isToday ? at : wallTimeToInstant(date, 0, 0);
          const found = findSailings(feed, { from, to, notBefore: start, limit: 40, horizonDays: 14 });
          // Show what is about to leave without you, then the first one that will not.
          const firstMakeable = found.findIndex((s) => leaveBy(s) >= at);
          const end = firstMakeable === -1 ? 3 : Math.max(3, firstMakeable + 1);
          sailings = found.slice(Math.max(0, end - 3), end);
        }
        if (sailings.length === 0) {
          throw new Refusal(`Nothing is scheduled from ${from.name} to ${to.name} in the two weeks from ${formatDay(date)}.`);
        }

        const today = formatDate(localDateOf(at));
        const clock = (instant: Date): string => {
          const local = localDateOf(instant);
          return formatDate(local) === today ? formatClock(instant) : `${formatDay(local)} ${formatClock(instant)}`;
        };

        const plans = sailings.map((sailing) => planLeave(sailing, inputs, at));
        const recommended = plans.findIndex((p) => p.verdict !== "too_late");

        const holiday = holidayNote(feed, [date, ...sailings.map((s) => localDateOf(s.departure))]);
        const text = [
          `${from.name} to ${to.name}, ${mode === "vehicle" ? "driving on" : "walking on"}, ${hasBooking ? "with" : "without"} a booking.`,
          "",
          ...holiday.lines,
        ];
        for (const p of plans) {
          const sailing = clock(p.sailing.departure);
          if (p.verdict === "too_late") {
            text.push(`${sailing}: too late. You needed to leave by ${clock(p.by)}, ${formatDuration(p.leaveIn)} ago.`);
            continue;
          }
          const urgency = p.verdict === "leave_now" ? "Leave now." : `That is in ${formatDuration(p.leaveIn)}.`;
          const early = p.earliest ? ` Not before ${clock(p.earliest)}, or you arrive before check-in opens.` : "";
          text.push(`${sailing}: leave by ${clock(p.by)}. ${urgency}${early}`);
        }
        text.push(
          "",
          `Working: departure, minus ${rule.closesMinutes} min cutoff, minus ${input.drive_minutes} min drive, minus ${buffer} min buffer.`,
          rule.text + (rule.asRead ? ` (Operator's terminal page, as read ${rule.asRead}. Not live.)` : ""),
        );

        const caveats = baseCaveats(feed);
        if (!hasBooking && mode === "vehicle") {
          caveats.unshift(CAVEAT_NO_BOOKING);
        }

        return {
          data: {
            from: { id: from.id, name: from.name },
            to: { id: to.id, name: to.name },
            travel_mode: mode,
            has_booking: hasBooking,
            drive_minutes: input.drive_minutes,
            buffer_minutes: buffer,
            cutoff: {
              closes_minutes_before: rule.closesMinutes,
              opens_minutes_before: rule.opensMinutes ?? null,
              basis: rule.basis,
              rule: rule.text,
              source_url: rule.sourceUrl ?? null,
              as_read: rule.asRead ?? null,
            },
            options: plans.map((p) => ({
              ...describeSailing(p.sailing),
              check_in_closes_at: formatIso(p.checkInCloses),
              leave_by: formatIso(p.by),
              leave_by_local: formatClock(p.by),
              leave_no_earlier_than: p.earliest ? formatIso(p.earliest) : null,
              leave_in_minutes: p.leaveIn,
              verdict: p.verdict,
            })),
            recommended: recommended === -1 ? null : recommended,
            holiday_warning: holiday.field,
            caveats,
          },
          text,
        };
      }),
  );

  return server;
}
