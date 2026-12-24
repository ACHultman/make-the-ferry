/**
 * The site's files against the feed they were made from. If these hold, the
 * browser is looking at the schedule the server is looking at.
 */
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { type Feed, destinationsFrom, findSailings, parseFeed } from "../../src/gtfs.js";
import { SYNTHETIC, recordedFeed, syntheticFeed, zipOf } from "../../test/helpers.js";
import { DATA_FORMAT, SnapshotError, fromSnapshot, parseIndex, toSnapshot } from "../src/core/snapshot.js";
import { buildData, plausible, readBack, verifyData } from "../tools/data.js";

const AT = new Date("2026-12-24T20:05:00Z");
const options = { builtAt: AT, url: "https://feed.example.test/gtfs.zip", lastModified: undefined };

describe("the round trip", () => {
  it("gives the recorded feed's sailings back, for every pair on every day it covers", () => {
    const feed = recordedFeed();
    const checked = verifyData(feed, buildData(feed, options).files);
    expect(checked.pairs).toBeGreaterThan(40);
    expect(checked.sailings).toBeGreaterThan(10_000);
  });

  it("gives the invented feed's sailings back, exceptions, by-request stops and after-midnight trips included", () => {
    // Narrow the window so the check covers the 1 July exceptions without walking three years.
    const feed = syntheticFeed({
      "feed_info.txt":
        "feed_publisher_name,feed_publisher_url,feed_lang,feed_version,feed_license,feed_start_date,feed_end_date\nTest,https://example.test,en,test-1,,20260615,20260715",
    });
    const data = buildData(feed, options);
    expect(verifyData(feed, data.files).sailings).toBeGreaterThan(100);
    expect(data.index.hasExceptions).toBe(true);
    const { feed: rebuilt } = readBack(data.files);
    const from = rebuilt.terminals.get("alder-bay")!;
    const flag = findSailings(rebuilt, { from, to: rebuilt.terminals.get("cedar-point"), notBefore: new Date("2026-06-20T07:00:00Z"), limit: 1 });
    expect(flag[0]?.byRequest).toBe(true);
    expect([...rebuilt.terminals.get("alder-bay")!.aliases]).toEqual(feed.terminals.get("alder-bay")!.aliases);
  });

  it("keeps the feed's own order for sailings that leave at the same instant", () => {
    const feed = syntheticFeed({
      "trips.txt": "route_id,service_id,trip_id\nR2,DAILY,second\nR1,DAILY,first\nR2,DAILY,third",
      "stop_times.txt": `trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type
second,10:00:00,10:00:00,A1,1,0,0
second,10:30:00,10:30:00,D,2,0,0
first,10:00:00,10:00:00,A1,1,0,0
first,11:00:00,11:00:00,C1,2,0,0
third,10:00:00,10:00:00,A1,1,0,0
third,10:20:00,10:20:00,B,2,0,0`,
    });
    const { feed: rebuilt } = readBack(buildData(feed, options).files);
    const order = (f: Feed) =>
      findSailings(f, { from: f.terminals.get("alder-bay")!, notBefore: new Date("2026-06-20T07:00:00Z"), limit: 3 }).map((s) => s.to.id);
    // Route files are written R1 then R2. The feed lists an R2 trip first.
    expect(order(feed)).toEqual(["cedar-point", "cedar-cove-north", "birch-island"]);
    expect(order(rebuilt)).toEqual(order(feed));
  });

  it("is the same bytes for the same feed, so an unchanged schedule keeps its build id", () => {
    const a = buildData(recordedFeed(), options);
    const b = buildData(recordedFeed(), { ...options, builtAt: new Date(AT.getTime() + 6 * 3_600_000) });
    expect(b.index.build).toBe(a.index.build);
    expect(b.index.routes).toEqual(a.index.routes);
    expect(b.index.builtAt).not.toBe(a.index.builtAt);
    for (const route of a.index.routes) {
      expect(route.file).toMatch(/^r\/\d+\.[0-9a-f]{10}\.json$/);
      expect(Buffer.byteLength(a.files.get(route.file)!)).toBe(route.bytes);
    }
  });

  it("changes the build id and one file name when one sailing moves", () => {
    const before = buildData(syntheticFeed(), options);
    const after = buildData(
      syntheticFeed({ "stop_times.txt": SYNTHETIC["stop_times.txt"]!.replace("flagstop,10:00:00,10:00:00", "flagstop,10:05:00,10:05:00") }),
      options,
    );
    expect(after.index.build).not.toBe(before.index.build);
    const changed = after.index.routes.filter((r, i) => r.file !== before.index.routes[i]?.file);
    expect(changed.map((r) => r.id)).toEqual(["R2"]);
  });

  it("carries the feed's own description of itself", () => {
    const { index } = buildData(recordedFeed(), { ...options, lastModified: new Date("2026-11-26T18:45:53Z") });
    expect(index.source).toEqual({
      name: "BC Ferries GTFS schedule feed",
      agency: "BC Ferries",
      publisher: "Trillium Solutions, Inc.",
      url: options.url,
      license: "",
      feedVersion: "UTC: 26-Nov-2026 18:27",
      validFrom: "20261126",
      validTo: "20270331",
      lastModified: "2026-11-26T18:45:53.000Z",
    });
    expect(index.hasExceptions).toBe(false);
    expect(index.format).toBe(DATA_FORMAT);
  });
});

