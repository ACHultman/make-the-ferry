/**
 * Clock changes and far-away devices, through the app's own code path.
 *
 * Every expectation is an absolute instant written out by hand, so nothing
 * here leans on the machine's timezone. `npm run test:zones` runs the whole
 * suite again with the process in Tokyo, St. John's, Auckland and UTC.
 *
 * Vancouver's history, for the reader: clocks went forward on 9 March 2025,
 * back on 2 November 2025, forward for the last time on 8 March 2026, and
 * have stayed on UTC-7 since.
 */
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { findSailings } from "../../src/gtfs.js";
import { formatClock, formatDate, localDateOf, parseDate, toLocal } from "../../src/time.js";
import { SYNTHETIC, syntheticFeed } from "../../test/helpers.js";
import { type Question, answer } from "../src/core/view.js";
import { clockOn, dayWord, formatCountdown } from "../src/core/words.js";
import { buildData, readBack } from "../tools/data.js";

// The invented network, plus two sailings stamped past midnight on every service day.
const feed = readBack(
  buildData(
    syntheticFeed({
      "trips.txt": `${SYNTHETIC["trips.txt"]}\nR1,DAILY,night\nR1,DAILY,small-hours`,
      "stop_times.txt": `${SYNTHETIC["stop_times.txt"]}
night,25:30:00,25:30:00,A1,1,0,0
night,26:00:00,26:00:00,C1,2,0,0
small-hours,26:30:00,26:30:00,A1,1,0,0
small-hours,27:00:00,27:00:00,C1,2,0,0`,
    }),
    { builtAt: new Date("2026-12-24T19:00:00Z"), url: "https://feed.example.test/gtfs.zip", lastModified: undefined },
  ).files,
).feed;

const ask = (over: Partial<Question> = {}): Question => ({
  fromId: "alder-bay",
  toId: "cedar-cove-north",
  date: undefined,
  mode: "vehicle",
  hasBooking: true, // no transcribed rule for an invented terminal: 30 minutes, opening at 60
  travelMinutes: 40,
  bufferMinutes: 10,
  cutoffMinutes: undefined,
  selectedDeparture: undefined,
  ...over,
});

function day(at: string, over: Partial<Question> = {}) {
  const result = answer(feed, ask(over), new Date(at));
  if (result.kind !== "ok") throw new Error(result.kind);
  return result;
}
const departures = (rows: readonly { sailing: { departure: Date } }[]): string[] => rows.map((r) => r.sailing.departure.toISOString());

describe("the day the clocks went forward, Sunday 9 March 2025", () => {
  it("has the 15:00 at 15:00 Pacific Daylight Time, and leave-by 80 minutes before it", () => {
    const result = day("2025-03-09T00:00:00-08:00");
    const afternoon = result.rows.find((r) => formatClock(r.sailing.departure) === "15:00")!;
    expect(afternoon.sailing.departure.toISOString()).toBe("2025-03-09T22:00:00.000Z");
    expect(afternoon.by.toISOString()).toBe("2025-03-09T20:40:00.000Z");
    expect(formatClock(afternoon.by)).toBe("13:40");
    expect(afternoon.earliest?.toISOString()).toBe("2025-03-09T20:20:00.000Z");
    expect(afternoon.checkInCloses.toISOString()).toBe("2025-03-09T21:30:00.000Z");
  });

  it("lists a 23-hour day once, with Saturday's after-midnight sailings on either side of the gap", () => {
    const result = day("2025-03-09T00:00:00-08:00");
    expect(departures(result.rows)).toEqual([
      "2025-03-09T09:30:00.000Z", // Saturday's 25:30, at 01:30 PST
      "2025-03-09T10:30:00.000Z", // Saturday's 26:30. 02:30 did not exist; it reads 03:30 PDT
      "2025-03-09T22:00:00.000Z", // 15:00 PDT. No 07:00: that one is weekdays only
    ]);
    expect(result.rows.map((r) => formatClock(r.sailing.departure))).toEqual(["01:30", "03:30", "15:00"]);
  });

  it("counts down across the missing hour in real minutes", () => {
    // 01:50 PST. The 03:30 PDT sailing is 40 real minutes away, not 100.
    const result = day("2025-03-09T01:50:00-08:00", { travelMinutes: 0, bufferMinutes: 0, cutoffMinutes: 0 });
    expect(result.headline?.sailing.departure.toISOString()).toBe("2025-03-09T10:30:00.000Z");
    expect(result.headline?.leaveIn).toBe(40);
  });

  it("answers for tomorrow, asked the evening before", () => {
    const result = day("2025-03-08T23:30:00-08:00", { date: parseDate("2025-03-09") });
    expect(result.isToday).toBe(false);
    expect(result.rows.map((r) => formatClock(r.sailing.departure))).toEqual(["01:30", "03:30", "15:00"]);
  });
});

