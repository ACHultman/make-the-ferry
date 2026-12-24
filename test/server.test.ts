import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createServer } from "../src/server.js";
import { type FeedSnapshot, FeedUnavailableError } from "../src/source.js";
import { ERAS, type Era, recordedFeed, snapshotOf, syntheticFeed } from "./helpers.js";

/** Thursday 24 December 2026, 13:05 in Vancouver. */
const THURSDAY_1305 = new Date("2026-12-24T20:05:00Z");
/** Thursday 14 January 2027, 13:05 in Vancouver. No public holiday within a week of it. */
const ORDINARY_THURSDAY_1305 = new Date("2027-01-14T20:05:00Z");

/** The web app's warning, word for word. web/e2e/holiday.spec.ts pins the same title. */
const HOLIDAY_TITLE = "Holiday week: these may not be the real times";
const HOLIDAY_DETAIL =
  "It is close to Christmas Day. BC Ferries changes its timetable around holidays and the schedule file I read does not carry those changes, so these are the ordinary weekly times. " +
  "Sailings can be added, moved or missing. Check the day's schedule at bcferries.com before you leave.";
const CHRISTMAS_WARNING = { holiday: "Christmas Day", holiday_date: "2026-12-25", title: HOLIDAY_TITLE, detail: HOLIDAY_DETAIL };

interface Options {
  now?: Date;
  snapshot?: (at: Date) => FeedSnapshot;
  loadFeed?: () => Promise<FeedSnapshot>;
}

const open: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of open.splice(0)) await close();
});

/**
 * The server and an SDK client in one process, joined by an in-memory pipe.
 * It goes through serveStdio, the entry the real binary uses, so the choice
 * of protocol era is under test too.
 */
async function connectIn(era: Era, options: Options = {}) {
  const at = options.now ?? THURSDAY_1305;
  const feed = recordedFeed();
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const handle = serveStdio(
    () =>
      createServer({
        now: () => at,
        loadFeed: options.loadFeed ?? (async () => (options.snapshot ?? ((t) => snapshotOf(feed, t)))(at)),
      }),
    { transport: serverSide },
  );
  const client = new Client({ name: "test", version: "0" }, { versionNegotiation: { mode: era.mode } });
  await client.connect(clientSide);
  open.push(async () => {
    await client.close();
    await handle.close();
  });
  // Listing first lets the client validate structuredContent against each tool's output schema.
  const { tools } = await client.listTools();

  const call = async (name: string, args: Record<string, unknown>) => {
    const result = await client.callTool({ name, arguments: args });
    const content = result.content as { type: string; text: string }[];
    return {
      isError: result.isError === true,
      text: content.map((c) => c.text).join("\n"),
      data: result.structuredContent as any,
    };
  };
  return { client, tools, call };
}