describe("refusing files that are not the schedule", () => {
  const feed = syntheticFeed();
  const data = buildData(feed, options);
  const files = data.index.routes.map((r) => JSON.parse(data.files.get(r.file)!));

  it("refuses an index that is not one", () => {
    for (const bad of [null, 3, "x", {}, { ...data.index, builtAt: "soon" }, { ...data.index, routes: [{ id: "R1", name: "x", file: "../../evil.json" }] }]) {
      expect(() => parseIndex(bad)).toThrow(SnapshotError);
    }
    expect(parseIndex(JSON.parse(data.files.get("index.json")!))).toEqual(data.index);
  });

  it("refuses a format it does not read, a missing route file, and a trip that does not parse", () => {
    expect(() => fromSnapshot({ ...data.index, format: DATA_FORMAT + 1 }, files)).toThrow(/format/);
    expect(() => fromSnapshot(data.index, files.slice(1))).toThrow(/route files/);
    expect(() => fromSnapshot(data.index, [{ ...files[0], trips: [[0, 0, 0, 1]] }, ...files.slice(1)])).toThrow(/does not parse/);
    expect(() => fromSnapshot(data.index, [{ ...files[0], route: "nope" }, ...files.slice(1)])).toThrow(/not in the index/);
    expect(() => fromSnapshot(data.index, [{ ...files[0], terminals: [] }, ...files.slice(1)])).toThrow(/does not parse/);
  });

  it("notices a route file that says something else", () => {
    const tampered = new Map(data.files);
    const r1 = data.index.routes.find((r) => r.id === "R1")!;
    tampered.set(r1.file, tampered.get(r1.file)!.replace("54000,54000", "54060,54060"));
    const narrow = syntheticFeed();
    expect(() => verifyData(Object.assign(narrow, { info: { ...narrow.info, validFrom: "20260620", validTo: "20260625" } }), tampered)).toThrow(/disagree with the feed/);
  });
});

describe("the plausibility gate", () => {
  const good = buildData(recordedFeed(), options).index;
  it("lets the same feed, and a modest change, through", () => {
    expect(plausible(good, undefined)).toBeUndefined();
    expect(plausible(good, good)).toBeUndefined();
    expect(plausible({ ...good, routes: good.routes.slice(0, 5) }, good)).toBeUndefined();
  });
  it("refuses a feed that has lost most of its routes or most of its sailings", () => {
    expect(plausible({ ...good, routes: good.routes.slice(0, 3) }, good)).toMatch(/less than half/);
    expect(plausible({ ...good, routes: good.routes.map((r) => ({ ...r, bytes: 10 })) }, good)).toMatch(/less than half the size/);
    expect(plausible({ ...good, routes: [] }, undefined)).toMatch(/no routes/);
    // Next season's feed, posted early, does not replace one that covers today. With nothing to protect, it goes out.
    const early = { ...good, source: { ...good.source, validFrom: "20270401", validTo: "20270630" } };
    expect(plausible(early, good, "20270115")).toMatch(/does not include today/);
    expect(plausible(early, good, "20270402")).toBeUndefined();
    expect(plausible(early, undefined, "20270115")).toBeUndefined();
    expect(plausible(good, good, "20270115")).toBeUndefined();
    expect(plausible({ ...good, source: { ...good.source, validTo: "" } }, undefined)).toMatch(/dates/);
    expect(plausible({ ...good, source: { ...good.source, validTo: "20200101" } }, undefined)).toMatch(/before its first/);
  });
});

