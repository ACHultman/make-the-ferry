import { describe, expect, it } from "vitest";
import { resolveCutoff } from "../src/cutoffs.js";

const TSA = "Vancouver (Tsawwassen)";
const SWB = "Victoria (Swartz Bay)";
const HSB = "Horseshoe Bay (Vancouver)";

describe("check-in cutoffs", () => {
  it("uses the published figures for a major terminal", () => {
    const booked = resolveCutoff({ fromName: TSA, toName: SWB, mode: "vehicle", hasBooking: true });
    expect(booked).toMatchObject({ closesMinutes: 30, opensMinutes: 60, basis: "terminal", asRead: "2026-03-03" });
    expect(booked.sourceUrl).toMatch(/^https:\/\/www\.bcferries\.com\/.*TSA$/);

    expect(resolveCutoff({ fromName: TSA, toName: SWB, mode: "vehicle", hasBooking: false }).closesMinutes).toBe(5);
    expect(resolveCutoff({ fromName: TSA, toName: SWB, mode: "foot", hasBooking: false }).closesMinutes).toBe(10);
  });

  it("knows the Gulf Islands cutoff from Tsawwassen is earlier for vehicles", () => {
    const rule = resolveCutoff({ fromName: TSA, toName: "Sturdies Bay (Galiano Island)", mode: "vehicle", hasBooking: true });
    expect(rule).toMatchObject({ closesMinutes: 40, opensMinutes: 90, basis: "terminal" });
    const foot = resolveCutoff({ fromName: TSA, toName: "Sturdies Bay (Galiano Island)", mode: "foot", hasBooking: true });
    expect(foot).toMatchObject({ closesMinutes: 30, opensMinutes: 60 });
  });

  it("knows Horseshoe Bay to Departure Bay does not sell drive-up vehicle fares", () => {
    const rule = resolveCutoff({ fromName: HSB, toName: "Departure Bay (Nanaimo)", mode: "vehicle", hasBooking: false });
    expect(rule.notOffered).toMatch(/booked and paid in advance/);
    const booked = resolveCutoff({ fromName: HSB, toName: "Departure Bay (Nanaimo)", mode: "vehicle", hasBooking: true });
    expect(booked).toMatchObject({ closesMinutes: 30, opensMinutes: 120, notOffered: undefined });
  });

  it("falls back to a labelled assumption where nothing is on file", () => {
    const rule = resolveCutoff({ fromName: "Alert Bay", toName: "Port McNeill", mode: "vehicle", hasBooking: false });
    expect(rule).toMatchObject({ closesMinutes: 10, basis: "typical", asRead: undefined });
    expect(rule.text).toMatch(/No published cutoff on file/);
    // Swartz Bay is on file for Tsawwassen with a booking, not for the Gulf Islands.
    expect(resolveCutoff({ fromName: SWB, toName: "Otter Bay (Pender Island)", mode: "vehicle", hasBooking: true }).basis).toBe("typical");
  });

  it("lets the caller's figure win, and says whose it is", () => {
    const rule = resolveCutoff({ fromName: TSA, toName: SWB, mode: "vehicle", hasBooking: true, overrideMinutes: 45 });
    expect(rule).toMatchObject({ closesMinutes: 45, basis: "caller", opensMinutes: undefined });
  });

  it("does not let an override sell a fare the operator does not", () => {
    const rule = resolveCutoff({ fromName: HSB, toName: "Departure Bay (Nanaimo)", mode: "vehicle", hasBooking: false, overrideMinutes: 5 });
    expect(rule.notOffered).toBeDefined();
  });
});