describe("the day the clocks went back, Sunday 2 November 2025", () => {
  it("has the 15:00 at 15:00 Pacific Standard Time", () => {
    const result = day("2025-11-02T00:00:00-07:00");
    const afternoon = result.rows.find((r) => formatClock(r.sailing.departure) === "15:00")!;
    expect(afternoon.sailing.departure.toISOString()).toBe("2025-11-02T23:00:00.000Z");
    expect(afternoon.by.toISOString()).toBe("2025-11-02T21:40:00.000Z");
  });

  it("lists a 25-hour day once, and nothing twice", () => {
    const result = day("2025-11-02T00:00:00-07:00");
    // GTFS counts from noon minus twelve hours. On Saturday that was 00:00 PDT,
    // so Saturday's 25:30 is 01:30 PDT and its 26:30 is the second 01:30, in PST.
    expect(departures(result.rows)).toEqual(["2025-11-02T08:30:00.000Z", "2025-11-02T09:30:00.000Z", "2025-11-02T23:00:00.000Z"]);
    expect(new Set(departures(result.rows)).size).toBe(result.rows.length);
    // Monday begins at 08:00 UTC, 25 hours after Sunday did.
    expect(departures(day("2025-11-02T00:00:00-07:00", { date: parseDate("2025-11-03") }).rows)[0]).toBe("2025-11-03T09:30:00.000Z");
  });

  it("tells the two 01:30s apart by the instant, not by the reading", () => {
    const first = day("2025-11-02T01:31:00-07:00", { travelMinutes: 0, bufferMinutes: 0, cutoffMinutes: 0 });
    // One minute after the first 01:30 left. The next is the second 01:30, 59 minutes on.
    expect(first.headline?.sailing.departure.toISOString()).toBe("2025-11-02T09:30:00.000Z");
    expect(first.headline?.leaveIn).toBe(59);
    const second = day("2025-11-02T01:31:00-08:00", { travelMinutes: 0, bufferMinutes: 0, cutoffMinutes: 0 });
    expect(second.headline?.sailing.departure.toISOString()).toBe("2025-11-02T23:00:00.000Z");
  });
});

describe("after British Columbia stopped changing its clocks", () => {
  it("went forward one last time on 8 March 2026", () => {
    const result = day("2026-03-08T00:00:00-08:00");
    expect(result.rows.find((r) => formatClock(r.sailing.departure) === "15:00")!.sailing.departure.toISOString()).toBe("2026-03-08T22:00:00.000Z");
  });

  it.each([
    ["2026-11-01", "the day Los Angeles fell back and Vancouver did not"],
    ["2026-12-24", "midwinter"],
    ["2027-03-14", "the day Los Angeles springs forward and Vancouver does not"],
    ["2027-11-07", "the next November"],
  ])("keeps the 15:00 at 22:00 UTC on %s, %s", (date) => {
    const result = day(`${date}T00:00:00-07:00`);
    expect(formatDate(result.date)).toBe(date);
    expect(result.rows.find((r) => formatClock(r.sailing.departure) === "15:00")!.sailing.departure.toISOString()).toBe(`${date}T22:00:00.000Z`);
    // A 24-hour day: Saturday-stamped small-hours sailings at 01:30 and 02:30, both real.
    expect(result.rows.slice(0, 2).map((r) => formatClock(r.sailing.departure))).toEqual(["01:30", "02:30"]);
  });
});

