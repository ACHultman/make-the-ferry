/**
 * A GTFS schedule feed, reduced to what a ferry question needs: terminals,
 * which sailings call at them, and which days those sailings run.
 */
import { strFromU8, unzipSync } from "fflate";
import { parseCsv } from "./csv.js";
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

interface Call {
  readonly terminalId: string;
  /** Seconds after "noon minus 12h" on the service day. May exceed 86400. */
  readonly arrival: number;
  readonly departure: number;
  readonly canBoard: boolean;
  readonly canAlight: boolean;
  /** pickup_type or drop_off_type 2/3: only by arrangement with the operator. */
  readonly byRequest: boolean;
}

interface Trip {
  readonly id: string;
  readonly routeId: string;
  readonly serviceId: string;
  readonly calls: readonly Call[];
}

interface Service {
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

export class FeedFormatError extends Error {
  override readonly name = "FeedFormatError";
}

const REQUIRED = ["stops.txt", "routes.txt", "trips.txt", "stop_times.txt"] as const;
const OPTIONAL = ["agency.txt", "feed_info.txt", "calendar.txt", "calendar_dates.txt"] as const;
const MAX_FILE_BYTES = 64 * 1024 * 1024;

/** "25:10:00" -> 90600. GTFS hours are not bounded by 24. */
export function parseGtfsTime(text: string): number | undefined {
  const m = /^(\d{1,3}):([0-5]\d):([0-5]\d)$/.exec(text);
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : undefined;
}

function cleanTerminalName(name: string): string {
  return name
    .replace(/\s+(Ferry\s+)?Terminal\b/i, "")
    .replace(/\s+Berth\s+\w+$/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function slugify(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

export function parseFeed(zip: Uint8Array): Feed {
  const wanted = new Set<string>([...REQUIRED, ...OPTIONAL]);
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(zip, {
      filter: (file) => wanted.has(file.name) && file.originalSize <= MAX_FILE_BYTES,
    });
  } catch (cause) {
    throw new FeedFormatError("The schedule feed is not a readable zip archive.", { cause });
  }
  const table = (name: string): Record<string, string>[] => {
    const bytes = files[name];
    return bytes ? parseCsv(strFromU8(bytes)) : [];
  };
  for (const name of REQUIRED) {
    if (!files[name]) throw new FeedFormatError(`The schedule feed is missing ${name}.`);
  }

  // Terminals. A parent station is a terminal; so is a stop with no parent.
  // Berths and platforms fold into their parent.
  const stopRows = table("stops.txt");
  const terminals = new Map<string, Terminal & { aliases: string[] }>();
  const terminalOfStop = new Map<string, string>();
  const terminalIdByStation = new Map<string, string>();
  const isStation = (row: Record<string, string>): boolean =>
    row["location_type"] === "1" || !row["parent_station"];
  for (const row of stopRows.filter(isStation)) {
    const stopId = row["stop_id"];
    if (!stopId) continue;
    const name = cleanTerminalName(row["stop_name"] ?? stopId);
    let id = slugify(name) || stopId;
    if (terminals.has(id)) id = `${id}-${stopId}`;
    const lat = Number.parseFloat(row["stop_lat"] ?? "");
    const lon = Number.parseFloat(row["stop_lon"] ?? "");
    terminals.set(id, {
      id,
      name,
      lat: Number.isFinite(lat) ? lat : undefined,
      lon: Number.isFinite(lon) ? lon : undefined,
      aliases: [],
    });
    terminalIdByStation.set(stopId, id);
    terminalOfStop.set(stopId, id);
  }
  for (const row of stopRows.filter((r) => !isStation(r))) {
    const terminalId = terminalIdByStation.get(row["parent_station"] ?? "");
    if (!row["stop_id"] || !terminalId) continue;
    terminalOfStop.set(row["stop_id"], terminalId);
    const terminal = terminals.get(terminalId);
    const alias = cleanTerminalName(row["stop_name"] ?? "");
    if (terminal && alias && alias !== terminal.name && !terminal.aliases.includes(alias)) terminal.aliases.push(alias);
  }

  const routes = new Map<string, Route>();
  for (const row of table("routes.txt")) {
    const id = row["route_id"];
    if (!id) continue;
    routes.set(id, { id, name: row["route_long_name"] || row["route_short_name"] || id });
  }

  const services = new Map<string, Service>();
  const service = (id: string): Service => {
    let s = services.get(id);
    if (!s) {
      s = { days: Array<boolean>(7).fill(false), start: "", end: "", added: new Set(), removed: new Set() };
      services.set(id, s);
    }
    return s;
  };
  const dayColumns = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
  for (const row of table("calendar.txt")) {
    const id = row["service_id"];
    if (!id) continue;
    services.set(id, {
      ...service(id),
      days: dayColumns.map((d) => row[d] === "1"),
      start: row["start_date"] ?? "",
      end: row["end_date"] ?? "",
    });
  }
  for (const row of table("calendar_dates.txt")) {
    const id = row["service_id"];
    const date = row["date"];
    if (!id || !date) continue;
    if (row["exception_type"] === "1") service(id).added.add(date);
    else if (row["exception_type"] === "2") service(id).removed.add(date);
  }

  const callsByTrip = new Map<string, (Call & { sequence: number })[]>();
  for (const row of table("stop_times.txt")) {
    const tripId = row["trip_id"];
    const terminalId = terminalOfStop.get(row["stop_id"] ?? "");
    const departure = parseGtfsTime(row["departure_time"] ?? "") ?? parseGtfsTime(row["arrival_time"] ?? "");
    const arrival = parseGtfsTime(row["arrival_time"] ?? "") ?? departure;
    // An untimed or unplaceable call cannot answer "when does it leave".
    if (!tripId || !terminalId || departure === undefined || arrival === undefined) continue;
    const pickup = row["pickup_type"] || "0";
    const dropOff = row["drop_off_type"] || "0";
    const calls = callsByTrip.get(tripId) ?? [];
    calls.push({
      terminalId,
      arrival,
      departure,
      canBoard: pickup !== "1",
      canAlight: dropOff !== "1",
      byRequest: pickup === "2" || pickup === "3" || dropOff === "2" || dropOff === "3",
      sequence: Number(row["stop_sequence"] ?? 0),
    });
    callsByTrip.set(tripId, calls);
  }

  const trips: Trip[] = [];
  const departuresFrom = new Map<string, { trip: Trip; callIndex: number }[]>();
  for (const row of table("trips.txt")) {
    const id = row["trip_id"];
    const routeId = row["route_id"];
    const serviceId = row["service_id"];
    const calls = id ? callsByTrip.get(id) : undefined;
    if (!id || !routeId || !serviceId || !calls || calls.length < 2 || !routes.has(routeId)) continue;
    calls.sort((a, b) => a.sequence - b.sequence);
    const trip: Trip = { id, routeId, serviceId, calls };
    trips.push(trip);
    calls.slice(0, -1).forEach((call, callIndex) => {
      if (!call.canBoard) return;
      const list = departuresFrom.get(call.terminalId) ?? [];
      list.push({ trip, callIndex });
      departuresFrom.set(call.terminalId, list);
    });
  }
  if (trips.length === 0) throw new FeedFormatError("The schedule feed contains no usable sailings.");

  const feedInfo = table("feed_info.txt")[0] ?? {};
  const agency = table("agency.txt")[0] ?? {};
  const bounded = [...services.values()].filter((s) => s.start && s.end);
  const calendarStart = bounded.map((s) => s.start).sort()[0] ?? "";
  const calendarEnd = bounded.map((s) => s.end).sort().at(-1) ?? "";

  return {
    info: {
      agencyName: agency["agency_name"] ?? "",
      publisherName: feedInfo["feed_publisher_name"] ?? "",
      version: feedInfo["feed_version"] ?? "",
      license: feedInfo["feed_license"] ?? "",
      validFrom: feedInfo["feed_start_date"] || calendarStart,
      validTo: feedInfo["feed_end_date"] || calendarEnd,
    },
    terminals,
    routes,
    trips,
    services,
    departuresFrom,
  };
}

export function serviceRunsOn(service: Service, date: LocalDate): boolean {
  const key = compactDate(date);
  if (service.removed.has(key)) return false;
  if (service.added.has(key)) return true;
  if (!service.start || !service.end) return false;
  return key >= service.start && key <= service.end && service.days[weekdayIndex(date)] === true;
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
