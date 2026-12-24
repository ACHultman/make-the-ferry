/**
 * The schedule, once it is out of the zip: which sailings call where, on which
 * days, and what "the next one" means. Nothing in this file touches a file, a
 * socket or a zip, so the MCP server and the web app run the same code.
 */
import {
  type LocalDate,
  addDays,
  compactDate,
  localDateOf,
  serviceTimeToInstant,
  weekdayIndex,
} from "./time.js";

export interface Terminal {
  /** Stable slug derived from the name, e.g. "vancouver-tsawwassen". */
  readonly id: string;
  /** e.g. "Vancouver (Tsawwassen)" */
  readonly name: string;
  readonly lat: number | undefined;
  readonly lon: number | undefined;
  /** Other names the feed uses for the same place, e.g. "Duke Point (Nanaimo)". */
  readonly aliases: readonly string[];
}

export interface Route {
  readonly id: string;
  readonly name: string;
}

export interface Call {
  readonly terminalId: string;
  /** Seconds after "noon minus 12h" on the service day. May exceed 86400. */
  readonly arrival: number;
  readonly departure: number;
  readonly canBoard: boolean;
  readonly canAlight: boolean;
  /** pickup_type or drop_off_type 2/3: only by arrangement with the operator. */
  readonly byRequest: boolean;
}

export interface Trip {
  readonly id: string;
  readonly routeId: string;
  readonly serviceId: string;
  readonly calls: readonly Call[];
}

export interface Service {
  /** Monday first, as in calendar.txt. */
  readonly days: readonly boolean[];
  readonly start: string;
  readonly end: string;
  readonly added: Set<string>;
  readonly removed: Set<string>;
}

export interface FeedInfo {
  readonly agencyName: string;
  readonly publisherName: string;
  readonly version: string;
  /** Empty when the publisher states none, which is itself worth reporting. */
  readonly license: string;
  /** First and last dates the feed claims to cover, as YYYYMMDD. */
  readonly validFrom: string;
  readonly validTo: string;
}

export interface Feed {
  readonly info: FeedInfo;
  readonly terminals: ReadonlyMap<string, Terminal>;
  readonly routes: ReadonlyMap<string, Route>;
  readonly trips: readonly Trip[];
  readonly services: ReadonlyMap<string, Service>;
  /** Trips that board at a terminal, with the index of that call. */
  readonly departuresFrom: ReadonlyMap<string, readonly { trip: Trip; callIndex: number }[]>;
}

export interface Sailing {
  readonly route: Route;
  readonly from: Terminal;
  readonly to: Terminal;
  readonly departure: Date;
  readonly arrival: Date;
  readonly serviceDay: LocalDate;
  /** Terminals called at between `from` and `to`, in order. */
  readonly stops: readonly Terminal[];
  readonly byRequest: boolean;
}

