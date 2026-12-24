import { describe, expect, it } from "vitest";
import {
  FeedFormatError,
  type Feed,
  type Terminal,
  covers,
  destinationsFrom,
  findSailings,
  matchTerminal,
  parseFeed,
  parseGtfsTime,
} from "../src/gtfs.js";
import { formatClock, formatIso, wallTimeToInstant } from "../src/time.js";
import { recordedFeed, syntheticFeed, zipOf } from "./helpers.js";

function terminal(feed: Feed, text: string): Terminal {
  const match = matchTerminal(feed, text);
  if (match.kind !== "found") throw new Error(`expected one terminal for "${text}", got ${match.kind}`);
  return match.terminal;
}

const at = (year: number, month: number, day: number, hour: number, minute = 0): Date =>
  wallTimeToInstant({ year, month, day }, hour, minute);

describe("parseGtfsTime", () => {
  it("reads times, including ones past midnight", () => {
    expect(parseGtfsTime("07:05:00")).toBe(25_500);
    expect(parseGtfsTime("7:05:00")).toBe(25_500);
    expect(parseGtfsTime("25:10:00")).toBe(90_600);
    expect(parseGtfsTime("")).toBeUndefined();
    expect(parseGtfsTime("15:00")).toBeUndefined();
  });
});

describe("the recorded feed", () => {
  const feed = recordedFeed();

  it("reads the publisher's own description of itself", () => {
    expect(feed.info).toEqual({
      agencyName: "BC Ferries",
      publisherName: "Trillium Solutions, Inc.",
      version: "UTC: 26-Nov-2026 18:27",
      license: "",
      validFrom: "20261126",
      validTo: "20270331",
    });
  });

  it("folds berths into terminals and drops the word Terminal", () => {
    const names = [...feed.terminals.values()].map((t) => t.name);
    expect(names).toContain("Vancouver (Tsawwassen)");
    expect(names).toContain("Victoria (Swartz Bay)");
    expect(names.filter((n) => /berth|terminal/i.test(n))).toEqual([]);
    expect(terminal(feed, "swartz bay").id).toBe("victoria-swartz-bay");
  });

  it("finds the Thursday afternoon sailings from Tsawwassen to Swartz Bay", () => {
    const sailings = findSailings(feed, {
      from: terminal(feed, "tsawwassen"),
      to: terminal(feed, "swartz bay"),
      notBefore: at(2026, 12, 24, 13, 5),
      limit: 4,
    });
    expect(sailings.map((s) => formatIso(s.departure))).toEqual([
      "2026-12-24T14:00:00-07:00",
      "2026-12-24T15:00:00-07:00",
      "2026-12-24T17:00:00-07:00",
      "2026-12-24T18:00:00-07:00",
    ]);
    expect(formatClock(sailings[1]!.arrival)).toBe("16:35");
    expect(sailings[1]!.route.name).toBe("Vancouver - Victoria (Tsawwassen-Swartz Bay)");
  });

  it("includes a sailing that departs exactly at the requested instant", () => {
    const [first] = findSailings(feed, {
      from: terminal(feed, "tsawwassen"),
      to: terminal(feed, "swartz bay"),
      notBefore: at(2026, 12, 24, 15, 0),
      limit: 1,
    });
    expect(formatClock(first!.departure)).toBe("15:00");
  });

  it("rolls to tomorrow's first sailing after the last one tonight", () => {
    const [first] = findSailings(feed, {
      from: terminal(feed, "tsawwassen"),
      to: terminal(feed, "swartz bay"),
      notBefore: at(2026, 12, 24, 21, 1),
      limit: 1,
    });
    expect(formatIso(first!.departure)).toBe("2026-12-25T07:00:00-07:00");
  });

  it("looks a week ahead for routes that sail weekly", () => {
    const [first] = findSailings(feed, {
      from: terminal(feed, "port hardy"),
      to: terminal(feed, "bella bella"),
      notBefore: at(2026, 12, 20, 9, 0),
      limit: 1,
    });
    // Saturdays at 18:00, arriving at "24:00", which is Sunday.
    expect(formatIso(first!.departure)).toBe("2026-12-26T18:00:00-07:00");
    expect(formatIso(first!.arrival)).toBe("2026-12-27T00:00:00-07:00");
  });

  it("knows which terminals connect directly", () => {
    const reachable = [...destinationsFrom(feed, terminal(feed, "tsawwassen")).values()].map((d) => d.terminal.name);
    expect(reachable).toContain("Victoria (Swartz Bay)");
    expect(reachable).toContain("Duke Point");
    expect(reachable).not.toContain("Horseshoe Bay (Vancouver)");
  });

  it("knows what dates it covers", () => {
    expect(covers(feed, { year: 2026, month: 12, day: 24 })).toBe(true);
    expect(covers(feed, { year: 2026, month: 11, day: 25 })).toBe(false);
    expect(covers(feed, { year: 2027, month: 4, day: 1 })).toBe(false);
  });
});

