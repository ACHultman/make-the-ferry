#!/usr/bin/env node
// Cut a full GTFS zip down to a few routes for use as a test fixture.
//   node scripts/trim-feed.mjs <full-feed.zip> <out.zip> <route_id>...
// Keeps only the files the server reads, drops shapes, and blanks the
// publisher's contact address.
import { readFileSync, writeFileSync } from "node:fs";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";

const [input, output, ...routeIds] = process.argv.slice(2);
if (!input || !output || routeIds.length === 0) {
  console.error("usage: trim-feed.mjs <full-feed.zip> <out.zip> <route_id>...");
  process.exit(2);
}

const files = unzipSync(readFileSync(input));
const lines = (name) => strFromU8(files[name]).split(/\r?\n/).filter(Boolean);
const column = (header, name) => header.split(",").indexOf(name);
// Good enough for id columns, which never contain quoted commas in this feed.
const keep = (name, key, allowed) => {
  const [header, ...rows] = lines(name);
  const index = column(header, key);
  return [header, ...rows.filter((row) => allowed.has(row.split(",")[index]))];
};

const routes = keep("routes.txt", "route_id", new Set(routeIds));
const trips = keep("trips.txt", "route_id", new Set(routeIds));
const tripHeader = trips[0];
const tripIds = new Set(trips.slice(1).map((r) => r.split(",")[column(tripHeader, "trip_id")]));
const serviceIds = new Set(trips.slice(1).map((r) => r.split(",")[column(tripHeader, "service_id")]));
const stopTimes = keep("stop_times.txt", "trip_id", tripIds);

const feedInfo = lines("feed_info.txt");
const emailIndex = column(feedInfo[0], "feed_contact_email");
const scrubbed = feedInfo.map((row, i) => {
  if (i === 0 || emailIndex < 0) return row;
  // The publisher name is the only quoted field; split around it.
  const cells = row.match(/("[^"]*"|[^,]*)(,|$)/g).map((c) => c.replace(/,$/, ""));
  cells[emailIndex] = "";
  return cells.slice(0, feedInfo[0].split(",").length).join(",");
});

const out = {
  "agency.txt": lines("agency.txt"),
  "feed_info.txt": scrubbed,
  "routes.txt": routes,
  "trips.txt": trips,
  "stop_times.txt": stopTimes,
  "stops.txt": lines("stops.txt"),
  "calendar.txt": keep("calendar.txt", "service_id", serviceIds),
  "calendar_dates.txt": keep("calendar_dates.txt", "service_id", serviceIds),
};
writeFileSync(
  output,
  zipSync(Object.fromEntries(Object.entries(out).map(([name, rows]) => [name, strToU8(rows.join("\n") + "\n")])), { level: 9 }),
);
console.error(`${output}: ${routes.length - 1} routes, ${trips.length - 1} trips, ${stopTimes.length - 1} stop times`);