describe("today is today in Vancouver", () => {
  it("at 23:30 Pacific on the 24th, when UTC and Tokyo are already on the 25th", () => {
    const result = day("2026-12-25T06:30:00Z");
    expect(formatDate(result.date)).toBe("2026-12-24");
    expect(result.isToday).toBe(true);
    // Thursday's sailings are gone. The next one is the 01:30 stamped 25:30 on Thursday's schedule.
    expect(result.rows).toHaveLength(0);
    expect(result.headline?.sailing.departure.toISOString()).toBe("2026-12-25T08:30:00.000Z");
    expect(clockOn(result.headline!.sailing.departure, localDateOf(new Date("2026-12-25T06:30:00Z")))).toBe("01:30 tomorrow");
  });

  it("at 00:10 Pacific on the 25th, when Honolulu is still on the 24th", () => {
    const result = day("2026-12-25T07:10:00Z");
    expect(formatDate(result.date)).toBe("2026-12-25");
    expect(result.rows.map((r) => formatClock(r.sailing.departure))).toEqual(["01:30", "02:30", "07:00", "15:00"]);
  });
});

describe("every sailing, on any day, in any year of the feed", () => {
  it("reads on the Vancouver clock as the time the schedule prints, except in a spring-forward gap", async () => {
    const from = feed.terminals.get("alder-bay")!;
    const to = feed.terminals.get("cedar-cove-north")!;
    const printed = new Set(["07:00", "11:00", "15:00", "01:10", "01:30", "02:30"]);
    await fc.assert(
      fc.property(fc.integer({ min: Date.UTC(2025, 0, 2), max: Date.UTC(2027, 11, 20) }), (ms) => {
        const notBefore = new Date(ms);
        const found = findSailings(feed, { from, to, notBefore, limit: 12 });
        expect(found.length).toBeGreaterThan(0);
        let previous = notBefore.getTime();
        for (const s of found) {
          expect(s.departure.getTime()).toBeGreaterThanOrEqual(previous);
          previous = s.departure.getTime();
          const reading = formatClock(s.departure);
          const local = toLocal(s.departure);
          const springForward = (local.year === 2025 && local.month === 3 && local.day === 9) || (local.year === 2026 && local.month === 3 && local.day === 8);
          // 02:30 on those two mornings does not exist. The sailing leaves an hour of wall clock later.
          if (springForward && reading === "03:30") continue;
          expect(printed.has(reading), `${s.departure.toISOString()} reads ${reading}`).toBe(true);
          // An hour and twenty minutes of real time, whatever the clocks did in between. The small-hours pair take thirty.
          expect([30, 80, 90]).toContain((s.arrival.getTime() - s.departure.getTime()) / 60_000);
        }
      }),
      { numRuns: 400 },
    );
  });
});

describe("the words for a time", () => {
  const today = { year: 2026, month: 12, day: 24 };
  it("names the day only when it is not today", () => {
    expect(clockOn(new Date("2026-12-24T22:00:00Z"), today)).toBe("15:00");
    expect(clockOn(new Date("2026-12-25T08:30:00Z"), today)).toBe("01:30 tomorrow");
    expect(clockOn(new Date("2026-12-24T06:50:00Z"), today)).toBe("23:50 yesterday");
    expect(clockOn(new Date("2026-12-27T22:00:00Z"), today)).toBe("15:00 Sun 27 Dec");
    expect(dayWord({ year: 2027, month: 1, day: 1 }, { year: 2026, month: 12, day: 31 })).toBe("tomorrow");
  });
  it("counts down in hours, minutes and seconds, and never below zero", () => {
    expect(formatCountdown(0)).toBe("0 min 00 s");
    expect(formatCountdown(59_999)).toBe("0 min 59 s");
    expect(formatCountdown(9 * 60_000 + 5_000)).toBe("9 min 05 s");
    expect(formatCountdown(3_600_000)).toBe("1 h 00 min 00 s");
    expect(formatCountdown(26 * 3_600_000 + 61_000)).toBe("1 day 2 h");
    expect(formatCountdown(49 * 3_600_000)).toBe("2 days 1 h");
    expect(formatCountdown(-5)).toBe("0 min 00 s");
  });
});
