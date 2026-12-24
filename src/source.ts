/**
 * Where the schedule comes from, and how old the copy in hand is.
 *
 * One zip, published at one URL. It changes a few times a season, so the
 * polite thing is to download it once, keep it on disk, and ask the origin
 * "anything new?" with a conditional request a few times a day. If the origin
 * is unreachable and there is a copy on disk, serve the copy and say so.
 */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, posix, win32 } from "node:path";
import { pathToFileURL } from "node:url";
import { type Feed, FeedFormatError, parseFeed } from "./gtfs.js";
import { SERVER_NAME, SERVER_VERSION } from "./version.js";

export const DEFAULT_FEED_URL = "https://data.trilliumtransit.com/gtfs/bcferries-bc-ca/bcferries-bc-ca.zip";
export const USER_AGENT = `make-the-ferry/${SERVER_VERSION} (+https://github.com/ACHultman/make-the-ferry)`;

const HOUR = 3_600_000;
const MAX_FEED_BYTES = 25 * 1024 * 1024;

export interface SourceStamp {
  readonly url: string;
  /** When these bytes were downloaded. */
  readonly downloadedAt: Date;
  /** When the origin last confirmed these bytes are current. */
  readonly checkedAt: Date;
  /** The origin's Last-Modified for the file, if it sent one. */
  readonly lastModified: Date | undefined;
  /** True when a refresh was due and failed, so this may be out of date. */
  readonly stale: boolean;
  readonly staleReason: string | undefined;
}

export interface FeedSnapshot {
  readonly feed: Feed;
  readonly stamp: SourceStamp;
}

export class FeedUnavailableError extends Error {
  override readonly name = "FeedUnavailableError";
}

export interface FeedSourceOptions {
  readonly url?: string;
  /** Read the feed from a local zip and never touch the network. */
  readonly localPath?: string | undefined;
  /** Directory for the on-disk copy. `null` keeps it in memory only. */
  readonly cacheDir?: string | null;
  /** How long a copy is trusted before asking the origin again. */
  readonly ttlMs?: number;
  /** After a failed refresh, how long to wait before trying again. */
  readonly retryAfterMs?: number;
  readonly timeoutMs?: number;
  /** Attempts per refresh, including the first. */
  readonly attempts?: number;
  readonly fetch?: typeof fetch;
  readonly now?: () => Date;
  readonly sleep?: (ms: number) => Promise<void>;
}

interface CacheMeta {
  url: string;
  etag?: string;
  lastModified?: string;
  downloadedAt: string;
  checkedAt: string;
}

interface Held {
  feed: Feed;
  meta: CacheMeta;
}

/** Configuration the server cannot start with. The message is for the person who wrote the client config. */
export class ConfigError extends Error {
  override readonly name = "ConfigError";
}

const pathsFor = (platform: NodeJS.Platform) => (platform === "win32" ? win32 : posix);

/**
 * A path from one of this server's own environment variables. One rule:
 * absolute, or "~" / "~/..." which is expanded against the home directory,
 * because MCP client configs pass values through without a shell. Anything
 * else is refused. A server's working directory is whatever the client
 * happened to start it in, so a relative path names nowhere in particular.
 */
export function pathFromEnv(name: string, value: string, platform: NodeJS.Platform, home: string): string {
  const paths = pathsFor(platform);
  if (value === "~") return home;
  if (value.startsWith("~/") || (platform === "win32" && value.startsWith("~\\"))) return paths.join(home, value.slice(2));
  if (!paths.isAbsolute(value)) {
    throw new ConfigError(`${name} is "${value}". It has to be an absolute path, or start with ~/.`);
  }
  return value;
}

function urlFromEnv(name: string, value: string): string {
  let protocol: string | undefined;
  try {
    protocol = new URL(value).protocol;
  } catch {
    // Not a URL at all. Same message.
  }
  if (protocol !== "https:" && protocol !== "http:") {
    throw new ConfigError(
      `${name} is "${value}". It has to be an http:// or https:// URL. To read a feed from a file, set MAKE_THE_FERRY_FEED_PATH.`,
    );
  }
  return value;
}

