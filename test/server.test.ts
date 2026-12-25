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

/** The web app's warning, word for word. web/e2e/holiday.spec.ts pins the same titles. */
const PERIOD_TITLE = "Holiday timetable: this list is probably wrong";
const PERIOD_DETAIL =
  "BC Ferries runs a separate timetable from Thu 17 Dec to Wed 30 Dec, around Christmas Day. " +
  "The schedule file I read had the ordinary one for those dates on the busiest routes: sailings were added, moved and missing. " +
  "Use BC Ferries' own schedule for this date.";
const CHRISTMAS_WARNING = { kind: "holiday_timetable", holiday: "Christmas Day", holiday_date: "2026-12-25", title: PERIOD_TITLE, detail: PERIOD_DETAIL };
const HOLIDAY_TITLE = "Public holiday: this list is probably wrong";

const TSA_SWB_URL = "https://www.bcferries.com/routes-fares/schedules/seasonal/TSA-SWB";
const TSA_SWB_FINDING =
  "Compared with BC Ferries' site on 2026-12-24. Wrong on 119 of the 180 days I compared, ordinary weeks included. It lists sailings that do not run and leaves out ones that do.";
const NOT_CONFIRMED = `Not confirmed. These times come from a third-party schedule file, not from BC Ferries. Check with BC Ferries before anyone leaves: ${TSA_SWB_URL}`;
const UNCONFIRMED_CAVEAT =
  "Times from the schedule file are expected, not confirmed. When I compared it with BC Ferries' site on 24 December 2026 it was wrong about the busiest route on most days.";
