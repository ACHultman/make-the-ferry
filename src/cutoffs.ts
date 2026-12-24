/**
 * Check-in cutoffs: how long before departure you have to be at the booth.
 *
 * The operator publishes these per terminal, and they differ. There is no
 * feed for them. The figures below were transcribed by hand from the
 * operator's terminal pages, each with the date of the copy that was read.
 * They are a starting point with a paper trail, not live data, and the tool
 * output says so every time it uses one.
 */

export type TravelMode = "vehicle" | "foot";

export interface CutoffRule {
  /** Check-in or ticket sales close this many minutes before departure. */
  readonly closesMinutes: number;
  /** With a booking: check-in opens this many minutes before departure. */
  readonly opensMinutes: number | undefined;
  /** "terminal": transcribed for this terminal. "typical": a fallback. "caller": supplied. */
  readonly basis: "terminal" | "typical" | "caller";
  /** The rule in a sentence. */
  readonly text: string;
  readonly sourceUrl: string | undefined;
  /** Date of the published page the figure was read from, YYYY-MM-DD. */
  readonly asRead: string | undefined;
  /** Set when the published rule says this way of travelling is not offered. */
  readonly notOffered: string | undefined;
}

interface Entry {
  readonly from: RegExp;
  readonly to?: RegExp;
  readonly booking: boolean;
  readonly mode?: TravelMode;
  readonly closes: number;
  readonly opens?: number;
  readonly notOffered?: string;
}

interface TerminalRules {
  readonly sourceUrl: string;
  readonly asRead: string;
  readonly entries: readonly Entry[];
}

const PAGES = "https://www.bcferries.com/travel-boarding/terminal-directions-parking-food";

/** First matching entry wins, so specific destinations go before general ones. */
const RULES: readonly TerminalRules[] = [
  {
    sourceUrl: `${PAGES}/vancouver-tsawwassen/TSA`,
    asRead: "2026-03-03",
    entries: [
      { from: /tsawwassen/i, to: /swartz bay|duke point|departure bay/i, booking: true, opens: 60, closes: 30 },
      // Everything else from Tsawwassen is the Southern Gulf Islands.
      { from: /tsawwassen/i, booking: true, mode: "vehicle", opens: 90, closes: 40 },
      { from: /tsawwassen/i, booking: true, mode: "foot", opens: 60, closes: 30 },
      { from: /tsawwassen/i, booking: false, mode: "vehicle", closes: 5 },
      { from: /tsawwassen/i, booking: false, mode: "foot", closes: 10 },
    ],
  },
  {
    sourceUrl: `${PAGES}/victoria-swartz-bay/SWB`,
    asRead: "2026-05-19",
    entries: [
      { from: /swartz bay/i, to: /tsawwassen/i, booking: true, opens: 60, closes: 30 },
      { from: /swartz bay/i, booking: false, mode: "vehicle", closes: 5 },
      { from: /swartz bay/i, booking: false, mode: "foot", closes: 10 },
    ],
  },
  {
    sourceUrl: `${PAGES}/vancouver-horseshoe-bay/HSB`,
    asRead: "2026-12-05",
    entries: [
      { from: /horseshoe bay/i, to: /departure bay/i, booking: true, opens: 120, closes: 30 },
      {
        from: /horseshoe bay/i,
        to: /departure bay/i,
        booking: false,
        mode: "vehicle",
        closes: 30,
        notOffered:
          "Vehicles from Horseshoe Bay to Departure Bay must be booked and paid in advance. Drive-up fares are not sold in this direction.",
      },
      { from: /horseshoe bay/i, to: /langdale/i, booking: true, opens: 60, closes: 30 },
      { from: /horseshoe bay/i, to: /langdale|bowen|snug cove/i, booking: false, closes: 10 },
    ],
  },
  {
    sourceUrl: `${PAGES}/nanaimo-departure-bay/NAN`,
    asRead: "2025-12-11",
    entries: [
      { from: /departure bay/i, booking: true, opens: 60, closes: 30 },
      { from: /departure bay/i, booking: false, mode: "vehicle", closes: 5 },
      { from: /departure bay/i, booking: false, mode: "foot", closes: 10 },
    ],
  },
  {
    sourceUrl: `${PAGES}/nanaimo-duke-point/DUK`,
    asRead: "2025-11-30",
    entries: [
      { from: /duke point/i, booking: true, opens: 60, closes: 30 },
      { from: /duke point/i, booking: false, mode: "vehicle", closes: 5 },
      { from: /duke point/i, booking: false, mode: "foot", closes: 10 },
    ],
  },
  {
    sourceUrl: `${PAGES}/sunshine-coast-langdale/LNG`,
    asRead: "2026-07-02",
    entries: [
      { from: /langdale/i, to: /horseshoe bay/i, booking: true, opens: 60, closes: 30 },
      { from: /langdale/i, to: /horseshoe bay/i, booking: false, closes: 5 },
    ],
  },
];

export interface CutoffQuery {
  readonly fromName: string;
  readonly toName: string;
  readonly mode: TravelMode;
  readonly hasBooking: boolean;
  /** The caller's own figure. Wins over everything. */
  readonly overrideMinutes?: number | undefined;
}

export function resolveCutoff(query: CutoffQuery): CutoffRule {
  const who = query.mode === "vehicle" ? "vehicles" : "foot passengers";

  let found: { rules: TerminalRules; entry: Entry } | undefined;
  for (const rules of RULES) {
    const entry = rules.entries.find(
      (e) =>
        e.from.test(query.fromName) &&
        (e.to === undefined || e.to.test(query.toName)) &&
        e.booking === query.hasBooking &&
        (e.mode === undefined || e.mode === query.mode),
    );
    if (entry) {
      found = { rules, entry };
      break;
    }
  }

  if (query.overrideMinutes !== undefined) {
    return {
      closesMinutes: query.overrideMinutes,
      opensMinutes: undefined,
      basis: "caller",
      text: `Using the ${query.overrideMinutes}-minute cutoff you supplied.`,
      sourceUrl: undefined,
      asRead: undefined,
      notOffered: found?.entry.notOffered,
    };
  }

  if (found) {
    const { rules, entry } = found;
    const text = query.hasBooking
      ? `Booking check-in for ${who} at ${query.fromName} opens ${entry.opens ?? 60} and closes ${entry.closes} minutes before the scheduled departure.`
      : `Ticket sales and check-in for ${who} at ${query.fromName} close ${entry.closes} minutes before the scheduled departure.`;
    return {
      closesMinutes: entry.closes,
      opensMinutes: query.hasBooking ? (entry.opens ?? 60) : undefined,
      basis: "terminal",
      text,
      sourceUrl: rules.sourceUrl,
      asRead: rules.asRead,
      notOffered: entry.notOffered,
    };
  }

  // No transcription for this terminal and destination. The major terminals
  // mostly publish 30 with a booking and 5 to 10 without; assume the stricter.
  const closes = query.hasBooking ? 30 : 10;
  return {
    closesMinutes: closes,
    opensMinutes: query.hasBooking ? 60 : undefined,
    basis: "typical",
    text:
      `No published cutoff on file for ${query.fromName} to ${query.toName}. Assuming ${closes} minutes, ` +
      "which is what most major terminals publish. Smaller terminals differ: check the terminal page, or pass cutoff_minutes.",
    sourceUrl: PAGES,
    asRead: undefined,
    notOffered: undefined,
  };
}