describe("matching what people type", () => {
  const feed = recordedFeed();

  it("accepts ids, partial names, any case, and punctuation", () => {
    expect(terminal(feed, "vancouver-tsawwassen").name).toBe("Vancouver (Tsawwassen)");
    expect(terminal(feed, "TSAWWASSEN").name).toBe("Vancouver (Tsawwassen)");
    expect(terminal(feed, "Swartz Bay (Victoria)").name).toBe("Victoria (Swartz Bay)");
    expect(terminal(feed, "horseshoe").name).toBe("Horseshoe Bay (Vancouver)");
  });

  it("asks rather than guesses when a name fits several terminals", () => {
    const match = matchTerminal(feed, "nanaimo");
    expect(match.kind).toBe("ambiguous");
    // Duke Point only says "Nanaimo" on its berth, which counts.
    if (match.kind === "ambiguous") {
      expect(match.candidates.map((t) => t.name).sort()).toEqual(["Departure Bay (Nanaimo)", "Duke Point", "Nanaimo Harbour"]);
    }
  });

  it("prefers whole words in order over scattered prefixes", () => {
    // "bella" is also a prefix of Bella Coola.
    expect(terminal(feed, "bella bella").name).toBe("McLoughlin Bay (Bella Bella)");
    expect(terminal(feed, "tsaw").name).toBe("Vancouver (Tsawwassen)");
  });

  it("says so when nothing matches", () => {
    expect(matchTerminal(feed, "halifax").kind).toBe("none");
    expect(matchTerminal(feed, "  ").kind).toBe("none");
  });
});

