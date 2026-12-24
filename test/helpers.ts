import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { strToU8, zipSync } from "fflate";
import { type Feed, parseFeed } from "../src/gtfs.js";
import type { FeedSnapshot } from "../src/source.js";

/**
 * The two protocol eras a server has to serve today. The SDK client defaults
 * to the 2025 handshake, so a test that does not ask for 2026-07-28 never
 * sends a single request in it.
 */
export const ERAS = [
  { era: "2026-07-28", mode: { pin: "2026-07-28" }, negotiated: "2026-07-28" },
  { era: "the 2025 handshake", mode: "legacy", negotiated: "2025-11-25" },
] as const;
export type Era = (typeof ERAS)[number];

export const FIXTURE_PATH = fileURLToPath(new URL("./fixtures/feed-2026-11-26.zip", import.meta.url));

/** A trimmed recording of the real feed: eight routes, version 26-Nov-2026. */
export function recordedFeedBytes(): Uint8Array {
  return readFileSync(FIXTURE_PATH);
}

export function recordedFeed(): Feed {
  return parseFeed(recordedFeedBytes());
}

/** Build a GTFS zip from CSV text, one entry per file. */
export function zipOf(files: Record<string, string>): Uint8Array {
  return zipSync(Object.fromEntries(Object.entries(files).map(([name, text]) => [name, strToU8(text.trim() + "\n")])));
}

/**
 * A small invented network for the cases the real feed does not happen to
 * contain this season: a three-stop route, a sailing that leaves after
 * midnight on the previous day's schedule, a one-off extra sailing, a
 * cancelled day, a stop you have to phone ahead for, and a berth that folds
 * into its terminal.
 */
export const SYNTHETIC: Record<string, string> = {
  "agency.txt": `
agency_id,agency_name,agency_url,agency_timezone
1,Test Ferries,https://example.test,America/Vancouver`,
  "feed_info.txt": `
feed_publisher_name,feed_publisher_url,feed_lang,feed_version,feed_license,feed_start_date,feed_end_date
"Test Publisher, Inc.",https://example.test,en,test-1,,20250101,20271231`,
  "stops.txt": `
stop_id,stop_name,stop_lat,stop_lon,location_type,parent_station
A,Alder Bay Ferry Terminal,49.0,-123.0,1,
A1,Alder Bay Berth 1,49.0,-123.0,0,A
B,Birch Island,49.1,-123.1,0,
C,"Cedar Cove (North) Ferry Terminal",49.2,-123.2,1,
C1,Cedar Cove,49.2,-123.2,0,C
D,Cedar Point,49.3,-123.3,0,`,
  "routes.txt": `
route_id,route_long_name,route_type
R1,Alder Bay - Birch Island - Cedar Cove,4
R2,Alder Bay - Cedar Point,4`,
  "calendar.txt": `
service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date
DAILY,1,1,1,1,1,1,1,20250101,20271231
WEEKDAY,1,1,1,1,1,0,0,20250101,20271231
FRIDAY,0,0,0,0,1,0,0,20250101,20271231`,
  "calendar_dates.txt": `
service_id,date,exception_type
DAILY,20260701,2
EXTRA,20260701,1`,
  "trips.txt": `
route_id,service_id,trip_id
R1,DAILY,afternoon
R1,WEEKDAY,morning
R1,FRIDAY,late
R1,EXTRA,holiday
R2,DAILY,flagstop
R1,DAILY,return`,
  "stop_times.txt": `
trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type
afternoon,15:00:00,15:00:00,A1,1,0,0
afternoon,15:40:00,15:45:00,B,2,0,0
afternoon,16:30:00,16:30:00,C1,3,0,0
morning,07:00:00,07:00:00,A1,1,0,0
morning,08:20:00,08:20:00,C1,2,0,0
late,25:10:00,25:10:00,A1,1,0,0
late,26:30:00,26:30:00,C1,2,0,0
holiday,11:00:00,11:00:00,A1,1,0,0
holiday,12:20:00,12:20:00,C1,2,0,0
flagstop,10:00:00,10:00:00,A1,1,0,0
flagstop,10:30:00,10:30:00,D,2,2,2
return,18:00:00,18:00:00,C1,1,0,0
return,19:20:00,19:20:00,A1,2,0,0`,
};

export function syntheticFeed(overrides: Record<string, string> = {}): Feed {
  return parseFeed(zipOf({ ...SYNTHETIC, ...overrides }));
}

export function snapshotOf(feed: Feed, at: Date, stale?: string): FeedSnapshot {
  return {
    feed,
    stamp: {
      url: "https://feed.example.test/gtfs.zip",
      downloadedAt: new Date(at.getTime() - 3 * 3_600_000),
      checkedAt: new Date(at.getTime() - 12 * 60_000),
      lastModified: new Date("2026-11-26T18:45:53Z"),
      stale: stale !== undefined,
      staleReason: stale,
    },
  };
}