describe("any feed at all", () => {
  // Small random networks: a handful of stops, trips of two to four calls at any time up to 32:00, on any days.
  const stops = ["P", "Q", "R", "S", "T"];
  const trip = fc.record({
    route: fc.constantFrom("X", "Y", "Z"),
    service: fc.constantFrom("ALL", "SOME", "ONCE"),
    calls: fc.uniqueArray(fc.constantFrom(...stops), { minLength: 2, maxLength: 4 }),
    start: fc.integer({ min: 0, max: 30 * 3600 }),
    legs: fc.array(fc.integer({ min: 60, max: 3 * 3600 }), { minLength: 4, maxLength: 4 }),
    flags: fc.array(fc.constantFrom("0", "1", "2"), { minLength: 8, maxLength: 8 }),
  });
  const feeds = fc.record({ trips: fc.array(trip, { minLength: 1, maxLength: 12 }), days: fc.array(fc.boolean(), { minLength: 7, maxLength: 7 }) });
  const clock = (s: number) => `${String(Math.floor(s / 3600)).padStart(2, "0")}:${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;

  it("comes back from the site's files with the same answers", async () => {
    await fc.assert(
      fc.property(feeds, fc.integer({ min: 0, max: 40 * 24 * 60 }), ({ trips, days }, minutes) => {
        const stopTimes = ["trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type"];
        trips.forEach((t, i) => {
          let at = t.start;
          t.calls.forEach((stop, j) => {
            at += j === 0 ? 0 : t.legs[j]!;
            stopTimes.push(`t${i},${clock(at)},${clock(at)},${stop},${j + 1},${t.flags[j * 2]},${t.flags[j * 2 + 1]}`);
          });
        });
        let feed: Feed;
        try {
          feed = parseFeed(
            zipOf({
              "agency.txt": "agency_id,agency_name\n1,Any Ferries",
              "feed_info.txt": "feed_publisher_name,feed_version,feed_start_date,feed_end_date\nAny,any-1,20251020,20251115",
              "stops.txt": `stop_id,stop_name\n${stops.map((s) => `${s},${s} Landing`).join("\n")}`,
              "routes.txt": "route_id,route_long_name\nX,Route X\nY,Route Y\nZ,Route Z",
              "calendar.txt": `service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nALL,1,1,1,1,1,1,1,20251020,20251115\nSOME,${days.map((d) => (d ? 1 : 0)).join(",")},20251025,20251110`,
              "calendar_dates.txt": "service_id,date,exception_type\nONCE,20251102,1\nALL,20251103,2",
              "trips.txt": `route_id,service_id,trip_id\n${trips.map((t, i) => `${t.route},${t.service},t${i}`).join("\n")}`,
              "stop_times.txt": stopTimes.join("\n"),
            }),
          );
        } catch {
          return; // No usable sailings in this one. Nothing to publish either.
        }
        const snapshot = toSnapshot(feed);
        const data = buildData(feed, options);
        const rebuilt = fromSnapshot(
          data.index,
          data.index.routes.map((r) => JSON.parse(JSON.stringify(snapshot.routes.get(r.id)))),
        );
        // The window straddles 2 November 2025, a day Vancouver's clocks went back.
        const notBefore = new Date(Date.UTC(2025, 9, 18) + minutes * 60_000);
        for (const from of feed.terminals.values()) {
          expect([...destinationsFrom(rebuilt, rebuilt.terminals.get(from.id)!).keys()]).toEqual([...destinationsFrom(feed, from).keys()]);
          for (const to of [undefined, ...feed.terminals.values()]) {
            const want = findSailings(feed, { from, to, notBefore, limit: 50 });
            const got = findSailings(rebuilt, { from: rebuilt.terminals.get(from.id)!, to: to && rebuilt.terminals.get(to.id), notBefore, limit: 50 });
            expect(got.map((s) => [s.departure.toISOString(), s.arrival.toISOString(), s.to.id, s.route.id, s.byRequest, s.stops.map((t) => t.id)])).toEqual(
              want.map((s) => [s.departure.toISOString(), s.arrival.toISOString(), s.to.id, s.route.id, s.byRequest, s.stops.map((t) => t.id)]),
            );
          }
        }
      }),
      { numRuns: 150 },
    );
  });
});
