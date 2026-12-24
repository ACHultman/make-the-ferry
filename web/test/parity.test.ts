/**
 * The MCP server and the web app, asked the same question about the same feed
 * at the same instant. The server is the real one, reached through the SDK
 * client; the app is its own code path, reading the feed back from the files
 * the site publishes.
 */
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import * as fc from "fast-check";
import { afterAll, describe, expect, it } from "vitest";
import { type Feed, destinationsFrom } from "../../src/gtfs.js";
import { createServer } from "../../src/server.js";
import { addDays, formatClock, formatDate, formatIso, localDateOf, parseDate } from "../../src/time.js";
import { ERAS, recordedFeed, snapshotOf, syntheticFeed } from "../../test/helpers.js";
import { type Question, answer } from "../src/core/view.js";
import { buildData, readBack } from "../tools/data.js";

const closers: (() => Promise<void>)[] = [];
afterAll(async () => {
  for (const close of closers) await close();
});

async function serverFor(feed: Feed, era: (typeof ERAS)[number]) {
  const clock = { now: new Date("2026-12-24T20:05:00Z") };
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const handle = serveStdio(() => createServer({ now: () => clock.now, loadFeed: async () => snapshotOf(feed, clock.now) }), { transport: serverSide });
  const client = new Client({ name: "parity", version: "0" }, { versionNegotiation: { mode: era.mode } });
  await client.connect(clientSide);
  closers.push(async () => {
    await client.close();
    await handle.close();
  });
  await client.listTools();
  return async (at: Date, name: string, args: Record<string, unknown>) => {
    clock.now = at;
    const result = await client.callTool({ name, arguments: args });
    return {
      isError: result.isError === true,
      text: (result.content as { text: string }[]).map((c) => c.text).join("\n"),
      data: result.structuredContent as any,
    };
  };
}

const siteCopy = (feed: Feed): Feed =>
  readBack(buildData(feed, { builtAt: new Date("2026-12-24T19:00:00Z"), url: "https://feed.example.test/gtfs.zip", lastModified: undefined }).files).feed;

const pairsOf = (feed: Feed): { from: string; to: string }[] =>
  [...feed.terminals.values()].flatMap((from) => [...destinationsFrom(feed, from).keys()].map((to) => ({ from: from.id, to })));

interface Ask {
  pair: { from: string; to: string };
  at: Date;
  date: string | undefined;
  travel: number;
  buffer: number;
  mode: "vehicle" | "foot";
  booking: boolean;
  cutoff: number | undefined;
}

async function compare(call: Awaited<ReturnType<typeof serverFor>>, site: Feed, ask: Ask): Promise<void> {
  const q: Question = {
    fromId: ask.pair.from,
    toId: ask.pair.to,
    date: ask.date === undefined ? undefined : parseDate(ask.date),
    mode: ask.mode,
    hasBooking: ask.booking,
    travelMinutes: ask.travel,
    bufferMinutes: ask.buffer,
    cutoffMinutes: ask.cutoff,
    selectedDeparture: undefined,
  };
  const app = answer(site, q, ask.at);
  const args = {
    from: ask.pair.from,
    to: ask.pair.to,
    drive_minutes: ask.travel,
    buffer_minutes: ask.buffer,
    travel_mode: ask.mode,
    has_booking: ask.booking,
    ...(ask.date === undefined ? {} : { date: ask.date }),
    ...(ask.cutoff === undefined ? {} : { cutoff_minutes: ask.cutoff }),
  };
  const leave = await call(ask.at, "leave_by", args);
  const context = JSON.stringify(ask);

  if (app.kind === "outside-window") {
    expect(leave.isError, context).toBe(true);
    expect(leave.text).toMatch(/outside that/);
    return;
  }
  if (app.kind !== "ok") throw new Error(`the app has no answer for ${context}`);

  if (app.rule.notOffered) {
    expect(leave.isError, context).toBe(true);
    expect(leave.text).toContain(app.rule.notOffered);
  } else if (app.upcoming.length === 0) {
    expect(leave.isError, context).toBe(true);
    expect(leave.text).toMatch(/Nothing is scheduled/);
  } else {
    expect(leave.isError, `${context}\n${leave.text}`).toBe(false);
    expect(leave.data.cutoff, context).toEqual({
      closes_minutes_before: app.rule.closesMinutes,
      opens_minutes_before: app.rule.opensMinutes ?? null,
      basis: app.rule.basis,
      rule: app.rule.text,
      source_url: app.rule.sourceUrl ?? null,
      as_read: app.rule.asRead ?? null,
    });
    for (const option of leave.data.options) {
      const row = app.upcoming.find((r) => formatIso(r.sailing.departure) === option.departs_at);
      expect(row, `${context}: the server offers ${option.departs_at}, the app has no such sailing`).toBeDefined();
      expect(
        {
          arrives_at: formatIso(row!.sailing.arrival),
          check_in_closes_at: formatIso(row!.checkInCloses),
          leave_by: formatIso(row!.by),
          leave_by_local: formatClock(row!.by),
          leave_no_earlier_than: row!.earliest ? formatIso(row!.earliest) : null,
          leave_in_minutes: row!.leaveIn,
          verdict: row!.verdict,
          stops: row!.sailing.stops.map((t) => t.name),
          by_request: row!.sailing.byRequest,
          route: row!.sailing.route.name,
        },
        context,
      ).toEqual({
        arrives_at: option.arrives_at,
        check_in_closes_at: option.check_in_closes_at,
        leave_by: option.leave_by,
        leave_by_local: option.leave_by_local,
        leave_no_earlier_than: option.leave_no_earlier_than,
        leave_in_minutes: option.leave_in_minutes,
        verdict: option.verdict,
        stops: option.stops,
        by_request: option.by_request,
        route: option.route,
      });
    }
    // The sailing in the big type is the one the server recommends.
    const recommended = leave.data.recommended === null ? undefined : leave.data.options[leave.data.recommended].departs_at;
    expect(app.headline ? formatIso(app.headline.sailing.departure) : undefined, context).toBe(recommended);
  }

  // The day's list is the server's list for that day.
  const day = formatDate(app.date);
  const list = await call(ask.at, "next_sailings", { from: ask.pair.from, to: ask.pair.to, date: day, limit: 40 });
  expect(list.isError, context).toBe(false);
  expect(
    app.rows.slice(0, 40).map((r) => [formatIso(r.sailing.departure), formatIso(r.sailing.arrival)]),
    context,
  ).toEqual(list.data.sailings.map((s: any) => [s.departs_at, s.arrives_at]));
  if (ask.date === undefined) {
    // And with no date, the server's "next few from now" is the top of the app's list.
    const next = await call(ask.at, "next_sailings", { from: ask.pair.from, to: ask.pair.to });
    expect(app.upcoming.slice(0, 5).map((r) => formatIso(r.sailing.departure)), context).toEqual(next.data.sailings.map((s: any) => s.departs_at));
  }
}

