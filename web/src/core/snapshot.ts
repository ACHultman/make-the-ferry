/**
 * The schedule as the site publishes it: one small index and one JSON file per
 * route, written by the data build and read back by the browser.
 *
 * `toSnapshot` and `fromSnapshot` are a round trip. What comes back is the
 * same `Feed` shape the MCP server holds, trips in the same order, so the
 * browser calls the server's own `findSailings` on it and gets the server's
 * answers. The data build proves that for every terminal pair before it
 * publishes anything; see tools/build-data.ts.
 */
import {
  type Call,
  type Feed,
  type Route,
  type Service,
  type Terminal,
  type Trip,
  hasDateExceptions,
  indexDepartures,
} from "../../../src/schedule.js";

/** Bumped when a browser holding the old code could misread the new files. */
export const DATA_FORMAT = 1;

export interface SnapshotSource {
  /** e.g. "BC Ferries GTFS schedule feed" */
  readonly name: string;
  readonly agency: string;
  readonly publisher: string;
  readonly url: string;
  /** As stated in the feed. Empty when the publisher states none. */
  readonly license: string;
  readonly feedVersion: string;
  /** First and last dates the feed says it covers, YYYYMMDD. */
  readonly validFrom: string;
  readonly validTo: string;
  /** The origin's Last-Modified for the zip, ISO 8601, if it sent one. */
  readonly lastModified: string | null;
}

export interface SnapshotIndex {
  readonly format: number;
  /** Changes when, and only when, a route file does. */
  readonly build: string;
  /** When the feed was last downloaded and this data built from it, ISO 8601 UTC. */
  readonly builtAt: string;
  readonly source: SnapshotSource;
  /** False when the feed carries no date-specific exceptions, so holiday changes cannot show. */
  readonly hasExceptions: boolean;
  readonly terminals: readonly { readonly id: string; readonly name: string; readonly aliases?: readonly string[] }[];
  readonly routes: readonly { readonly id: string; readonly name: string; readonly file: string; readonly bytes: number }[];
}

/** [days as a bitmask with Monday = 1, start, end, added dates, removed dates] */
type ServiceRow = readonly [number, string, string, readonly string[], readonly string[]];
/** [position in the feed, service index, then per call: terminal index, arrival, departure, flags] */
type TripRow = readonly number[];

export interface RouteFile {
  readonly format: number;
  readonly route: string;
  /** Terminal ids this file refers to by position. */
  readonly terminals: readonly string[];
  /** Service ids, kept so a rebuilt Feed is keyed the way the original was. */
  readonly serviceIds: readonly string[];
  readonly services: readonly ServiceRow[];
  readonly trips: readonly TripRow[];
}

const BOARD = 1;
const ALIGHT = 2;
const BY_REQUEST = 4;

export interface SnapshotFiles {
  readonly routes: ReadonlyMap<string, RouteFile>;
  readonly terminals: SnapshotIndex["terminals"];
  readonly routeNames: readonly Route[];
  readonly hasExceptions: boolean;
}

/** Split a parsed feed into per-route files. Pure: no clock, no hashing, no I/O. */
export function toSnapshot(feed: Feed): SnapshotFiles {
  const position = new Map(feed.trips.map((trip, index) => [trip, index]));
  const routes = new Map<string, RouteFile>();
  for (const route of feed.routes.values()) {
    const trips = feed.trips.filter((t) => t.routeId === route.id);
    if (trips.length === 0) continue;
    const terminals: string[] = [];
    const terminalIndex = (id: string): number => {
      const at = terminals.indexOf(id);
      return at === -1 ? terminals.push(id) - 1 : at;
    };
    const serviceIds: string[] = [];
    const services: ServiceRow[] = [];
    const serviceIndex = (id: string): number => {
      const at = serviceIds.indexOf(id);
      if (at !== -1) return at;
      const s = feed.services.get(id);
      const days = (s?.days ?? []).reduce((mask, on, day) => (on ? mask | (1 << day) : mask), 0);
      services.push([days, s?.start ?? "", s?.end ?? "", [...(s?.added ?? [])].sort(), [...(s?.removed ?? [])].sort()]);
      return serviceIds.push(id) - 1;
    };
    const rows = trips.map((trip) => [
      position.get(trip) ?? 0,
      serviceIndex(trip.serviceId),
      ...trip.calls.flatMap((c) => [
        terminalIndex(c.terminalId),
        c.arrival,
        c.departure,
        (c.canBoard ? BOARD : 0) | (c.canAlight ? ALIGHT : 0) | (c.byRequest ? BY_REQUEST : 0),
      ]),
    ]);
    routes.set(route.id, { format: DATA_FORMAT, route: route.id, terminals, serviceIds, services, trips: rows });
  }
  return {
    routes,
    terminals: [...feed.terminals.values()].map((t) => (t.aliases.length > 0 ? { id: t.id, name: t.name, aliases: t.aliases } : { id: t.id, name: t.name })),
    routeNames: [...feed.routes.values()].filter((r) => routes.has(r.id)),
    hasExceptions: hasDateExceptions(feed),
  };
}

