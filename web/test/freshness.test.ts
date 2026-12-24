import { describe, expect, it } from "vitest";
import { resolveCutoff } from "../../src/cutoffs.js";
import { STALE_AFTER_MS, assessTrust, formatAge } from "../src/core/freshness.js";
import { DEFAULTS, MAX_FAVOURITES, MAX_PRESETS, parseSettings, serializeSettings } from "../src/core/settings.js";
import { cutoffSentence } from "../src/core/words.js";

const data = { builtAt: "2026-12-24T18:00:00Z", validFrom: "20261126", validTo: "20270331" };
const at = (iso: string) => new Date(iso);

describe("how far to trust the schedule in hand", () => {
  it("trusts a recent build inside the window", () => {
    expect(assessTrust(data, at("2026-12-24T20:00:00Z"), "live")).toMatchObject({ level: "ok", loud: false, blocked: false, ageMs: 2 * 3_600_000 });
    expect(assessTrust(data, at("2026-12-24T20:00:00Z"), "unknown").level).toBe("ok");
  });

  it("says offline, without alarm, when the site cannot be reached and the copy is recent", () => {
    const trust = assessTrust(data, at("2026-12-25T04:00:00Z"), "offline");
    expect(trust).toMatchObject({ level: "offline", loud: false, blocked: false, title: "Offline" });
    expect(trust.detail).toBe("Showing the schedule as downloaded. It was built 10 h ago.");
  });

  it("is loud one millisecond after 48 hours, online or off, and not before", () => {
    const edge = Date.parse(data.builtAt) + STALE_AFTER_MS;
    expect(assessTrust(data, new Date(edge), "live").level).toBe("ok");
    expect(assessTrust(data, new Date(edge), "offline").level).toBe("offline");
    const online = assessTrust(data, new Date(edge + 1), "live");
    expect(online).toMatchObject({ level: "stale", loud: true, blocked: false, title: "This schedule is 2 days old" });
    expect(online.detail).toMatch(/data build has not succeeded/);
    expect(assessTrust(data, new Date(edge + 1), "offline").detail).toMatch(/You are offline/);
    expect(assessTrust(data, at("2027-01-03T18:00:00Z"), "live").title).toBe("This schedule is 10 days old");
  });

  it("shows no times at all once the feed's last day has passed, in Vancouver's days", () => {
    // 23:59 Pacific on 31 March is still covered. 00:00 on 1 April is not.
    const fresh = { ...data, builtAt: "2027-04-01T05:00:00Z" };
    expect(assessTrust(fresh, at("2027-04-01T06:59:00Z"), "live").level).toBe("ok");
    const expired = assessTrust(fresh, at("2027-04-01T07:00:00Z"), "live");
    expect(expired).toMatchObject({ level: "expired", loud: true, blocked: true });
    expect(expired.detail).toMatch(/ends on Wed 31 Mar 2027/);
    // Expiry outranks staleness: the more serious thing is said.
    expect(assessTrust(data, at("2027-04-02T07:00:00Z"), "offline").level).toBe("expired");
  });

  it("shows no times before the feed's first day", () => {
    const early = { builtAt: "2026-11-20T18:00:00Z", validFrom: "20261126", validTo: "20270331" };
    expect(assessTrust(early, at("2026-11-20T19:00:00Z"), "live")).toMatchObject({ level: "not-started", blocked: true });
    expect(assessTrust(early, at("2026-11-26T08:00:00Z"), "live").level).not.toBe("not-started");
  });

  it("calls out a device clock that is behind the build", () => {
    expect(assessTrust(data, at("2026-12-24T17:55:00Z"), "live").level).toBe("ok");
    const wrong = assessTrust(data, at("2026-12-24T17:00:00Z"), "live");
    expect(wrong).toMatchObject({ level: "clock", loud: true, blocked: false, ageMs: 0 });
    expect(assessTrust(data, at("2025-12-24T20:00:00Z"), "live").level).toBe("clock");
  });

  it("gives ages a person would say", () => {
    expect(formatAge(20_000)).toBe("less than a minute");
    expect(formatAge(35 * 60_000)).toBe("35 min");
    expect(formatAge(47 * 3_600_000)).toBe("47 h");
    expect(formatAge(49 * 3_600_000)).toBe("2 days");
    expect(formatAge(-1)).toBe("less than a minute");
  });
});