describe.each(ERAS)("the server over $era", (era) => {
  const connect = (options: Options = {}) => connectIn(era, options);

  it("negotiates the era it was asked for", async () => {
    const { client } = await connect();
    expect(client.getNegotiatedProtocolVersion()).toBe(era.negotiated);
    expect(client.getServerVersion()).toMatchObject({ name: "make-the-ferry" });
  });

  describe("the tool list", () => {
    it("offers three read-only tools with input and output schemas", async () => {
      const { tools } = await connect();
      expect(tools.map((t) => t.name).sort()).toEqual(["leave_by", "list_terminals", "next_sailings"]);
      for (const tool of tools) {
        expect(tool.annotations).toEqual({ readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true });
        expect(tool.inputSchema.type).toBe("object");
        expect(tool.outputSchema?.properties).toHaveProperty("source");
        expect(tool.outputSchema?.properties).toHaveProperty("caveats");
        expect(tool.description!.length).toBeGreaterThan(40);
      }
    });

    it("tells the client what it cannot know before any tool is called", async () => {
      const { client } = await connect();
      expect(client.getInstructions()).toMatch(/not affiliated/i);
      expect(client.getInstructions()).toMatch(/cannot see delays, cancellations/);
    });
  });

  describe("a parameter the schema does not know", () => {
    it("is declared closed in every input schema", async () => {
      const { tools } = await connect();
      for (const tool of tools) expect(tool.inputSchema.additionalProperties, tool.name).toBe(false);
    });

    // 0.1.0 dropped the misspelling and answered the question that was left:
    // `qeury` returned every terminal, as if no filter had been asked for.
    const cases: [string, Record<string, unknown>, string][] = [
      ["list_terminals", { qeury: "nanaimo" }, "qeury"],
      ["next_sailings", { from: "tsawwassen", too: "swartz bay" }, "too"],
      ["leave_by", { from: "tsawwassen", to: "swartz bay", drive_minutes: 40, has_boking: true }, "has_boking"],
    ];
    it.each(cases)("%s refuses it with an isError result that names it", async (tool, args, key) => {
      const { call } = await connect();
      const result = await call(tool, args);
      expect(result.isError).toBe(true);
      expect(result.text).toContain(`Unrecognized key: "${key}"`);
      expect(result.data).toBeUndefined();
    });
  });

  describe("a failure nobody planned for", () => {
    // 0.1.0 rethrew, and the SDK handed the exception's message to the model.
    it("is logged in full to stderr and reported to the model as a fault in the server, without the exception's text", async () => {
      const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
      try {
        const bug = new Error("EACCES: permission denied, open '/Users/someone/.cache/make-the-ferry/feed.zip'");
        const { call } = await connect({
          loadFeed: async () => {
            throw bug;
          },
        });
        const result = await call("next_sailings", { from: "tsawwassen" });
        expect(result.isError).toBe(true);
        expect(result.text).toBe("Something went wrong inside the server. The details are in its log (stderr), not here.");
        expect(result.text).not.toMatch(/EACCES|someone/);
        expect(logged).toHaveBeenCalledWith("make-the-ferry: unexpected error in next_sailings:", bug);
      } finally {
        logged.mockRestore();
      }
    });

    it("leaves a deliberate refusal exactly as it was written, and logs nothing", async () => {
      const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
      try {
        const { call } = await connect();
        const result = await call("next_sailings", { from: "tsawwassen", to: "halifax" });
        expect(result.text).toBe('No terminal matches "halifax". Call list_terminals to see the 51 it knows.');
        expect(logged).not.toHaveBeenCalled();
      } finally {
        logged.mockRestore();
      }
    });
  });

  describe("list_terminals", () => {
    it("lists terminals with where they sail", async () => {
      const { call } = await connect();
      const { data, isError } = await call("list_terminals", { query: "tsawwassen" });
      expect(isError).toBe(false);
      expect(data.terminals).toHaveLength(1);
      expect(data.terminals[0]).toMatchObject({ id: "vancouver-tsawwassen", name: "Vancouver (Tsawwassen)" });
      expect(data.terminals[0].sails_to.map((d: any) => d.name)).toContain("Victoria (Swartz Bay)");
      expect(data.terminals[0].latitude).toBeCloseTo(49.0, 0);
    });

    it("finds a terminal by a name only its berth carries", async () => {
      const { call } = await connect();
      const { data } = await call("list_terminals", { query: "nanaimo" });
      expect(data.terminals.map((t: any) => t.name)).toEqual(["Departure Bay (Nanaimo)", "Duke Point"]);
    });

    it("refuses a query that matches nothing", async () => {
      const { call } = await connect();
      const result = await call("list_terminals", { query: "halifax" });
      expect(result.isError).toBe(true);
      expect(result.text).toMatch(/No terminal name contains "halifax"/);
    });
  });

  describe("next_sailings", () => {
    it("gives the next sailings from now, with every fact stamped", async () => {
      const { call } = await connect();
      const { data, text, isError } = await call("next_sailings", { from: "tsawwassen", to: "swartz bay" });

      expect(isError).toBe(false);
      expect(data.sailings.map((s: any) => s.departs_local)).toEqual(["14:00", "15:00", "17:00", "18:00", "19:00"]);
      expect(data.sailings[1]).toMatchObject({
        departs_at: "2026-12-24T15:00:00-07:00",
        arrives_at: "2026-12-24T16:35:00-07:00",
        local_date: "2026-12-24",
        duration_minutes: 95,
        departs_in_minutes: 115,
        route: "Vancouver - Victoria (Tsawwassen-Swartz Bay)",
        stops: [],
        by_request: false,
      });
      expect(data).toMatchObject({
        as_of: "2026-12-24T13:05:00-07:00",
        timezone: "America/Vancouver",
        whole_day: false,
        searched_from: "2026-12-24T13:05:00-07:00",
        next_after: null,
        holiday_warning: CHRISTMAS_WARNING,
      });
      expect(data.source).toEqual({
        name: "BC Ferries GTFS schedule feed",
        publisher: "Trillium Solutions, Inc.",
        url: "https://feed.example.test/gtfs.zip",
        license: "not stated by the publisher",
        feed_version: "UTC: 26-Nov-2026 18:27",
        valid_from: "2026-11-26",
        valid_to: "2027-03-31",
        downloaded_at: "2026-12-24T10:05:00-07:00",
        last_checked_at: "2026-12-24T12:53:00-07:00",
        last_modified: "2026-11-26T11:45:53-07:00",
        age_minutes: 12,
        stale: false,
        stale_reason: null,
      });
      expect(text).toBe(
        [
          "Vancouver (Tsawwassen) to Victoria (Swartz Bay), from Thu 24 Dec 13:05",
          "",
          `${HOLIDAY_TITLE}. ${HOLIDAY_DETAIL}`,
          "",
          "14:00, arrives 15:35 (1 h 35 min)",
          "15:00, arrives 16:35 (1 h 35 min)",
          "17:00, arrives 18:35 (1 h 35 min)",
          "18:00, arrives 19:35 (1 h 35 min)",
          "19:00, arrives 20:35 (1 h 35 min)",
          "",
          "Scheduled times only. No delays, cancellations, or how full a sailing is.",
          "This feed version carries no date-specific exceptions, so holiday changes will not show.",
          'Source: BC Ferries GTFS schedule feed, version "UTC: 26-Nov-2026 18:27", last checked 12 min ago.',
        ].join("\n"),
      );
    });

    it("uses today in Vancouver, not today in UTC", async () => {
      // 20:30 on the 24th in Vancouver. In UTC it is already the 25th.
      const { call } = await connect({ now: new Date("2026-12-25T03:30:00Z") });
      const { data, text } = await call("next_sailings", { from: "tsawwassen", to: "swartz bay", limit: 2 });
      expect(data.sailings.map((s: any) => s.departs_at)).toEqual(["2026-12-24T21:00:00-07:00", "2026-12-25T07:00:00-07:00"]);
      expect(text).toContain("from Thu 24 Dec 20:30");
      expect(text).toContain("Fri 25 Dec:\n07:00, arrives 08:35");
    });

    it("returns a whole day when given a date, and nothing from the day after", async () => {
      const { call } = await connect();
      const { data } = await call("next_sailings", { from: "swartz bay", to: "tsawwassen", date: "2026-12-27" });
      expect(data.whole_day).toBe(true);
      expect(data.searched_from).toBe("2026-12-27T00:00:00-07:00");
      expect(data.sailings.length).toBeGreaterThan(5);
      expect(new Set(data.sailings.map((s: any) => s.local_date))).toEqual(new Set(["2026-12-27"]));
      expect(data.sailings[0].departs_local).toBe("07:00");
    });

    it("starts a dated search from now when the date is today", async () => {
      const { call } = await connect();
      const { data } = await call("next_sailings", { from: "tsawwassen", to: "swartz bay", date: "2026-12-24" });
      expect(data.sailings[0].departs_local).toBe("14:00");
      expect(data.sailings.at(-1).departs_local).toBe("21:00");
    });

    it("filters by a time of day", async () => {
      const { call } = await connect();
      const { data } = await call("next_sailings", { from: "tsawwassen", to: "swartz bay", date: "2026-12-28", after: "16:30", limit: 2 });
      expect(data.sailings.map((s: any) => s.departs_local)).toEqual(["17:00", "19:00"]);
    });

    it("says when the next one is if nothing sails that day", async () => {
      const { call } = await connect();
      const { data, text } = await call("next_sailings", { from: "port hardy", to: "bella bella", date: "2026-12-28" });
      expect(data.sailings).toEqual([]);
      expect(data.next_after).toMatchObject({ departs_at: "2027-01-02T18:00:00-07:00", arrives_at: "2027-01-03T00:00:00-07:00" });
      expect(text).toContain("Nothing scheduled in that window.\nThe next one is Sat 2 Jan at 18:00.");
    });

    it("lists every departure from a terminal when no destination is given", async () => {
      const { call } = await connect();
      const { data, text } = await call("next_sailings", { from: "horseshoe bay", limit: 6 });
      expect(data.to).toBeNull();
      expect(new Set(data.sailings.map((s: any) => s.to.name)).size).toBeGreaterThan(1);
      expect(text).toMatch(/^Horseshoe Bay \(Vancouver\) to anywhere/);
    });

    it("names intermediate stops and by-request calls", async () => {
      const at = new Date("2026-06-13T13:00:00Z");
      const feed = syntheticFeed();
      const { call } = await connect({ now: at, snapshot: (t) => snapshotOf(feed, t) });
      const direct = await call("next_sailings", { from: "alder", to: "cedar cove", limit: 1 });
      expect(direct.data.sailings[0].stops).toEqual(["Birch Island"]);
      expect(direct.text).toContain("15:00, arrives 16:30 (1 h 30 min, via Birch Island)");
      // The synthetic feed does have calendar exceptions, so that caveat is absent.
      expect(direct.data.caveats).toEqual(["Scheduled times only. No delays, cancellations, or how full a sailing is."]);

      const flag = await call("next_sailings", { from: "alder", to: "cedar point", limit: 1 });
      expect(flag.data.sailings[0].by_request).toBe(true);
      expect(flag.text).toContain("(by request: call the operator)");
    });

    describe("refusals come back as isError results the model can act on", () => {
      const cases: [string, Record<string, unknown>, RegExp][] = [
        ["an ambiguous terminal", { from: "nanaimo", to: "tsawwassen" }, /"nanaimo" could be more than one departure terminal: .*Duke Point \(duke-point\).*Say which\./],
        ["an unknown terminal", { from: "tsawwassen", to: "halifax" }, /No terminal matches "halifax"\. Call list_terminals/],
        ["the same terminal twice", { from: "tsawwassen", to: "vancouver-tsawwassen" }, /is not a ferry trip/],
        ["terminals with no direct sailing", { from: "tsawwassen", to: "horseshoe bay" }, /no direct sailing from Vancouver \(Tsawwassen\) to Horseshoe Bay \(Vancouver\)\. From Vancouver \(Tsawwassen\) it sails to: .*Duke Point.*does not plan connections/],
        ["a date that is not a date", { from: "tsawwassen", to: "swartz bay", date: "next friday" }, /"next friday" is not a date\. Use YYYY-MM-DD\./],
        ["a date that does not exist", { from: "tsawwassen", to: "swartz bay", date: "2027-02-30" }, /is not a date/],
        ["a date the feed does not cover", { from: "tsawwassen", to: "swartz bay", date: "2027-07-01" }, /covers 2026-11-26 to 2027-03-31\. 2027-07-01 is outside that/],
        ["a time that is not a time", { from: "tsawwassen", to: "swartz bay", after: "3pm" }, /"3pm" is not a time\. Use HH:MM/],
      ];
      it.each(cases)("%s", async (_name, args, message) => {
        const { call } = await connect();
        const result = await call("next_sailings", args);
        expect(result.isError).toBe(true);
        expect(result.text).toMatch(message);
        expect(result.data).toBeUndefined();
      });

      it("arguments that fail the input schema", async () => {
        const { call } = await connect();
        const result = await call("next_sailings", { from: "tsawwassen", limit: 999 });
        expect(result.isError).toBe(true);
        expect(result.text).toMatch(/limit/);
      });
    });

    it("declares a length for every string it takes, and does not echo an oversized one back", async () => {
      const { call, tools } = await connect();
      for (const tool of tools) {
        for (const [name, property] of Object.entries((tool.inputSchema as any).properties as Record<string, any>)) {
          if (property.type === "string" && !property.enum) expect(property.maxLength, `${tool.name}.${name}`).toBeGreaterThan(0);
        }
      }
      const result = await call("next_sailings", { from: "tsawwassen", date: "9".repeat(5000) });
      expect(result.isError).toBe(true);
      expect(result.text.length).toBeLessThan(1000);
    });

    it("says how old the data is when it could not be refreshed", async () => {
      const feed = recordedFeed();
      const { call } = await connect({ snapshot: (t) => snapshotOf(feed, t, "Could not refresh the schedule feed: fetch failed") });
      const { data, text, isError } = await call("next_sailings", { from: "tsawwassen", to: "swartz bay", limit: 1 });
      expect(isError).toBe(false);
      expect(data.source).toMatchObject({ stale: true, stale_reason: "Could not refresh the schedule feed: fetch failed" });
      expect(text).toContain("The schedule could not be refreshed, so this uses the copy downloaded 2026-12-24T10:05:00-07:00.");
    });

    it("fails plainly when there is no schedule to be had", async () => {
      const { call } = await connect({
        loadFeed: async () => {
          throw new FeedUnavailableError("Could not refresh the schedule feed: the request timed out");
        },
      });
      const result = await call("next_sailings", { from: "tsawwassen", to: "swartz bay" });
      expect(result.isError).toBe(true);
      expect(result.text).toBe("Could not refresh the schedule feed: the request timed out");
    });
  });

  describe("near a public holiday, while the feed carries no holiday changes", () => {
    const route = { from: "tsawwassen", to: "swartz bay" };

    it("declares the warning in the output schema of the two tools that give times, and not the third", async () => {
      const { tools } = await connect();
      const declared = (name: string) => Object.keys(tools.find((t) => t.name === name)!.outputSchema!.properties!);
      expect(declared("next_sailings")).toContain("holiday_warning");
      expect(declared("leave_by")).toContain("holiday_warning");
      expect(declared("list_terminals")).not.toContain("holiday_warning");
    });

    it("says nothing on an ordinary day", async () => {
      const { call } = await connect({ now: ORDINARY_THURSDAY_1305 });
      const next = await call("next_sailings", route);
      expect(next.data.holiday_warning).toBeNull();
      expect(next.text).not.toContain("Holiday week");
      const leave = await call("leave_by", { ...route, drive_minutes: 40 });
      expect(leave.data.holiday_warning).toBeNull();
      expect(leave.text).not.toContain("Holiday week");
    });

    it("warns when the date asked about is near a holiday, weeks ahead of today", async () => {
      // Family Day 2027 is Monday 15 February. The 12th is three days before it.
      const { call } = await connect({ now: ORDINARY_THURSDAY_1305 });
      const expected = { holiday: "Family Day", holiday_date: "2027-02-15", title: HOLIDAY_TITLE };
      const next = await call("next_sailings", { ...route, date: "2027-02-12" });
      expect(next.data.holiday_warning).toMatchObject(expected);
      expect(next.text.split("\n")[2]).toMatch(/^Holiday week: these may not be the real times\. It is close to Family Day\. /);
      const leave = await call("leave_by", { ...route, drive_minutes: 40, date: "2027-02-12", sailing_time: "15:00" });
      expect(leave.data.holiday_warning).toMatchObject(expected);
      expect(leave.text.split("\n")[2]).toMatch(/^Holiday week: these may not be the real times\. It is close to Family Day\. /);
    });

    it("keeps to the window: four days before a holiday to three days after", async () => {
      const { call } = await connect({ now: ORDINARY_THURSDAY_1305 });
      const warned = async (date: string) => (await call("next_sailings", { ...route, date })).data.holiday_warning !== null;
      expect(await warned("2027-02-10")).toBe(false);
      expect(await warned("2027-02-11")).toBe(true);
      expect(await warned("2027-02-18")).toBe(true);
      expect(await warned("2027-02-19")).toBe(false);
    });

    it("puts the warning above the times, and leaves the times in", async () => {
      const { call } = await connect();
      const { text, data } = await call("next_sailings", route);
      expect(text.indexOf("Holiday week")).toBeGreaterThan(0);
      expect(text.indexOf("Holiday week")).toBeLessThan(text.indexOf("14:00, arrives"));
      expect(data.sailings).toHaveLength(5);
      // The standing caveat is still there. The warning is in addition to it.
      expect(data.caveats).toContain("This feed version carries no date-specific exceptions, so holiday changes will not show.");
    });

    it("does not warn when the feed has date-specific exceptions, because then it may have the holiday timetable", async () => {
      // The synthetic feed has calendar_dates rows. 24 December 2026 is as near a holiday as it gets.
      const feed = syntheticFeed();
      const { call } = await connect({ snapshot: (t) => snapshotOf(feed, t) });
      const next = await call("next_sailings", { from: "alder", to: "cedar cove" });
      expect(next.isError).toBe(false);
      expect(next.data.holiday_warning).toBeNull();
      expect(next.text).not.toContain("Holiday week");
      const leave = await call("leave_by", { from: "alder", to: "cedar cove", drive_minutes: 15 });
      expect(leave.data.holiday_warning).toBeNull();
      expect(leave.text).not.toContain("Holiday week");
    });
  });

  describe("leave_by", () => {
    it("works back from the sailing through cutoff, drive and buffer", async () => {
      const { call } = await connect();
      const { data, text, isError } = await call("leave_by", { from: "tsawwassen", to: "swartz bay", drive_minutes: 40, has_booking: true });

      expect(isError).toBe(false);
      expect(data.cutoff).toEqual({
        closes_minutes_before: 30,
        opens_minutes_before: 60,
        basis: "terminal",
        rule: "Booking check-in for vehicles at Vancouver (Tsawwassen) opens 60 and closes 30 minutes before the scheduled departure.",
        source_url: "https://www.bcferries.com/travel-boarding/terminal-directions-parking-food/vancouver-tsawwassen/TSA",
        as_read: "2026-03-03",
      });
      expect(data.options.map((o: any) => [o.departs_local, o.leave_by_local, o.leave_in_minutes, o.verdict])).toEqual([
        ["14:00", "12:40", -25, "too_late"],
        ["15:00", "13:40", 35, "on_time"],
        ["17:00", "15:40", 155, "on_time"],
      ]);
      expect(data.options[1]).toMatchObject({
        check_in_closes_at: "2026-12-24T14:30:00-07:00",
        leave_by: "2026-12-24T13:40:00-07:00",
        leave_no_earlier_than: "2026-12-24T13:20:00-07:00",
      });
      expect(data.recommended).toBe(1);
      expect(data).toMatchObject({ travel_mode: "vehicle", has_booking: true, drive_minutes: 40, buffer_minutes: 10 });
      expect(data.holiday_warning).toEqual(CHRISTMAS_WARNING);
      expect(text).toBe(
        [
          "Vancouver (Tsawwassen) to Victoria (Swartz Bay), driving on, with a booking.",
          "",
          `${HOLIDAY_TITLE}. ${HOLIDAY_DETAIL}`,
          "",
          "14:00: too late. You needed to leave by 12:40, 25 min ago.",
          "15:00: leave by 13:40. That is in 35 min. Not before 13:20, or you arrive before check-in opens.",
          "17:00: leave by 15:40. That is in 2 h 35 min. Not before 15:20, or you arrive before check-in opens.",
          "",
          "Working: departure, minus 30 min cutoff, minus 40 min drive, minus 10 min buffer.",
          "Booking check-in for vehicles at Vancouver (Tsawwassen) opens 60 and closes 30 minutes before the scheduled departure. (Operator's terminal page, as read 2026-03-03. Not live.)",
          "",
          "Scheduled times only. No delays, cancellations, or how full a sailing is.",
          "This feed version carries no date-specific exceptions, so holiday changes will not show.",
          'Source: BC Ferries GTFS schedule feed, version "UTC: 26-Nov-2026 18:27", last checked 12 min ago.',
        ].join("\n"),
      );
    });

    it("says leave now when it is that close, and is honest about what a cutoff buys you", async () => {
      const { call } = await connect();
      // No booking: 5 min cutoff + 40 drive + 10 buffer = 55, and the 14:00 is 55 minutes away.
      const { data, text } = await call("leave_by", { from: "tsawwassen", to: "swartz bay", drive_minutes: 40 });
      expect(data.options[0]).toMatchObject({ departs_local: "14:00", leave_in_minutes: 0, verdict: "leave_now", leave_no_earlier_than: null });
      expect(data.recommended).toBe(0);
      expect(text).toContain("14:00: leave by 13:05. Leave now.");
      expect(data.caveats[0]).toBe("Making the cutoff without a booking gets you into the line-up. It does not get you onto the boat.");
    });

    it("uses the foot passenger cutoff when walking on", async () => {
      const { call } = await connect();
      const { data } = await call("leave_by", { from: "tsawwassen", to: "swartz bay", drive_minutes: 40, travel_mode: "foot", buffer_minutes: 0 });
      expect(data.cutoff.closes_minutes_before).toBe(10);
      expect(data.options[0]).toMatchObject({ departs_local: "14:00", leave_by_local: "13:10" });
      expect(data.caveats[0]).toMatch(/^Scheduled times only/);
    });

    it("aims at a named sailing, and keeps the one after as a fallback", async () => {
      const { call } = await connect();
      const { data } = await call("leave_by", { from: "tsawwassen", to: "swartz bay", drive_minutes: 20, has_booking: true, sailing_time: "17:00" });
      expect(data.options.map((o: any) => o.departs_local)).toEqual(["17:00", "18:00"]);
      expect(data.options[0].leave_by_local).toBe("16:00");
    });

    it("refuses a sailing that is not on the schedule, and lists the ones that are", async () => {
      const { call } = await connect();
      const result = await call("leave_by", { from: "tsawwassen", to: "swartz bay", drive_minutes: 20, sailing_time: "16:00" });
      expect(result.isError).toBe(true);
      expect(result.text).toMatch(/There is no 16:00 sailing from Vancouver \(Tsawwassen\) to Victoria \(Swartz Bay\) on Thu 24 Dec\. Scheduled that day: 07:00, .*15:00, 17:00/);
    });

    it("skips past everything you can no longer make to the first you can", async () => {
      const { call } = await connect();
      // A five-hour drive: the first makeable sailing is the 19:00 (leave by 13:15 with a booking).
      const { data } = await call("leave_by", { from: "tsawwassen", to: "swartz bay", drive_minutes: 300, has_booking: true });
      expect(data.options.map((o: any) => [o.departs_local, o.verdict])).toEqual([
        ["17:00", "too_late"],
        ["18:00", "too_late"],
        ["19:00", "on_time"],
      ]);
      expect(data.recommended).toBe(2);
    });

    it("plans a future day, with leave-by times that can fall the night before", async () => {
      const { call } = await connect();
      const { data, text } = await call("leave_by", { from: "tsawwassen", to: "swartz bay", drive_minutes: 420, has_booking: true, date: "2026-12-26", sailing_time: "07:00" });
      expect(data.options[0]).toMatchObject({ departs_at: "2026-12-26T07:00:00-07:00", leave_by: "2026-12-25T23:20:00-07:00" });
      expect(text).toContain("Sat 26 Dec 07:00: leave by Fri 25 Dec 23:20.");
    });

    it("takes the caller's cutoff over its own and labels it", async () => {
      const { call } = await connect();
      const { data } = await call("leave_by", { from: "tsawwassen", to: "swartz bay", drive_minutes: 10, cutoff_minutes: 45, buffer_minutes: 0 });
      expect(data.cutoff).toMatchObject({ closes_minutes_before: 45, basis: "caller", source_url: null, as_read: null });
      expect(data.options[0]).toMatchObject({ departs_local: "14:00", leave_by_local: "13:05" });
    });

    it("labels an assumed cutoff as an assumption", async () => {
      const at = new Date("2026-06-13T13:00:00Z");
      const feed = syntheticFeed();
      const { call } = await connect({ now: at, snapshot: (t) => snapshotOf(feed, t) });
      const { data, text } = await call("leave_by", { from: "alder", to: "cedar cove", drive_minutes: 15 });
      expect(data.cutoff).toMatchObject({ basis: "typical", closes_minutes_before: 10, as_read: null });
      expect(text).toContain("No published cutoff on file for Alder Bay to Cedar Cove (North). Assuming 10 minutes");
    });

    it("refuses a fare the operator does not sell", async () => {
      const { call } = await connect();
      const result = await call("leave_by", { from: "horseshoe bay", to: "departure bay", drive_minutes: 30 });
      expect(result.isError).toBe(true);
      expect(result.text).toBe(
        "Vehicles from Horseshoe Bay to Departure Bay must be booked and paid in advance. Drive-up fares are not sold in this direction. Ask again with has_booking: true.",
      );
      const walking = await call("leave_by", { from: "horseshoe bay", to: "departure bay", drive_minutes: 30, travel_mode: "foot" });
      expect(walking.isError).toBe(false);
    });

    it("rejects a fractional cutoff at the schema instead of failing its own output schema", async () => {
      // cutoff.closes_minutes_before is declared an integer. 7.5 used to get through the input
      // schema and come back as "Output validation error".
      const { call, tools } = await connect();
      const result = await call("leave_by", { from: "tsawwassen", to: "swartz bay", drive_minutes: 10, cutoff_minutes: 7.5 });
      expect(result.isError).toBe(true);
      expect(result.text).toMatch(/cutoff_minutes/);
      expect(result.text).not.toMatch(/Output validation/);
      const schema = tools.find((t) => t.name === "leave_by")!.inputSchema as any;
      expect(schema.properties.cutoff_minutes.type).toBe("integer");
    });

    it("accepts a fractional drive time, which has no integer to violate", async () => {
      const { call } = await connect();
      const result = await call("leave_by", { from: "tsawwassen", to: "swartz bay", drive_minutes: 12.5 });
      expect(result.isError).toBe(false);
      expect(result.data.drive_minutes).toBe(12.5);
    });

    it("rejects nonsense drive times at the schema", async () => {
      const { call } = await connect();
      const result = await call("leave_by", { from: "tsawwassen", to: "swartz bay", drive_minutes: -5 });
      expect(result.isError).toBe(true);
    });
  });
});