/**
 * $XDG_CACHE_HOME wherever it is set to an absolute path. Otherwise
 * %LOCALAPPDATA% on Windows, which is where Windows expects a cache, and
 * ~/.cache everywhere else. A relative XDG_CACHE_HOME is ignored, which is
 * what the XDG Base Directory specification says to do with one.
 *
 * Platform and home are arguments so the Windows branches can be tested on
 * Linux and the other way round.
 */
export function defaultCacheDir(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  home: string = homedir(),
): string {
  const paths = pathsFor(platform);
  const absolute = (value: string | undefined): string | undefined => (value && paths.isAbsolute(value) ? value : undefined);
  const base =
    absolute(env["XDG_CACHE_HOME"]) ??
    (platform === "win32" ? absolute(env["LOCALAPPDATA"]) : undefined) ??
    paths.join(home, ".cache");
  return paths.join(base, "make-the-ferry");
}

/** Reads the three settings. Throws ConfigError, at startup, for one that cannot be used. */
export function optionsFromEnv(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  home: string = homedir(),
): { url: string; localPath: string | undefined; cacheDir: string } {
  const feedUrl = env["MAKE_THE_FERRY_FEED_URL"];
  const feedPath = env["MAKE_THE_FERRY_FEED_PATH"];
  const cacheDir = env["MAKE_THE_FERRY_CACHE_DIR"];
  return {
    url: feedUrl ? urlFromEnv("MAKE_THE_FERRY_FEED_URL", feedUrl) : DEFAULT_FEED_URL,
    localPath: feedPath ? pathFromEnv("MAKE_THE_FERRY_FEED_PATH", feedPath, platform, home) : undefined,
    cacheDir: cacheDir ? pathFromEnv("MAKE_THE_FERRY_CACHE_DIR", cacheDir, platform, home) : defaultCacheDir(env, platform, home),
  };
}

/**
 * A refresh failure this file raised on purpose: the host said no, the
 * connection dropped, the download was too big. Its message was written to be
 * read, and is passed on in the "could not refresh" sentence. Anything else
 * that escapes a refresh is a bug, and is reported as one.
 */
class RefreshError extends Error {}

/** A refresh failure worth another attempt. */
class RetryableError extends RefreshError {}

/** What a caller is told in place of an exception nobody planned for. The exception itself goes to stderr. */
const UNEXPECTED_REFRESH = "an unexpected error inside the server. The details are in its log (stderr), not here.";

export class FeedSource {
  readonly #url: string;
  readonly #localPath: string | undefined;
  readonly #cacheDir: string | null;
  readonly #ttlMs: number;
  readonly #retryAfterMs: number;
  readonly #timeoutMs: number;
  readonly #attempts: number;
  readonly #fetch: typeof fetch;
  readonly #now: () => Date;
  readonly #sleep: (ms: number) => Promise<void>;

  #held: Held | undefined;
  #failure: { at: number; reason: string } | undefined;
  #inFlight: Promise<FeedSnapshot> | undefined;