const SCHEDULE_ONLY = "Scheduled times only. No delays, cancellations, or how full a sailing is.";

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
      expect(data.expected_sailings.map((s: any) => s.departs_local)).toEqual(["14:00", "15:00", "17:00", "18:00", "19:00"]);
      expect(data.expected_sailings[1]).toMatchObject({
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
        confirmed: false,
        check_url: TSA_SWB_URL,
        accuracy: {
          record: "wrong_on_ordinary_days",
          finding: TSA_SWB_FINDING,
          checked_on: "2026-12-24",
          current: true,
          report_url: "https://github.com/ACHultman/make-the-ferry/blob/main/docs/accuracy.md",
        },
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
          NOT_CONFIRMED,
          `This route: ${TSA_SWB_FINDING}`,
          "",
          `${PERIOD_TITLE}. ${PERIOD_DETAIL}`,
          "",
          "14:00 expected, arrives 15:35 (1 h 35 min)",
          "15:00 expected, arrives 16:35 (1 h 35 min)",
          "17:00 expected, arrives 18:35 (1 h 35 min)",
          "18:00 expected, arrives 19:35 (1 h 35 min)",
          "19:00 expected, arrives 20:35 (1 h 35 min)",
          "",
          UNCONFIRMED_CAVEAT,
          SCHEDULE_ONLY,
          "This feed version carries no date-specific exceptions, so holiday changes will not show.",
          'Source: BC Ferries GTFS schedule feed, version "UTC: 26-Nov-2026 18:27", last checked 12 min ago.',
        ].join("\n"),
      );
    });

    it("uses today in Vancouver, not today in UTC", async () => {
      // 20:30 on the 24th in Vancouver. In UTC it is already the 25th.
      const { call } = await connect({ now: new Date("2026-12-25T03:30:00Z") });
      const { data, text } = await call("next_sailings", { from: "tsawwassen", to: "swartz bay", limit: 2 });
      expect(data.expected_sailings.map((s: any) => s.departs_at)).toEqual(["2026-12-24T21:00:00-07:00", "2026-12-25T07:00:00-07:00"]);
      expect(text).toContain("from Thu 24 Dec 20:30");
      expect(text).toContain("Fri 25 Dec:\n07:00 expected, arrives 08:35");
    });

    it("returns a whole day when given a date, and nothing from the day after", async () => {
      const { call } = await connect();
      const { data } = await call("next_sailings", { from: "swartz bay", to: "tsawwassen", date: "2026-12-27" });
      expect(data.whole_day).toBe(true);
      expect(data.searched_from).toBe("2026-12-27T00:00:00-07:00");
      expect(data.expected_sailings.length).toBeGreaterThan(5);
      expect(new Set(data.expected_sailings.map((s: any) => s.local_date))).toEqual(new Set(["2026-12-27"]));
      expect(data.expected_sailings[0].departs_local).toBe("07:00");
    });

    it("starts a dated search from now when the date is today", async () => {
      const { call } = await connect();
      const { data } = await call("next_sailings", { from: "tsawwassen", to: "swartz bay", date: "2026-12-24" });
      expect(data.expected_sailings[0].departs_local).toBe("14:00");
      expect(data.expected_sailings.at(-1).departs_local).toBe("21:00");
    });

    it("filters by a time of day", async () => {
      const { call } = await connect();
      const { data } = await call("next_sailings", { from: "tsawwassen", to: "swartz bay", date: "2026-12-28", after: "16:30", limit: 2 });
      expect(data.expected_sailings.map((s: any) => s.departs_local)).toEqual(["17:00", "19:00"]);
    });

    it("says when the next one is if nothing sails that day", async () => {
      const { call } = await connect();
      const { data, text } = await call("next_sailings", { from: "port hardy", to: "bella bella", date: "2026-12-28" });
      expect(data.expected_sailings).toEqual([]);
      expect(data.next_after).toMatchObject({ departs_at: "2027-01-02T18:00:00-07:00", arrives_at: "2027-01-03T00:00:00-07:00" });
      expect(text).toContain("The file lists nothing in that window.\nThe next one it lists is Sat 2 Jan at 18:00.");
    });

    it("lists every departure from a terminal when no destination is given", async () => {
      const { call } = await connect();
      const { data, text } = await call("next_sailings", { from: "horseshoe bay", limit: 6 });
      expect(data.to).toBeNull();
      expect(new Set(data.expected_sailings.map((s: any) => s.to.name)).size).toBeGreaterThan(1);
      expect(text).toMatch(/^Horseshoe Bay \(Vancouver\) to anywhere/);
      // No one route to speak for, so no route's record and the operator's list of schedules.
      expect(data.accuracy.record).toBe("not_checked");
      expect(data.accuracy.finding).toMatch(/^Departures to more than one place\. Ask about one destination/);
      expect(data.check_url).toBe("https://www.bcferries.com/routes-fares/schedules");
    });

    it("names intermediate stops and by-request calls", async () => {
      const at = new Date("2026-06-13T13:00:00Z");
      const feed = syntheticFeed();
      const { call } = await connect({ now: at, snapshot: (t) => snapshotOf(feed, t) });
      const direct = await call("next_sailings", { from: "alder", to: "cedar cove", limit: 1 });
      expect(direct.data.expected_sailings[0].stops).toEqual(["Birch Island"]);
      expect(direct.text).toContain("15:00 expected, arrives 16:30 (1 h 30 min, via Birch Island)");
      // The synthetic feed does have calendar exceptions, so that caveat is absent.
      expect(direct.data.caveats).toEqual([UNCONFIRMED_CAVEAT, SCHEDULE_ONLY]);
      // A feed that is not the one I compared: the record does not carry over to it.
      expect(direct.data.accuracy).toMatchObject({ record: "not_checked", current: false });
      expect(direct.data.accuracy.finding).toMatch(/The file in use now is a different one, or that timetable has ended\. Nobody has checked this one\.$/);

      const flag = await call("next_sailings", { from: "alder", to: "cedar point", limit: 1 });
      expect(flag.data.expected_sailings[0].by_request).toBe(true);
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

  describe("on a public holiday, and in the operator's holiday timetables", () => {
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
      expect(next.text).not.toContain("this list is probably wrong");
      const leave = await call("leave_by", { ...route, drive_minutes: 40 });
      expect(leave.data.holiday_warning).toBeNull();
      expect(leave.text).not.toContain("this list is probably wrong");
    });

    it("names the holiday when the date asked about is one, weeks ahead of today", async () => {
      // New Year's Day is outside every recorded holiday timetable, so only the computed rule can catch it.
      const { call } = await connect({ now: new Date("2026-12-10T20:05:00Z") });
      const expected = { kind: "public_holiday", holiday: "New Year's Day", holiday_date: "2027-01-01", title: HOLIDAY_TITLE };
      const next = await call("next_sailings", { ...route, date: "2027-01-01" });
      expect(next.data.holiday_warning).toMatchObject(expected);
      expect(next.data.holiday_warning.detail).toBe(
        "Fri 1 Jan is New Year's Day. On Christmas Day and New Year's Day the schedule file I read was wrong on 9 of the 12 routes I compared: it listed sailings that did not run. Use BC Ferries' own schedule for this date.",
      );
      const leave = await call("leave_by", { ...route, drive_minutes: 40, date: "2027-01-01", sailing_time: "15:00" });
      expect(leave.data.holiday_warning).toMatchObject(expected);
      expect(leave.text).toContain("Public holiday: this list is probably wrong. Fri 1 Jan is New Year's Day.");
    });

    it("keeps to the operator's own dates: the guessed week either side of a holiday is gone", async () => {
      const { call } = await connect({ now: ORDINARY_THURSDAY_1305 });
      const warning = async (date: string) => (await call("next_sailings", { ...route, date })).data.holiday_warning;
      // The operator's Family Day timetable runs 11 to 16 February 2027.
      expect(await warning("2027-02-10")).toBeNull();
      expect(await warning("2027-02-11")).toMatchObject({ kind: "holiday_timetable", holiday: "Family Day", holiday_date: "2027-02-15" });
      expect(await warning("2027-02-15")).toMatchObject({ kind: "public_holiday", holiday: "Family Day" });
      expect(await warning("2027-02-16")).toMatchObject({ kind: "holiday_timetable" });
      // 0.2.1 warned on the 17th and 18th too. Nothing I measured says to.
      expect(await warning("2027-02-17")).toBeNull();
      // Three days after New Year's Day used to be warned about. Four days before it, too.
      expect(await warning("2027-01-04")).toBeNull();
      expect(await warning("2026-12-31")).toBeNull();
    });

    it("puts the warning above the times, and leaves the times in, marked expected", async () => {
      const { call } = await connect();
      const { text, data } = await call("next_sailings", route);
      expect(text.indexOf("Holiday timetable")).toBeGreaterThan(0);
      expect(text.indexOf("Holiday timetable")).toBeLessThan(text.indexOf("14:00 expected, arrives"));
      expect(data.expected_sailings).toHaveLength(5);
      // The standing caveat is still there. The warning is in addition to it.
      expect(data.caveats).toContain("This feed version carries no date-specific exceptions, so holiday changes will not show.");
    });

    it("warns whatever the feed carries: exceptions in it are no evidence that they are the right ones", async () => {
      // The synthetic feed has calendar_dates rows. 0.2.1 took that as a reason to say nothing.
      const feed = syntheticFeed();
      const { call } = await connect({ snapshot: (t) => snapshotOf(feed, t) });
      const next = await call("next_sailings", { from: "alder", to: "cedar cove" });
      expect(next.isError).toBe(false);
      expect(next.data.holiday_warning).not.toBeNull();
      expect(next.text).toContain("this list is probably wrong");
    });
  });

  describe("what comparing the feed with the operator's site found", () => {
    it("is declared by the two tools that give times, with where to check", async () => {
      const { tools } = await connect();
      for (const name of ["next_sailings", "leave_by"]) {
        const properties = tools.find((t) => t.name === name)!.outputSchema!.properties as Record<string, any>;
        expect(Object.keys(properties), name).toEqual(expect.arrayContaining(["accuracy", "check_url"]));
        expect(properties["accuracy"].properties.record.enum).toEqual(["matched", "wrong_on_holidays", "wrong_on_ordinary_days", "not_checked"]);
      }
    });

    it("tells the client, before any tool is called, that the times are not confirmed", async () => {
      const { client } = await connect();
      const instructions = client.getInstructions() ?? "";
      expect(instructions).toContain("every time from this server is expected, not confirmed");
      expect(instructions).toContain("Never set it on their behalf.");
    });

    it.each([
      ["a route that was the same every day", { from: "horseshoe bay", to: "langdale" }, "matched", "HSB-LNG", /The same on all 82 days I compared/],
      ["the same route the other way round", { from: "langdale", to: "horseshoe bay" }, "matched", "HSB-LNG", /The same on all 82 days/],
      ["a route that was wrong only on holidays", { from: "tsawwassen", to: "duke point" }, "wrong_on_holidays", "TSA-DUK", /Wrong from 25 to 28 December and on New Year's Day/],
      ["a route that was wrong on ordinary days", { from: "swartz bay", to: "tsawwassen" }, "wrong_on_ordinary_days", "TSA-SWB", /Wrong on 119 of the 180 days/],
    ])("%s", async (_name, route, record, code, finding) => {
      const { call } = await connect({ now: ORDINARY_THURSDAY_1305 });
      const { data, text } = await call("next_sailings", route);
      expect(data.accuracy).toMatchObject({ record, current: true, checked_on: "2026-12-24" });
      expect(data.accuracy.finding).toMatch(finding);
      expect(data.check_url).toBe(`https://www.bcferries.com/routes-fares/schedules/seasonal/${code}`);
      expect(data.confirmed).toBe(false);
      // Whatever the record, the times are still unconfirmed and the text says so first.
      expect(text.split("\n")[2]).toMatch(/^Not confirmed\. /);
      expect(text).toContain(data.check_url);
    });

    it("gives the worst record to a route the file lists one leg at a time, compared or not", async () => {
      const { call } = await connect({ now: ORDINARY_THURSDAY_1305 });
      const { data } = await call("next_sailings", { from: "port hardy", to: "bella bella" });
      expect(data.accuracy.record).toBe("wrong_on_ordinary_days");
      expect(data.accuracy.finding).toContain("The file lists the Inside Passage route one leg at a time");
      // I have not opened the operator's page for this pair, so I do not guess its address.
      expect(data.check_url).toBe("https://www.bcferries.com/routes-fares/schedules");
    });

    it("stops quoting the record once the timetable it covered has ended, or the feed is a different one", async () => {
      const feed = recordedFeed();
      const newer: typeof feed = { ...feed, info: { ...feed.info, version: "UTC: 15-Jan-2027 09:00" } };
      const { call } = await connect({ now: ORDINARY_THURSDAY_1305, snapshot: (t) => snapshotOf(newer, t) });
      const { data, text } = await call("next_sailings", { from: "horseshoe bay", to: "langdale" });
      expect(data.accuracy).toMatchObject({ record: "not_checked", current: false });
      expect(data.accuracy.finding).not.toContain("82 days");
      expect(text).toContain("Nobody has checked this one.");
      // The address of the operator's page does not go out of date with the feed.
      expect(data.check_url).toBe("https://www.bcferries.com/routes-fares/schedules/seasonal/HSB-LNG");
    });
  });

  describe("leave_by", () => {
    const route = { from: "tsawwassen", to: "swartz bay" };

    it("gives no time to leave until a sailing has been confirmed with the operator", async () => {
      const { call } = await connect();
      const { data, text, isError } = await call("leave_by", { ...route, drive_minutes: 40, has_booking: true });

      expect(isError).toBe(false);
      expect(data.status).toBe("needs_confirmation");
      expect(data.plan).toBeNull();
      expect(data.cutoff).toEqual({
        closes_minutes_before: 30,
        opens_minutes_before: 60,
        basis: "terminal",
        rule: "Booking check-in for vehicles at Vancouver (Tsawwassen) opens 60 and closes 30 minutes before the scheduled departure.",
        source_url: TSA_SWB_URL,
        as_read: "2026-12-24",
      });
      expect(data.lead_minutes).toBe(80);
      expect(data.expected_sailings.map((o: any) => [o.departs_local, o.makeable])).toEqual([
        ["14:00", false],
        ["15:00", true],
        ["17:00", true],
      ]);
      // Not one field that could be read as a time to leave.
      expect(JSON.stringify(data)).not.toMatch(/"leave_by|"leave_in_minutes|"verdict|13:40|12:40/);
      expect(data).toMatchObject({ travel_mode: "vehicle", has_booking: true, drive_minutes: 40, buffer_minutes: 10, check_url: TSA_SWB_URL });
      expect(data.holiday_warning).toEqual(CHRISTMAS_WARNING);
      const nextStep =
        `Ask the person to open ${TSA_SWB_URL}, find their sailing for the date, and tell you its departure time. ` +
        "Then call leave_by again with that time as sailing_time and confirmed_with_operator: true.";
      expect(data.next_step).toBe(nextStep);
      expect(text).toBe(
        [
          "Vancouver (Tsawwassen) to Victoria (Swartz Bay), driving on, with a booking.",
          "",
          NOT_CONFIRMED,
          `This route: ${TSA_SWB_FINDING}`,
          "",
          `${PERIOD_TITLE}. ${PERIOD_DETAIL}`,
          "",
          "No time to leave yet, because no sailing has been confirmed.",
          "You need to leave 1 h 20 min before the departure you confirm.",
          "",
          "What the file expects:",
          "14:00 expected, and too late to make if it runs as listed",
          "15:00 expected",
          "17:00 expected",
          "",
          nextStep,
          "",
          "Working: departure, minus 30 min cutoff, minus 40 min drive, minus 10 min buffer.",
          "Booking check-in for vehicles at Vancouver (Tsawwassen) opens 60 and closes 30 minutes before the scheduled departure. (BC Ferries' site, as read 2026-12-24. Not live.)",
          "",
          UNCONFIRMED_CAVEAT,
          SCHEDULE_ONLY,
          "This feed version carries no date-specific exceptions, so holiday changes will not show.",
          'Source: BC Ferries GTFS schedule feed, version "UTC: 26-Nov-2026 18:27", last checked 12 min ago.',
        ].join("\n"),
      );
    });

    it("gives none on an ordinary day on a route that matched every day, either", async () => {
      const { call } = await connect({ now: ORDINARY_THURSDAY_1305 });
      const { data, text } = await call("leave_by", { from: "horseshoe bay", to: "langdale", drive_minutes: 25 });
      expect(data.status).toBe("needs_confirmation");
      expect(data.plan).toBeNull();
      expect(data.accuracy.record).toBe("matched");
      expect(text).toContain("No time to leave yet, because no sailing has been confirmed.");
      expect(text).not.toMatch(/leave by \d\d:\d\d/i);
    });

    it("naming a sailing is not confirming it", async () => {
      const { call } = await connect();
      const listed = await call("leave_by", { ...route, drive_minutes: 20, has_booking: true, sailing_time: "17:00" });
      expect(listed.data.status).toBe("needs_confirmation");
      expect(listed.data.plan).toBeNull();
      expect(listed.text).toContain("The schedule file lists a 17:00 sailing on Thu 24 Dec. That is not the same as BC Ferries saying it sails.");
      // The whole day, so the person can see what else the file has.
      expect(listed.data.expected_sailings.map((o: any) => o.departs_local)).toEqual(["07:00", "09:00", "10:00", "11:00", "13:00", "14:00", "15:00", "17:00", "18:00", "19:00", "21:00"]);

      const explicit = await call("leave_by", { ...route, drive_minutes: 20, sailing_time: "17:00", confirmed_with_operator: false });
      expect(explicit.data.status).toBe("needs_confirmation");
    });

    it("does not treat a sailing the file lacks as a mistake by the caller", async () => {
      // On 24 December 2026 BC Ferries ran a 12:00 and an 08:00 the file did not have. 0.2.1 refused them.
      const { call } = await connect();
      const result = await call("leave_by", { ...route, drive_minutes: 20, sailing_time: "16:00" });
      expect(result.isError).toBe(false);
      expect(result.data.status).toBe("needs_confirmation");
      expect(result.text).toContain("The schedule file lists no 16:00 sailing on Thu 24 Dec. That does not mean there is none: it has missed real sailings before.");
    });

    it("works back from a confirmed sailing through cutoff, drive and buffer", async () => {
      const { call } = await connect();
      const { data, text, isError } = await call("leave_by", { ...route, drive_minutes: 40, has_booking: true, sailing_time: "15:00", confirmed_with_operator: true });
      expect(isError).toBe(false);
      expect(data.status).toBe("confirmed");
      expect(data.plan).toEqual({
        departs_at: "2026-12-24T15:00:00-07:00",
        departs_local: "15:00",
        local_date: "2026-12-24",
        in_feed: true,
        arrives_at: "2026-12-24T16:35:00-07:00",
        check_in_closes_at: "2026-12-24T14:30:00-07:00",
        leave_by: "2026-12-24T13:40:00-07:00",
        leave_by_local: "13:40",
        leave_no_earlier_than: "2026-12-24T13:20:00-07:00",
        leave_in_minutes: 35,
        verdict: "on_time",
      });
      expect(data.expected_sailings).toEqual([]);
      expect(data.next_step).toBeNull();
      expect(data.lead_minutes).toBe(80);
      expect(data.caveats).not.toContain(UNCONFIRMED_CAVEAT);
      expect(text).toBe(
        [
          "Vancouver (Tsawwassen) to Victoria (Swartz Bay), driving on, with a booking.",
          "",
          "The 15:00 sailing, which you confirmed with BC Ferries.",
          "Leave by 13:40. That is in 35 min. Not before 13:20, or you arrive before check-in opens.",
          "The schedule file lists this sailing too.",
          "",
          "Working: departure, minus 30 min cutoff, minus 40 min drive, minus 10 min buffer.",
          "Booking check-in for vehicles at Vancouver (Tsawwassen) opens 60 and closes 30 minutes before the scheduled departure. (BC Ferries' site, as read 2026-12-24. Not live.)",
          "",
          `If it has been a while since you checked, check again: ${TSA_SWB_URL}`,
          "",
          SCHEDULE_ONLY,
          "This feed version carries no date-specific exceptions, so holiday changes will not show.",
          'Source: BC Ferries GTFS schedule feed, version "UTC: 26-Nov-2026 18:27", last checked 12 min ago.',
        ].join("\n"),
      );
    });

    it("does the sum for a confirmed sailing the file does not list", async () => {
      // The 12:00 that BC Ferries ran on 24 December 2026 and the file lacked. At 10:00 that morning:
      const { call } = await connect({ now: new Date("2026-12-24T17:00:00Z") });
      const { data, text } = await call("leave_by", { ...route, drive_minutes: 40, sailing_time: "12:00", confirmed_with_operator: true });
      expect(data.status).toBe("confirmed");
      expect(data.plan).toMatchObject({ departs_at: "2026-12-24T12:00:00-07:00", in_feed: false, arrives_at: null, leave_by_local: "11:05", leave_in_minutes: 65, verdict: "on_time" });
      expect(text).toContain("The schedule file does not list this sailing. It has missed real sailings before, so the sum uses the time you confirmed.");
    });

    it("refuses a confirmation with no time to go with it", async () => {
      const { call } = await connect();
      const result = await call("leave_by", { ...route, drive_minutes: 40, confirmed_with_operator: true });
      expect(result.isError).toBe(true);
      expect(result.text).toMatch(/^confirmed_with_operator needs sailing_time/);
    });

    it("says leave now when it is that close, and is honest about what a cutoff buys you", async () => {
      const { call } = await connect();
      // No booking: 5 min cutoff + 40 drive + 10 buffer = 55, and the 14:00 is 55 minutes away.
      const { data, text } = await call("leave_by", { ...route, drive_minutes: 40, sailing_time: "14:00", confirmed_with_operator: true });
      expect(data.plan).toMatchObject({ departs_local: "14:00", leave_in_minutes: 0, verdict: "leave_now", leave_no_earlier_than: null });
      expect(text).toContain("Leave by 13:05. Leave now.");
      expect(data.caveats[0]).toBe("Making the cutoff without a booking gets you into the line-up. It does not get you onto the boat.");
    });

    it("says so when the confirmed sailing can no longer be made", async () => {
      const { call } = await connect();
      const { data, text } = await call("leave_by", { ...route, drive_minutes: 40, has_booking: true, sailing_time: "14:00", confirmed_with_operator: true });
      expect(data.plan).toMatchObject({ verdict: "too_late", leave_in_minutes: -25, leave_by_local: "12:40" });
      expect(text).toContain("Too late. You needed to leave by 12:40, 25 min ago.");
    });

    it("uses the foot passenger cutoff when walking on", async () => {
      const { call } = await connect();
      const { data } = await call("leave_by", { ...route, drive_minutes: 40, travel_mode: "foot", buffer_minutes: 0, sailing_time: "14:00", confirmed_with_operator: true });
      expect(data.cutoff.closes_minutes_before).toBe(10);
      expect(data.lead_minutes).toBe(50);
      expect(data.plan).toMatchObject({ departs_local: "14:00", leave_by_local: "13:10" });
      expect(data.caveats[0]).toMatch(/^Scheduled times only/);
    });

    it("skips past everything you can no longer make to the first the file expects you can", async () => {
      const { call } = await connect();
      // A five-hour drive: the first makeable sailing would be the 19:00.
      const { data } = await call("leave_by", { ...route, drive_minutes: 300, has_booking: true });
      expect(data.expected_sailings.map((o: any) => [o.departs_local, o.makeable])).toEqual([
        ["17:00", false],
        ["18:00", false],
        ["19:00", true],
      ]);
    });

    it("plans a future day, with a time to leave that can fall the night before", async () => {
      const { call } = await connect();
      const { data, text } = await call("leave_by", { ...route, drive_minutes: 420, has_booking: true, date: "2026-12-26", sailing_time: "07:00", confirmed_with_operator: true });
      expect(data.plan).toMatchObject({ departs_at: "2026-12-26T07:00:00-07:00", leave_by: "2026-12-25T23:20:00-07:00" });
      expect(text).toContain("The Sat 26 Dec 07:00 sailing, which you confirmed with BC Ferries.\nLeave by Fri 25 Dec 23:20.");
      // Boxing Day is a public holiday. The warning stays even on a confirmed sailing.
      expect(data.holiday_warning).toMatchObject({ kind: "public_holiday", holiday: "Boxing Day" });
    });

    it("takes the caller's cutoff over its own and labels it", async () => {
      const { call } = await connect();
      const { data } = await call("leave_by", { ...route, drive_minutes: 10, cutoff_minutes: 45, buffer_minutes: 0, sailing_time: "14:00", confirmed_with_operator: true });
      expect(data.cutoff).toMatchObject({ closes_minutes_before: 45, basis: "caller", source_url: null, as_read: null });
      expect(data.plan).toMatchObject({ departs_local: "14:00", leave_by_local: "13:05" });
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
