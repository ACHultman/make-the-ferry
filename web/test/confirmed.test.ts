import { describe, expect, it } from "vitest";
import { recordedFeed } from "../../test/helpers.js";
import { KEEP_AFTER_MS, MAX_CONFIRMED, isConfirmed, parseConfirmed, pruneConfirmed, withConfirmed, withoutConfirmed } from "../src/core/confirmed.js";
import { type Question, answer } from "../src/core/view.js";
import { spoken } from "../src/core/words.js";

const NOW = Date.parse("2027-01-14T20:05:00Z"); // 13:05 in Vancouver
const at = (clock: string) => Date.parse(`2027-01-14T${clock}:00-07:00`);
const TSA = "vancouver-tsawwassen";
const SWB = "victoria-swartz-bay";

describe("confirmations kept in the browser", () => {
  it("round-trips what it wrote", () => {
    const list = withConfirmed([], { from: TSA, to: SWB, at: at("15:00") }, NOW);
    expect(parseConfirmed(JSON.stringify(list), NOW)).toEqual(list);
    expect(isConfirmed(list, TSA, SWB, at("15:00"))).toBe(true);
    // The other direction is a different sailing.
    expect(isConfirmed(list, SWB, TSA, at("15:00"))).toBe(false);
  });

  it("reads anything else as nothing", () => {
    for (const text of [null, "", "{", "null", "{}", '"x"', "[1,2]", '[{"from":"a","to":"b"}]', '[{"from":"A B","to":"b","at":60000}]', '[{"from":"a","to":"b","at":1.5}]', '[{"from":"a","to":"b","at":61}]']) {
      expect(parseConfirmed(text, NOW), String(text)).toEqual([]);
    }
  });

  it("drops a confirmation six hours after the sailing, and keeps it until then", () => {
    const entry = { from: TSA, to: SWB, at: at("15:00") };
    expect(pruneConfirmed([entry], entry.at + KEEP_AFTER_MS)).toEqual([entry]);
    expect(pruneConfirmed([entry], entry.at + KEEP_AFTER_MS + 1)).toEqual([]);
  });

  it("does not grow without limit, and does not list a sailing twice", () => {
    let list = [] as ReturnType<typeof withConfirmed>;
    for (let i = 0; i < MAX_CONFIRMED + 10; i++) list = withConfirmed(list, { from: TSA, to: SWB, at: at("15:00") + i * 60_000 }, NOW);
    expect(list).toHaveLength(MAX_CONFIRMED);
    list = withConfirmed(list, list[0]!, NOW);
    expect(list).toHaveLength(MAX_CONFIRMED);
    expect(withoutConfirmed(list, list[0]!)).toHaveLength(MAX_CONFIRMED - 1);
  });
});

describe("what the page answers about", () => {
  const feed = recordedFeed();
  const ask = (over: Partial<Question> = {}): Question => ({
    fromId: TSA,
    toId: SWB,
    date: undefined,
    mode: "vehicle",
    hasBooking: false,
    travelMinutes: 30,
    bufferMinutes: 10,
    cutoffMinutes: undefined,
    selectedDeparture: undefined,
    confirmed: [],
    ...over,
  });
  const ok = (q: Question) => {
    const result = answer(feed, q, new Date(NOW));
    if (result.kind !== "ok") throw new Error(result.kind);
    return result;
  };

  it("starts with nothing confirmed, on the first sailing the file expects you could make", () => {
    const result = ok(ask());
    expect(result.rows.every((r) => !r.confirmed)).toBe(true);
    expect(result.headline?.departure.getTime()).toBe(at("14:00"));
    expect(result.headline?.confirmed).toBe(false);
    expect(result.lead).toBe(45);
  });

  it("marks a confirmed sailing, and prefers it to an earlier one nobody checked", () => {
    const result = ok(ask({ confirmed: [at("17:00")] }));
    expect(result.rows.filter((r) => r.confirmed).map((r) => r.departure.getTime())).toEqual([at("17:00")]);
    expect(result.headline?.departure.getTime()).toBe(at("17:00"));
    expect(result.picked).toBe(false);
  });

  it("lets a picked sailing win over a confirmed one", () => {
    const result = ok(ask({ confirmed: [at("17:00")], selectedDeparture: at("15:00") }));
    expect(result.headline?.departure.getTime()).toBe(at("15:00"));
    expect(result.headline?.confirmed).toBe(false);
    expect(result.picked).toBe(true);
  });

  it("moves on from a confirmed sailing once it is too late to make", () => {
    // 13:20: the 14:00 needed you gone by 13:15.
    const result = answer(feed, ask({ confirmed: [at("14:00")] }), new Date("2027-01-14T20:20:00Z"));
    if (result.kind !== "ok") throw new Error(result.kind);
    expect(result.headline?.departure.getTime()).toBe(at("15:00"));
    expect(result.headline?.confirmed).toBe(false);
  });

  it("adds a time the file does not list, in its place in the day, with no arrival", () => {
    const result = ok(ask({ confirmed: [at("16:00")] }));
    const clocks = result.rows.map((r) => [new Date(r.departure).toISOString().slice(11, 16), r.sailing !== undefined, r.confirmed]);
    expect(clocks).toEqual([
      ["21:00", true, false], // 14:00 Pacific
      ["22:00", true, false],
      ["23:00", false, true], // the 16:00 the person entered
      ["00:00", true, false],
      ["01:00", true, false],
      ["02:00", true, false],
      ["04:00", true, false],
    ]);
    expect(result.headline?.sailing).toBeUndefined();
    expect(result.headline?.by.getTime()).toBe(at("15:15"));
  });

  it("ignores a confirmation that is in the past, and one for another day's list", () => {
    expect(ok(ask({ confirmed: [at("12:00")] })).rows.some((r) => r.confirmed)).toBe(false);
    const tomorrow = ok(ask({ confirmed: [at("16:00") + 86_400_000] }));
    expect(tomorrow.rows.some((r) => r.confirmed)).toBe(false);
    expect(tomorrow.headline?.departure.getTime()).toBe(at("14:00"));
  });

  it("says aloud that nothing is confirmed, with how long before to leave and no time to leave", () => {
    const result = ok(ask());
    const text = spoken(result.headline, new Date(NOW), result.lead);
    expect(text).toBe("Not confirmed. The schedule file expects a 14:00 sailing. Check it with BC Ferries. You need to leave 45 min before the sailing you confirm.");
    expect(text).not.toContain("13:15");
    const confirmed = ok(ask({ confirmed: [at("14:00")] }));
    expect(spoken(confirmed.headline, new Date(NOW), confirmed.lead)).toBe("Leave by 13:15 for the 14:00 sailing. That is in 10 min.");
  });
});