export class SnapshotError extends Error {
  override readonly name = "SnapshotError";
}

/** Rebuild the Feed the server would hold from an index and all of its route files. */
export function fromSnapshot(index: SnapshotIndex, files: readonly RouteFile[]): Feed {
  if (index.format !== DATA_FORMAT) throw new SnapshotError(`Data format ${index.format}, and this code reads ${DATA_FORMAT}.`);
  const terminals = new Map<string, Terminal>(
    index.terminals.map((t) => [t.id, { id: t.id, name: t.name, lat: undefined, lon: undefined, aliases: t.aliases ?? [] }]),
  );
  const routes = new Map<string, Route>(index.routes.map((r) => [r.id, { id: r.id, name: r.name }]));
  const services = new Map<string, Service>();
  const placed: { at: number; trip: Trip }[] = [];

  for (const file of files) {
    if (file.format !== DATA_FORMAT) throw new SnapshotError(`Route file ${file.route} is format ${file.format}.`);
    if (!routes.has(file.route)) throw new SnapshotError(`Route file ${file.route} is not in the index.`);
    file.services.forEach(([days, start, end, added, removed], i) => {
      const id = file.serviceIds[i];
      if (id === undefined) throw new SnapshotError(`Route file ${file.route} has a service with no id.`);
      services.set(id, {
        days: Array.from({ length: 7 }, (_, day) => (days & (1 << day)) !== 0),
        start,
        end,
        added: new Set(added),
        removed: new Set(removed),
      });
    });
    for (const row of file.trips) {
      const [at, serviceAt, ...rest] = row;
      const serviceId = serviceAt === undefined ? undefined : file.serviceIds[serviceAt];
      if (at === undefined || serviceId === undefined || rest.length < 8 || rest.length % 4 !== 0) {
        throw new SnapshotError(`Route file ${file.route} has a trip that does not parse.`);
      }
      const calls: Call[] = [];
      for (let i = 0; i < rest.length; i += 4) {
        const terminalId = file.terminals[rest[i] ?? -1];
        const arrival = rest[i + 1];
        const departure = rest[i + 2];
        const flags = rest[i + 3];
        if (terminalId === undefined || !terminals.has(terminalId) || arrival === undefined || departure === undefined || flags === undefined) {
          throw new SnapshotError(`Route file ${file.route} has a call that does not parse.`);
        }
        calls.push({
          terminalId,
          arrival,
          departure,
          canBoard: (flags & BOARD) !== 0,
          canAlight: (flags & ALIGHT) !== 0,
          byRequest: (flags & BY_REQUEST) !== 0,
        });
      }
      placed.push({ at, trip: { id: String(at), routeId: file.route, serviceId, calls } });
    }
  }
  if (files.length !== index.routes.length) throw new SnapshotError(`${files.length} route files for an index of ${index.routes.length}.`);

  // Back into the feed's own order, which decides ties between sailings that leave together.
  const trips = placed.sort((a, b) => a.at - b.at).map((p) => p.trip);
  return {
    info: {
      agencyName: index.source.agency,
      publisherName: index.source.publisher,
      version: index.source.feedVersion,
      license: index.source.license,
      validFrom: index.source.validFrom,
      validTo: index.source.validTo,
    },
    terminals,
    routes,
    trips,
    services,
    departuresFrom: indexDepartures(trips),
  };
}

/** Enough checking that a half-written or foreign JSON file is refused instead of rendered. */
export function parseIndex(value: unknown): SnapshotIndex {
  const v = value as Partial<SnapshotIndex> | null;
  const s = v?.source as Partial<SnapshotSource> | undefined;
  const text = (x: unknown): x is string => typeof x === "string";
  if (
    !v ||
    typeof v.format !== "number" ||
    !text(v.build) ||
    !text(v.builtAt) ||
    Number.isNaN(Date.parse(v.builtAt)) ||
    !s ||
    !text(s.name) ||
    !text(s.url) ||
    !text(s.feedVersion) ||
    !text(s.validFrom) ||
    !text(s.validTo) ||
    !Array.isArray(v.terminals) ||
    !Array.isArray(v.routes) ||
    v.routes.some((r) => !text(r?.id) || !text(r?.file) || !/^r\/[\w.-]+\.json$/.test(r.file))
  ) {
    throw new SnapshotError("The schedule index is not in a form this app understands.");
  }
  return v as SnapshotIndex;
}
