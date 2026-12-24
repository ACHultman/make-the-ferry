/**
 * The schedule in this browser: fetched from the site, kept for offline use.
 *
 * The service worker never answers a request for schedule data. Every check
 * goes to the network with the HTTP cache bypassed, and the copy kept here is
 * only read by this file, which reports whether the last check reached the
 * site. That is what lets the page say "offline, built 3 h ago" instead of
 * showing an old schedule as if it were current.
 */
import type { Feed } from "../../../src/schedule.js";
import { DATA_FORMAT, type RouteFile, type SnapshotIndex, fromSnapshot, parseIndex } from "../core/snapshot.js";

export interface Loaded {
  readonly index: SnapshotIndex;
  readonly feed: Feed;
}

/** The site is publishing data this copy of the app cannot read. The fix is a newer app, not a retry. */
export class AppTooOldError extends Error {
  override readonly name = "AppTooOldError";
}

const CACHE = "make-the-ferry-data-v1";
const INDEX = "data/index.json";
const TIMEOUT_MS = 12_000;

const url = (path: string): string => new URL(path, document.baseURI).href;

async function openCache(): Promise<Cache | undefined> {
  try {
    return "caches" in globalThis ? await caches.open(CACHE) : undefined;
  } catch {
    // Storage blocked or unavailable. The app still works online.
    return undefined;
  }
}

async function getJson(path: string, fresh: boolean): Promise<{ value: unknown; text: string }> {
  const response = await fetch(url(path), {
    cache: fresh ? "no-store" : "default",
    credentials: "omit",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
  const text = await response.text();
  return { value: JSON.parse(text), text };
}

function build(index: SnapshotIndex, files: readonly unknown[]): Loaded {
  return { index, feed: fromSnapshot(index, files as RouteFile[]) };
}

/** The last schedule this browser downloaded, if it kept one and it still reads. */
export async function readStored(): Promise<Loaded | undefined> {
  const cache = await openCache();
  if (!cache) return undefined;
  try {
    const stored = await cache.match(url(INDEX));
    if (!stored) return undefined;
    const index = parseIndex(await stored.json());
    if (index.format !== DATA_FORMAT) return undefined;
    const files = await Promise.all(
      index.routes.map(async (route) => {
        const response = await cache.match(url(`data/${route.file}`));
        if (!response) throw new Error(`${route.file} is not stored`);
        return (await response.json()) as unknown;
      }),
    );
    return build(index, files);
  } catch {
    return undefined;
  }
}

/**
 * Ask the site for the current schedule. Throws if the site cannot be reached
 * or what comes back does not parse; the caller keeps what it had.
 */
export async function refresh(current: Loaded | undefined): Promise<Loaded> {
  const fetched = await getJson(INDEX, true);
  const format = (fetched.value as { format?: unknown } | null)?.format;
  if (typeof format === "number" && format > DATA_FORMAT) {
    throw new AppTooOldError(`The site publishes data format ${format}. This copy of the app reads ${DATA_FORMAT}.`);
  }
  const index = parseIndex(fetched.value);
  const json = { headers: { "content-type": "application/json" } };
  const cache = await openCache();

  if (current && current.index.build === index.build) {
    // Same schedule, confirmed again. Only the build time moves.
    await cache?.put(url(INDEX), new Response(fetched.text, json)).catch(() => undefined);
    return { index, feed: current.feed };
  }

  // Route files are named by their content, so the HTTP cache may answer for them.
  const routes = await Promise.all(index.routes.map((route) => getJson(`data/${route.file}`, false)));
  const loaded = build(index, routes.map((r) => r.value));

  if (cache) {
    try {
      // Route files first, the index last: the index is what says a stored schedule is complete.
      await Promise.all(index.routes.map((route, i) => cache.put(url(`data/${route.file}`), new Response(routes[i]?.text ?? "", json))));
      await cache.put(url(INDEX), new Response(fetched.text, json));
      const keep = new Set([url(INDEX), ...index.routes.map((route) => url(`data/${route.file}`))]);
      for (const request of await cache.keys()) {
        if (!keep.has(request.url)) await cache.delete(request);
      }
    } catch {
      // Out of quota or storage went away. The schedule in memory is still good.
    }
  }
  return loaded;
}