describe("cases the real feed does not contain this season", () => {
  const feed = syntheticFeed();
  const alder = terminal(feed, "alder");
  const cedarCove = terminal(feed, "cedar cove");

  it("reports intermediate stops and lets you get off at one", () => {
    const [toEnd] = findSailings(feed, { from: alder, to: cedarCove, notBefore: at(2026, 6, 13, 12), limit: 1 });
    expect(toEnd!.stops.map((t) => t.name)).toEqual(["Birch Island"]);
    expect(formatClock(toEnd!.arrival)).toBe("16:30");

    const [toMiddle] = findSailings(feed, { from: alder, to: terminal(feed, "birch"), notBefore: at(2026, 6, 13, 12), limit: 1 });
    expect(formatClock(toMiddle!.arrival)).toBe("15:40");
    expect(toMiddle!.stops).toEqual([]);
  });

  it("boards at an intermediate stop using that stop's departure time", () => {
    const [sailing] = findSailings(feed, { from: terminal(feed, "birch"), to: cedarCove, notBefore: at(2026, 6, 13, 12), limit: 1 });
    expect(formatClock(sailing!.departure)).toBe("15:45");
  });

  it("does not sail backwards along a trip", () => {
    const sailings = findSailings(feed, { from: terminal(feed, "birch"), to: alder, notBefore: at(2026, 6, 13, 0), limit: 5 });
    expect(sailings).toEqual([]);
  });

  it("finds Friday's 25:10 when asked on Saturday just after midnight", () => {
    // Friday 12 June 2026. The 25:10 belongs to Friday's schedule and leaves at 01:10 Saturday.
    const [sailing] = findSailings(feed, { from: alder, to: cedarCove, notBefore: at(2026, 6, 13, 0, 30), limit: 1 });
    expect(formatIso(sailing!.departure)).toBe("2026-06-13T01:10:00-07:00");
    expect(sailing!.serviceDay).toEqual({ year: 2026, month: 6, day: 12 });
  });

  it("does not offer Friday's 25:10 on a Sunday", () => {
    const [sailing] = findSailings(feed, { from: alder, to: cedarCove, notBefore: at(2026, 6, 14, 0, 30), limit: 1 });
    expect(formatIso(sailing!.departure)).toBe("2026-06-14T15:00:00-07:00");
  });

  it("honours a removed day and an added one-off", () => {
    // 1 July 2026 is a Wednesday: DAILY is removed, EXTRA is added, WEEKDAY still runs.
    const sailings = findSailings(feed, { from: alder, to: cedarCove, notBefore: at(2026, 7, 1, 0), limit: 3 });
    expect(sailings.map((s) => formatIso(s.departure))).toEqual([
      "2026-07-01T07:00:00-07:00",
      "2026-07-01T11:00:00-07:00",
      "2026-07-02T07:00:00-07:00",
    ]);
  });

  it("flags a call that is by arrangement only", () => {
    const [sailing] = findSailings(feed, { from: alder, to: terminal(feed, "cedar point"), notBefore: at(2026, 6, 13, 0), limit: 1 });
    expect(sailing!.byRequest).toBe(true);
  });

  it("with no destination, reports each departure to the end of its line", () => {
    const sailings = findSailings(feed, { from: alder, notBefore: at(2026, 6, 13, 6), limit: 3 });
    expect(sailings.map((s) => `${formatClock(s.departure)} ${s.to.name}`)).toEqual([
      "10:00 Cedar Point",
      "15:00 Cedar Cove (North)",
      "10:00 Cedar Point",
    ]);
  });

  it("matches the more specific of two similar names when given enough to go on", () => {
    expect(matchTerminal(feed, "cedar").kind).toBe("ambiguous");
    expect(terminal(feed, "cedar point").name).toBe("Cedar Point");
    expect(terminal(feed, "cedar-cove-north").name).toBe("Cedar Cove (North)");
  });

  it("removes duplicate sailings published under overlapping calendars", () => {
    const doubled = syntheticFeed({
      "trips.txt": "route_id,service_id,trip_id\nR1,DAILY,afternoon\nR1,WEEKDAY,morning\nR1,WEEKDAY,afternoon2",
      "stop_times.txt":
        "trip_id,arrival_time,departure_time,stop_id,stop_sequence\n" +
        "afternoon,15:00:00,15:00:00,A1,1\nafternoon,16:30:00,16:30:00,C1,2\n" +
        "afternoon2,15:00:00,15:00:00,A1,1\nafternoon2,16:30:00,16:30:00,C1,2\n" +
        "morning,07:00:00,07:00:00,A1,1\nmorning,08:20:00,08:20:00,C1,2",
    });
    const a = terminal(doubled, "alder");
    const c = terminal(doubled, "cedar cove");
    const sailings = findSailings(doubled, { from: a, to: c, notBefore: at(2026, 6, 15, 0), limit: 3 });
    expect(sailings.map((s) => formatClock(s.departure))).toEqual(["07:00", "15:00", "07:00"]);
  });
});

describe("feeds that are not feeds", () => {
  it("rejects bytes that are not a zip", () => {
    expect(() => parseFeed(new TextEncoder().encode("<html>Loading</html>"))).toThrow(FeedFormatError);
  });

  it("rejects a zip with required files missing", () => {
    expect(() => parseFeed(zipOf({ "stops.txt": "stop_id,stop_name\nA,A" }))).toThrow(/missing routes\.txt/);
  });

  it("rejects a feed with no usable sailings", () => {
    expect(() => syntheticFeed({ "stop_times.txt": "trip_id,arrival_time,departure_time,stop_id,stop_sequence" })).toThrow(/no usable sailings/);
  });
});