  constructor(options: FeedSourceOptions = {}) {
    this.#url = options.url ?? DEFAULT_FEED_URL;
    this.#localPath = options.localPath;
    this.#cacheDir = options.cacheDir === undefined ? defaultCacheDir() : options.cacheDir;
    this.#ttlMs = options.ttlMs ?? 6 * HOUR;
    this.#retryAfterMs = options.retryAfterMs ?? 10 * 60_000;
    this.#timeoutMs = options.timeoutMs ?? 15_000;
    this.#attempts = options.attempts ?? 3;
    this.#fetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.#now = options.now ?? (() => new Date());
    this.#sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  /** The current feed. Concurrent callers share one refresh. */
  get(): Promise<FeedSnapshot> {
    this.#inFlight ??= this.#resolve().finally(() => {
      this.#inFlight = undefined;
    });
    return this.#inFlight;
  }

  async #resolve(): Promise<FeedSnapshot> {
    if (this.#localPath) return this.#fromLocalFile(this.#localPath);

    this.#held ??= await this.#readDisk();
    const now = this.#now().getTime();
    const held = this.#held;
    // A check stamped in the future means the clock moved. Do not trust it until then; ask again.
    const sinceCheck = held ? now - Date.parse(held.meta.checkedAt) : Number.NaN;
    if (held && sinceCheck >= 0 && sinceCheck < this.#ttlMs) return this.#snapshot(held);
    if (this.#failure && now - this.#failure.at < this.#retryAfterMs) {
      if (held) return this.#snapshot(held, this.#failure.reason);
      throw new FeedUnavailableError(this.#failure.reason);
    }

    try {
      this.#held = await this.#refresh(held);
      this.#failure = undefined;
      return this.#snapshot(this.#held);
    } catch (error) {
      const expected = error instanceof RefreshError || error instanceof FeedFormatError;
      if (!expected) console.error(`${SERVER_NAME}: unexpected error while refreshing the schedule feed:`, error);
      const reason = `Could not refresh the schedule feed: ${expected ? describe(error) : UNEXPECTED_REFRESH}`;
      this.#failure = { at: now, reason };
      if (held) return this.#snapshot(held, reason);
      throw new FeedUnavailableError(reason, { cause: error });
    }
  }

  #snapshot(held: Held, staleReason?: string): FeedSnapshot {
    return {
      feed: held.feed,
      stamp: {
        url: held.meta.url,
        downloadedAt: new Date(held.meta.downloadedAt),
        checkedAt: new Date(held.meta.checkedAt),
        lastModified: held.meta.lastModified ? validDate(held.meta.lastModified) : undefined,
        stale: staleReason !== undefined,
        staleReason,
      },
    };
  }

  async #fromLocalFile(path: string): Promise<FeedSnapshot> {
    if (!this.#held) {
      let bytes: Uint8Array;
      try {
        bytes = await readFile(path);
      } catch (cause) {
        throw new FeedUnavailableError(`Could not read the local schedule feed at ${path}.`, { cause });
      }
      let feed: Feed;
      try {
        feed = parseFeed(bytes);
      } catch (cause) {
        // Say which file, and fail as "no schedule" rather than as a crash.
        const why = cause instanceof FeedFormatError ? ` ${cause.message}` : "";
        if (!(cause instanceof FeedFormatError)) console.error(`${SERVER_NAME}: unexpected error while reading ${path}:`, cause);
        throw new FeedUnavailableError(`The local schedule feed at ${path} could not be used.${why}`, { cause });
      }
      const at = this.#now().toISOString();
      // pathToFileURL, not string glue: C:\feeds\a.zip and paths with spaces have to survive.
      this.#held = { feed, meta: { url: pathToFileURL(path).href, downloadedAt: at, checkedAt: at } };
    }
    return this.#snapshot(this.#held);
  }

  async #refresh(held: Held | undefined): Promise<Held> {
    const headers: Record<string, string> = { "User-Agent": USER_AGENT, Accept: "application/zip" };
    if (held?.meta.url === this.#url) {
      if (held.meta.etag) headers["If-None-Match"] = held.meta.etag;
      else if (held.meta.lastModified) headers["If-Modified-Since"] = held.meta.lastModified;
    }

    let lastError: unknown;
    for (let attempt = 1; attempt <= this.#attempts; attempt++) {
      if (attempt > 1) await this.#sleep(500 * 3 ** (attempt - 2));
      try {
        return await this.#fetchOnce(held, headers);
      } catch (error) {
        lastError = error;
        if (!(error instanceof RetryableError)) break;
      }
    }
    throw lastError;
  }

  async #fetchOnce(held: Held | undefined, headers: Record<string, string>): Promise<Held> {
    let response: Response;
    try {
      response = await this.#fetch(this.#url, {
        headers,
        redirect: "follow",
        signal: AbortSignal.timeout(this.#timeoutMs),
      });
    } catch (error) {
      // DNS failures, resets and timeouts are worth another try.
      throw new RetryableError(describe(error), { cause: error });
    }

    const checkedAt = this.#now().toISOString();
    if (response.status === 304 && held) {
      const next: Held = { feed: held.feed, meta: { ...held.meta, checkedAt } };
      await this.#writeMeta(next.meta);
      return next;
    }
    if (response.status === 429 || response.status >= 500) {
      throw new RetryableError(`the feed host answered HTTP ${response.status}`);
    }
    if (!response.ok) throw new RefreshError(`the feed host answered HTTP ${response.status}`);

    const declared = Number(response.headers.get("content-length") ?? 0);
    if (declared > MAX_FEED_BYTES) throw new RefreshError("the feed is implausibly large");
    const bytes = await readBounded(response, MAX_FEED_BYTES);

    // Parse before keeping. A truncated download must not replace a good copy.
    const feed = parseFeed(bytes);
    const meta: CacheMeta = { url: this.#url, downloadedAt: checkedAt, checkedAt };
    const etag = response.headers.get("etag");
    const lastModified = response.headers.get("last-modified");
    if (etag) meta.etag = etag;
    if (lastModified) meta.lastModified = lastModified;
    await this.#writeDisk(bytes, meta);
    return { feed, meta };
  }

  async #readDisk(): Promise<Held | undefined> {
    if (!this.#cacheDir) return undefined;
    try {
      const meta = JSON.parse(await readFile(join(this.#cacheDir, "feed.json"), "utf8")) as CacheMeta;
      if (meta.url !== this.#url || !validDate(meta.checkedAt) || !validDate(meta.downloadedAt)) return undefined;
      return { feed: parseFeed(await readFile(join(this.#cacheDir, "feed.zip"))), meta };
    } catch {
      // No cache, or one that no longer parses. Either way, start clean.
      return undefined;
    }
  }

  async #writeDisk(bytes: Uint8Array, meta: CacheMeta): Promise<void> {
    if (!this.#cacheDir) return;
    try {
      await mkdir(this.#cacheDir, { recursive: true });
      const tmp = join(this.#cacheDir, `feed.zip.${process.pid}.tmp`);
      await writeFile(tmp, bytes);
      await rename(tmp, join(this.#cacheDir, "feed.zip"));
      await this.#writeMeta(meta);
    } catch {
      // A read-only home directory costs a download per process, not an error.
    }
  }

  async #writeMeta(meta: CacheMeta): Promise<void> {
    if (!this.#cacheDir) return;
    try {
      const tmp = join(this.#cacheDir, `feed.json.${process.pid}.tmp`);
      await writeFile(tmp, JSON.stringify(meta, null, 2));
      await rename(tmp, join(this.#cacheDir, "feed.json"));
    } catch {
      // As above.
    }
  }
}

class TooLargeError extends RefreshError {}

/**
 * Read a response body, giving up as soon as it passes `limit`. Content-Length
 * is optional and can be wrong, so the cap has to hold while reading, not after
 * the whole body is already in memory.
 */
async function readBounded(response: Response, limit: number): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    const reader = response.body?.getReader();
    for (;;) {
      const next = await reader?.read();
      if (!next || next.done) break;
      size += next.value.byteLength;
      if (size > limit) {
        await reader?.cancel().catch(() => undefined);
        throw new TooLargeError("the feed is implausibly large");
      }
      chunks.push(next.value);
    }
  } catch (error) {
    if (error instanceof TooLargeError) throw error;
    // A connection that drops or times out mid-body is worth another try.
    throw new RetryableError(describe(error), { cause: error });
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

function validDate(text: string): Date | undefined {
  const date = new Date(text);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function describe(error: unknown): string {
  if (error instanceof Error) {
    if (error.name === "TimeoutError") return "the request timed out";
    const cause = error.cause instanceof Error ? ` (${error.cause.message})` : "";
    return `${error.message}${cause}`;
  }
  return String(error);
}
