/**
 * What the app remembers between visits. All of it stays in this browser's
 * localStorage; nothing is sent anywhere. Read defensively: storage is user
 * input by the time it comes back.
 */
import type { TravelMode } from "../../../src/cutoffs.js";

export interface Preset {
  readonly name: string;
  readonly minutes: number;
}

export interface RoutePair {
  readonly from: string;
  readonly to: string;
}

export type Theme = "auto" | "light" | "dark";

export interface Settings {
  readonly route: RoutePair | undefined;
  readonly favourites: readonly RoutePair[];
  readonly presets: readonly Preset[];
  readonly travelMinutes: number;
  readonly bufferMinutes: number;
  readonly mode: TravelMode;
  readonly hasBooking: boolean;
  readonly cutoffMinutes: number | undefined;
  readonly theme: Theme;
}

export const STORAGE_KEY = "make-the-ferry:v1";
export const MAX_TRAVEL = 1440;
export const MAX_BUFFER = 240;
export const MAX_CUTOFF = 240;
export const MAX_PRESETS = 8;
export const MAX_FAVOURITES = 12;

export const DEFAULTS: Settings = {
  route: undefined,
  favourites: [],
  presets: [],
  travelMinutes: 30,
  bufferMinutes: 10,
  mode: "vehicle",
  hasBooking: false,
  cutoffMinutes: undefined,
  theme: "auto",
};

export function clampMinutes(value: unknown, max: number, fallback: number): number {
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : Number.NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(0, Math.round(n)));
}

const pair = (value: unknown): RoutePair | undefined => {
  const v = value as Partial<RoutePair> | null;
  return v && typeof v.from === "string" && typeof v.to === "string" && v.from !== v.to && v.from.length < 100 && v.to.length < 100
    ? { from: v.from, to: v.to }
    : undefined;
};

export function parseSettings(text: string | null): Settings {
  let raw: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(text ?? "null");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return DEFAULTS;
    raw = parsed as Record<string, unknown>;
  } catch {
    return DEFAULTS;
  }
  const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
  const favourites: RoutePair[] = [];
  for (const item of list(raw["favourites"])) {
    const p = pair(item);
    if (p && !favourites.some((f) => f.from === p.from && f.to === p.to) && favourites.length < MAX_FAVOURITES) favourites.push(p);
  }
  const presets: Preset[] = [];
  for (const item of list(raw["presets"])) {
    const v = item as Partial<Preset> | null;
    const name = typeof v?.name === "string" ? v.name.trim().slice(0, 24) : "";
    if (name && typeof v?.minutes === "number" && Number.isFinite(v.minutes) && presets.length < MAX_PRESETS) {
      presets.push({ name, minutes: clampMinutes(v.minutes, MAX_TRAVEL, 0) });
    }
  }
  const theme = raw["theme"];
  return {
    route: pair(raw["route"]),
    favourites,
    presets,
    travelMinutes: clampMinutes(raw["travelMinutes"], MAX_TRAVEL, DEFAULTS.travelMinutes),
    bufferMinutes: clampMinutes(raw["bufferMinutes"], MAX_BUFFER, DEFAULTS.bufferMinutes),
    mode: raw["mode"] === "foot" ? "foot" : "vehicle",
    hasBooking: raw["hasBooking"] === true,
    cutoffMinutes: typeof raw["cutoffMinutes"] === "number" ? clampMinutes(raw["cutoffMinutes"], MAX_CUTOFF, 0) : undefined,
    theme: theme === "light" || theme === "dark" ? theme : "auto",
  };
}

export function serializeSettings(settings: Settings): string {
  return JSON.stringify(settings);
}