describe.each(ERAS)("server and app agree, over $era", (era) => {
  const recorded = recordedFeed();
  const recordedSite = siteCopy(recorded);
  const pairs = pairsOf(recorded);

  it("on every pair in the recorded feed, at a fixed afternoon, with the defaults", async () => {
    const call = await serverFor(recorded, era);
    for (const pair of pairs) {
      await compare(call, recordedSite, { pair, at: new Date("2026-12-24T20:05:00Z"), date: undefined, travel: 40, buffer: 10, mode: "vehicle", booking: false, cutoff: undefined });
    }
    expect(pairs.length).toBeGreaterThan(40);
  });

  it("on any pair, instant, date and settings in the recorded feed", async () => {
    const call = await serverFor(recorded, era);
    const first = Date.parse("2026-11-20T00:00:00Z");
    const last = Date.parse("2027-04-05T00:00:00Z");
    await fc.assert(
      fc.asyncProperty(
        fc.record({
          pair: fc.constantFrom(...pairs),
          at: fc.integer({ min: first, max: last }).map((ms) => new Date(ms)),
          ahead: fc.option(fc.integer({ min: 0, max: 20 }), { nil: undefined }),
          travel: fc.integer({ min: 0, max: 300 }),
          buffer: fc.integer({ min: 0, max: 120 }),
          mode: fc.constantFrom("vehicle" as const, "foot" as const),
          booking: fc.boolean(),
          cutoff: fc.option(fc.integer({ min: 0, max: 120 }), { nil: undefined, freq: 4 }),
        }),
        async ({ ahead, ...rest }) => {
          const date = ahead === undefined ? undefined : formatDate(addDays(localDateOf(rest.at), ahead));
          await compare(call, recordedSite, { ...rest, date });
        },
      ),
      { numRuns: 120 },
    );
  });

  it("on the invented feed, across the days the clocks changed and the first November they did not", async () => {
    const feed = syntheticFeed();
    const site = siteCopy(feed);
    const call = await serverFor(feed, era);
    const moments = [
      "2025-03-08T23:30:00-08:00", // the evening before the 2025 spring-forward
      "2025-03-09T01:59:00-08:00",
      "2025-03-09T03:00:00-07:00",
      "2025-11-01T23:30:00-07:00", // the evening before the 2025 fall-back
      "2025-11-02T01:30:00-07:00", // the first 01:30
      "2025-11-02T01:30:00-08:00", // the second
      "2026-03-08T01:59:00-08:00", // the last spring-forward
      "2026-03-08T12:00:00-07:00",
      "2026-07-01T06:00:00-07:00", // the day with the calendar exceptions
      "2026-10-31T23:30:00-07:00", // Los Angeles falls back tonight. Vancouver does not.
      "2026-11-01T01:30:00-07:00",
      "2027-03-13T23:30:00-07:00", // Los Angeles springs forward tonight. Vancouver does not.
      "2027-03-14T02:30:00-07:00",
    ];
    for (const moment of moments) {
      for (const pair of pairsOf(feed)) {
        for (const date of [undefined, formatDate(addDays(localDateOf(new Date(moment)), 1))]) {
          await compare(call, site, { pair, at: new Date(moment), date, travel: 45, buffer: 15, mode: "vehicle", booking: true, cutoff: undefined });
        }
      }
    }
  });
});