describe("what the browser remembers", () => {
  it("starts from the defaults when there is nothing, or nonsense, in storage", () => {
    for (const text of [null, "", "{", "[]", "3", '"x"', "null"]) expect(parseSettings(text)).toEqual(DEFAULTS);
  });

  it("round-trips a full set", () => {
    const full = {
      route: { from: "a", to: "b" },
      favourites: [{ from: "a", to: "b" }, { from: "b", to: "a" }],
      presets: [{ name: "from home", minutes: 40 }],
      travelMinutes: 40,
      bufferMinutes: 15,
      mode: "foot" as const,
      hasBooking: true,
      cutoffMinutes: 45,
      theme: "dark" as const,
    };
    expect(parseSettings(serializeSettings(full))).toEqual(full);
    expect(parseSettings(serializeSettings(DEFAULTS))).toEqual(DEFAULTS);
  });

  it("clamps, trims and drops what it cannot use", () => {
    const parsed = parseSettings(
      JSON.stringify({
        route: { from: "a", to: "a" },
        favourites: [{ from: "a", to: "b" }, { from: "a", to: "b" }, { from: 1 }, null, ...Array.from({ length: 30 }, (_, i) => ({ from: "x", to: `y${i}` }))],
        presets: [{ name: "   ", minutes: 5 }, { name: "x".repeat(60), minutes: 99999 }, { name: "ok", minutes: "12" }, ...Array.from({ length: 20 }, (_, i) => ({ name: `p${i}`, minutes: i }))],
        travelMinutes: -20,
        bufferMinutes: 1e9,
        mode: "hovercraft",
        hasBooking: "yes",
        cutoffMinutes: "30",
        theme: "sepia",
      }),
    );
    expect(parsed.route).toBeUndefined();
    expect(parsed.favourites).toHaveLength(MAX_FAVOURITES);
    expect(parsed.favourites.filter((f) => f.to === "b")).toHaveLength(1);
    expect(parsed.presets).toHaveLength(MAX_PRESETS);
    expect(parsed.presets[0]).toEqual({ name: "x".repeat(24), minutes: 1440 });
    expect(parsed).toMatchObject({ travelMinutes: 0, bufferMinutes: 240, mode: "vehicle", hasBooking: false, cutoffMinutes: undefined, theme: "auto" });
  });
});

describe("the cutoff, as the page states it", () => {
  it("cites the terminal page and the date it was read", () => {
    const rule = resolveCutoff({ fromName: "Vancouver (Tsawwassen)", toName: "Victoria (Swartz Bay)", mode: "vehicle", hasBooking: true });
    expect(cutoffSentence(rule)).toBe(
      "Booking check-in for vehicles at Vancouver (Tsawwassen) opens 60 and closes 30 minutes before the scheduled departure. Read from BC Ferries’ terminal page on 2026-03-03. Not live.",
    );
  });
  it("says when it is assuming, and points at the form instead of at an MCP parameter", () => {
    const rule = resolveCutoff({ fromName: "Port McNeill", toName: "Alert Bay", mode: "foot", hasBooking: false });
    expect(rule.basis).toBe("typical");
    expect(cutoffSentence(rule)).toMatch(/Assuming 10 minutes/);
    expect(cutoffSentence(rule)).toMatch(/or set your own below\.$/);
    expect(cutoffSentence(rule)).not.toMatch(/cutoff_minutes/);
  });
  it("says so when the figure is the person's own", () => {
    const rule = resolveCutoff({ fromName: "Port McNeill", toName: "Alert Bay", mode: "foot", hasBooking: false, overrideMinutes: 20 });
    expect(cutoffSentence(rule)).toBe("Using the 20-minute cutoff you supplied.");
  });
});
