/**
 * Turn a parsed feed into the files the site serves, and prove the files say
 * what the feed says.
 */
import { createHash } from "node:crypto";
import { type Feed, type Sailing, destinationsFrom, findSailings } from "../../src/schedule.js";
import { addDays, parseDate, wallTimeToInstant } from "../../src/time.js";
import { DATA_FORMAT, type RouteFile, type SnapshotIndex, fromSnapshot, parseIndex, toSnapshot } from "../src/core/snapshot.js";

export interface BuiltData {
  readonly index: SnapshotIndex;
  /** Path under the data directory to file text, index.json included. */
  readonly files: ReadonlyMap<string, string>;
}

export interface BuildOptions {
  readonly builtAt: Date;
  readonly url: string;
  readonly lastModified: Date | undefined;
}

const sha = (text: string): string => createHash("sha256").update(text).digest("hex");

export function buildData(feed: Feed, options: BuildOptions): BuiltData {
  const snapshot = toSnapshot(feed);
  const files = new Map<string, string>();
  const routes: SnapshotIndex["routes"][number][] = [];
  for (const route of snapshot.routeNames) {
    const text = JSON.stringify(snapshot.routes.get(route.id));
    // The name carries the content hash, so a browser holding an old index can
    // never be handed a newer route file under the same URL.
    const file = `r/${route.id.replace(/[^\w.-]/g, "_")}.${sha(text).slice(0, 10)}.json`;
    files.set(file, text);
    routes.push({ id: route.id, name: route.name, file, bytes: Buffer.byteLength(text) });
  }
  const index: SnapshotIndex = {
    format: DATA_FORMAT,
    // Everything a page computes from: the route files, the terminals, and the dates and version the feed declares.
    build: sha(
      routes.map((r) => r.file).join("\n") + JSON.stringify(snapshot.terminals) + JSON.stringify([feed.info.validFrom, feed.info.validTo, feed.info.version]),
    ).slice(0, 12),
    builtAt: options.builtAt.toISOString(),
    source: {
      name: `${feed.info.agencyName || "Operator"} GTFS schedule feed`,
      agency: feed.info.agencyName,
      publisher: feed.info.publisherName,
      url: options.url,
      license: feed.info.license,
      feedVersion: feed.info.version,
      validFrom: feed.info.validFrom,
      validTo: feed.info.validTo,
      lastModified: options.lastModified?.toISOString() ?? null,
    },
    hasExceptions: snapshot.hasExceptions,
    terminals: snapshot.terminals,
    routes,
  };
  files.set("index.json", JSON.stringify(index));
  return { index, files };
}

/** Read the written files back the way a browser would. */
export function readBack(files: ReadonlyMap<string, string>): { index: SnapshotIndex; feed: Feed } {
  const index = parseIndex(JSON.parse(files.get("index.json") ?? "null"));
  const routeFiles = index.routes.map((r) => JSON.parse(files.get(r.file) ?? "null") as RouteFile);
  return { index, feed: fromSnapshot(index, routeFiles) };
}

const show = (s: Sailing): string =>
  [
    s.departure.toISOString(),
    s.arrival.toISOString(),
    s.from.id,
    s.to.id,
    s.route.id,
    s.route.name,
    s.from.name,
    s.to.name,
    `${s.serviceDay.year}-${s.serviceDay.month}-${s.serviceDay.day}`,
    s.stops.map((t) => t.id).join(">"),
    s.byRequest,
  ].join("|");

export interface Verification {
  readonly pairs: number;
  readonly days: number;
  readonly sailings: number;
}

/**
 * For every terminal pair and every day the feed covers, with a week either
 * side: the feed as parsed and the feed as rebuilt from the site's files must
 * give the same sailings in the same order. Throws on the first difference.
 */
export function verifyData(original: Feed, files: ReadonlyMap<string, string>): Verification {
  const { feed: rebuilt } = readBack(files);
  const first = parseDate(original.info.validFrom);
  const last = parseDate(original.info.validTo);
  if (!first || !last) throw new Error("The feed does not say which dates it covers, so there is nothing to check the files against.");

  const days: Date[] = [];
  for (let day = addDays(first, -7); days.length < 800; day = addDays(day, 1)) {
    days.push(wallTimeToInstant(day, 0, 0));
    if (day.year === addDays(last, 7).year && day.month === addDays(last, 7).month && day.day === addDays(last, 7).day) break;
  }

  let pairs = 0;
  let sailings = 0;
  if (rebuilt.terminals.size !== original.terminals.size) throw new Error("The rebuilt schedule has a different number of terminals.");
  for (const from of original.terminals.values()) {
    const rebuiltFrom = rebuilt.terminals.get(from.id);
    const destinations = destinationsFrom(original, from);
    const rebuiltDestinations = rebuiltFrom ? destinationsFrom(rebuilt, rebuiltFrom) : new Map();
    if ([...destinations.keys()].join() !== [...rebuiltDestinations.keys()].join()) {
      throw new Error(`The rebuilt schedule sails to different places from ${from.name}.`);
    }
    // `undefined` is "every departure from here", which exercises the tie order between destinations.
    for (const to of [undefined, ...[...destinations.values()].map((d) => d.terminal)]) {
      if (to) pairs++;
      for (const notBefore of days) {
        const want = findSailings(original, { from, to, notBefore, limit: 200, horizonDays: 1 }).map(show);
        const got = findSailings(rebuilt, {
          from: rebuiltFrom ?? from,
          to: to && rebuilt.terminals.get(to.id),
          notBefore,
          limit: 200,
          horizonDays: 1,
        }).map(show);
        if (want.join("\n") !== got.join("\n")) {
          throw new Error(
            `The site's files disagree with the feed for ${from.name} to ${to?.name ?? "anywhere"} from ${notBefore.toISOString()}.\n` +
              `feed:  ${want.slice(0, 5).join("; ")}\nfiles: ${got.slice(0, 5).join("; ")}`,
          );
        }
        if (to) sailings += want.length;
      }
    }
  }
  return { pairs, days: days.length, sailings };
}

/**
 * A feed that parses is not necessarily a feed worth publishing. Compared with
 * what the site is serving now, refuse one that has lost most of its network:
 * that is far more likely a broken export than a real change, and the last
 * good data is the better thing to keep showing.
 */
export function plausible(next: SnapshotIndex, previous: SnapshotIndex | undefined, today?: string): string | undefined {
  if (next.routes.length === 0 || next.terminals.length === 0) return "The feed has no routes or no terminals.";
  if (!/^\d{8}$/.test(next.source.validFrom) || !/^\d{8}$/.test(next.source.validTo)) return "The feed does not say which dates it covers.";
  if (next.source.validTo < next.source.validFrom) return "The feed's last date is before its first.";
  if (!previous) return undefined;
  // A feed for next season posted early, or last season's left up: keep the one that covers today.
  const covers = (index: SnapshotIndex): boolean => today === undefined || (index.source.validFrom <= today && today <= index.source.validTo);
  if (!covers(next) && covers(previous)) {
    return `The feed covers ${next.source.validFrom} to ${next.source.validTo}, which does not include today. The site is serving a schedule that does. Refusing to replace it.`;
  }
  if (next.routes.length * 2 < previous.routes.length) {
    return `The feed has ${next.routes.length} routes. The site is serving ${previous.routes.length}. Refusing to replace it with less than half.`;
  }
  const size = (index: SnapshotIndex): number => index.routes.reduce((sum, r) => sum + r.bytes, 0);
  if (size(next) * 2 < size(previous)) {
    return `The feed's schedule is less than half the size of the one the site is serving. Refusing to replace it.`;
  }
  return undefined;
}
