/**
 * A GTFS schedule feed, reduced to what a ferry question needs: terminals,
 * which sailings call at them, and which days those sailings run.
 *
 * This file is the zip and CSV half. What the schedule means once parsed is in
 * schedule.ts, which has no dependencies and is shared with the web app.
 */
import { strFromU8, unzipSync } from "fflate";
import { parseCsv } from "./csv.js";
import { type Call, type Feed, type Route, type Service, type Terminal, type Trip, indexDepartures, slugify } from "./schedule.js";

export * from "./schedule.js";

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
  for (const row of table("trips.txt")) {
    const id = row["trip_id"];
    const routeId = row["route_id"];
    const serviceId = row["service_id"];
    const calls = id ? callsByTrip.get(id) : undefined;
    if (!id || !routeId || !serviceId || !calls || calls.length < 2 || !routes.has(routeId)) continue;
    calls.sort((a, b) => a.sequence - b.sequence);
    trips.push({ id, routeId, serviceId, calls });
  }
  const departuresFrom = indexDepartures(trips);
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