export function slugify(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

export function serviceRunsOn(service: Service, date: LocalDate): boolean {
  const key = compactDate(date);
  if (service.removed.has(key)) return false;
  if (service.added.has(key)) return true;
  if (!service.start || !service.end) return false;
  return key >= service.start && key <= service.end && service.days[weekdayIndex(date)] === true;
}

/**
 * Which trips board where. Built once per feed. The order is the order of
 * `trips`, and findSailings keeps it for sailings that leave at the same
 * instant, so anything that rebuilds a Feed has to go through here.
 */
export function indexDepartures(trips: readonly Trip[]): Map<string, { trip: Trip; callIndex: number }[]> {
  const departuresFrom = new Map<string, { trip: Trip; callIndex: number }[]>();
  for (const trip of trips) {
    trip.calls.slice(0, -1).forEach((call, callIndex) => {
      if (!call.canBoard) return;
      const list = departuresFrom.get(call.terminalId) ?? [];
      list.push({ trip, callIndex });
      departuresFrom.set(call.terminalId, list);
    });
  }
  return departuresFrom;
}

/** Whether any service in the feed carries a date-specific exception. Holiday changes show up as these. */
export function hasDateExceptions(feed: Feed): boolean {
  return [...feed.services.values()].some((s) => s.added.size > 0 || s.removed.size > 0);
}

/** Whether a date falls inside the window the feed says it covers. */
export function covers(feed: Feed, date: LocalDate): boolean {
  const key = compactDate(date);
  return (!feed.info.validFrom || key >= feed.info.validFrom) && (!feed.info.validTo || key <= feed.info.validTo);
}

/** Terminals reachable from `from` without changing ferries. */
export function destinationsFrom(feed: Feed, from: Terminal): Map<string, { terminal: Terminal; routes: Set<string> }> {
  const out = new Map<string, { terminal: Terminal; routes: Set<string> }>();
  for (const { trip, callIndex } of feed.departuresFrom.get(from.id) ?? []) {
    const routeName = feed.routes.get(trip.routeId)?.name ?? trip.routeId;
    for (const call of trip.calls.slice(callIndex + 1)) {
      const terminal = feed.terminals.get(call.terminalId);
      if (!terminal || !call.canAlight || terminal.id === from.id) continue;
      const entry = out.get(terminal.id) ?? { terminal, routes: new Set<string>() };
      entry.routes.add(routeName);
      out.set(terminal.id, entry);
    }
  }
  return out;
}

export interface SailingQuery {
  readonly from: Terminal;
  /** Omit for every departure from `from`, each reported to its last stop. */
  readonly to?: Terminal | undefined;
  /** Earliest acceptable departure. */
  readonly notBefore: Date;
  readonly limit: number;
  /** How many service days past `notBefore` to search. Some routes sail weekly. */
  readonly horizonDays?: number;
}

/**
 * Direct sailings departing at or after an instant, earliest first.
 *
 * Service days are not calendar days: a sailing stamped 25:10 belongs to the
 * previous day's schedule and leaves at 01:10. So the search starts two
 * service days back (the feed's longest trips run past 32:00) and lets the
 * instant comparison decide.
 */
export function findSailings(feed: Feed, query: SailingQuery): Sailing[] {
  const candidates = feed.departuresFrom.get(query.from.id) ?? [];
  const firstDay = addDays(localDateOf(query.notBefore), -2);
  const days = 2 + (query.horizonDays ?? 7) + 1;
  const seen = new Set<string>();
  const found: Sailing[] = [];

  for (let offset = 0; offset < days; offset++) {
    const serviceDay = addDays(firstDay, offset);
    for (const { trip, callIndex } of candidates) {
      const service = feed.services.get(trip.serviceId);
      if (!service || !serviceRunsOn(service, serviceDay)) continue;
      const boarding = trip.calls[callIndex];
      if (!boarding) continue;
      const departure = serviceTimeToInstant(serviceDay, boarding.departure);
      if (departure < query.notBefore) continue;

      const alightIndex = query.to
        ? trip.calls.findIndex((c, i) => i > callIndex && c.terminalId === query.to?.id && c.canAlight)
        : trip.calls.length - 1;
      const alighting = trip.calls[alightIndex];
      const to = alighting && feed.terminals.get(alighting.terminalId);
      const route = feed.routes.get(trip.routeId);
      if (!alighting || !to || !route || to.id === query.from.id) continue;

      const arrival = serviceTimeToInstant(serviceDay, alighting.arrival);
      const key = `${departure.getTime()}|${arrival.getTime()}|${to.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      found.push({
        route,
        from: query.from,
        to,
        departure,
        arrival,
        serviceDay,
        stops: trip.calls
          .slice(callIndex + 1, alightIndex)
          .map((c) => feed.terminals.get(c.terminalId))
          .filter((t): t is Terminal => t !== undefined),
        byRequest: boarding.byRequest || alighting.byRequest,
      });
    }
  }
  return found.sort((a, b) => a.departure.getTime() - b.departure.getTime()).slice(0, query.limit);
}

export type TerminalMatch =
  | { readonly kind: "found"; readonly terminal: Terminal }
  | { readonly kind: "ambiguous"; readonly candidates: readonly Terminal[] }
  | { readonly kind: "none" };

const tokens = (text: string): string[] => slugify(text).split("-").filter(Boolean);

/**
 * Resolve what a person typed to a terminal. "tsawwassen" is enough;
 * "nanaimo" is three different terminals and comes back as a question.
 */
export function matchTerminal(feed: Feed, input: string): TerminalMatch {
  const wanted = tokens(input);
  if (wanted.length === 0) return { kind: "none" };
  const slug = wanted.join("-");
  const all = [...feed.terminals.values()];
  const exact = all.filter((t) => t.id === slug);
  const [only] = exact;
  if (only && exact.length === 1) return { kind: "found", terminal: only };

  // Whole words in order ("bella bella") beat scattered prefixes, which would
  // also match Bella Coola.
  const names = (t: Terminal): string[] => [t.name, ...t.aliases];
  const phrase = all.filter((t) => names(t).some((n) => `-${slugify(n)}-`.includes(`-${slug}-`)));
  const candidates =
    phrase.length > 0
      ? phrase
      : all.filter((t) => {
          const have = names(t).flatMap(tokens);
          return wanted.every((w) => have.some((h) => h.startsWith(w)));
        });
  const [first] = candidates;
  if (!first) return { kind: "none" };
  if (candidates.length === 1) return { kind: "found", terminal: first };
  return { kind: "ambiguous", candidates };
}
