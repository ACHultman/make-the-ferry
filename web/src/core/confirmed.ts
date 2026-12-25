/**
 * The sailings a person has said they checked with BC Ferries.
 *
 * Kept in this browser, under its own key, and only while there is something
 * to keep: the key is removed when the list is empty. A confirmation is for
 * one departure on one route. It is dropped a few hours after that departure.
 */
export const CONFIRMED_KEY = "make-the-ferry:confirmed:v1";
export const MAX_CONFIRMED = 40;
/** How long after a departure its confirmation is kept. */
export const KEEP_AFTER_MS = 6 * 3_600_000;

export interface Confirmation {
  readonly from: string;
  readonly to: string;
  /** The departure, as epoch milliseconds. */
  readonly at: number;
}

const ID = /^[a-z0-9-]{1,80}$/;

export function pruneConfirmed(list: readonly Confirmation[], now: number): Confirmation[] {
  return list.filter((c) => c.at >= now - KEEP_AFTER_MS).slice(-MAX_CONFIRMED);
}

/** Whatever is in storage, read as a list of confirmations. Anything that is not one is dropped. */
export function parseConfirmed(text: string | null, now: number): Confirmation[] {
  if (!text) return [];
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return [];
  }
  if (!Array.isArray(raw)) return [];
  const out: Confirmation[] = [];
  for (const item of raw as unknown[]) {
    if (typeof item !== "object" || item === null) continue;
    const { from, to, at } = item as Record<string, unknown>;
    if (typeof from !== "string" || typeof to !== "string" || !ID.test(from) || !ID.test(to)) continue;
    if (typeof at !== "number" || !Number.isSafeInteger(at) || at % 60_000 !== 0) continue;
    out.push({ from, to, at });
  }
  return pruneConfirmed(out, now);
}

export function isConfirmed(list: readonly Confirmation[], from: string, to: string, at: number): boolean {
  return list.some((c) => c.from === from && c.to === to && c.at === at);
}

export function withConfirmed(list: readonly Confirmation[], entry: Confirmation, now: number): Confirmation[] {
  return pruneConfirmed([...list.filter((c) => !(c.from === entry.from && c.to === entry.to && c.at === entry.at)), entry], now);
}

export function withoutConfirmed(list: readonly Confirmation[], entry: Confirmation): Confirmation[] {
  return list.filter((c) => !(c.from === entry.from && c.to === entry.to && c.at === entry.at));
}
