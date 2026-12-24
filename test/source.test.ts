import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fileURLToPath, pathToFileURL } from "node:url";
import { ConfigError, DEFAULT_FEED_URL, FeedSource, FeedUnavailableError, USER_AGENT, defaultCacheDir, optionsFromEnv } from "../src/source.js";
import { FIXTURE_PATH, recordedFeedBytes } from "./helpers.js";

const URL_ = "https://feed.example.test/gtfs.zip";
const HOUR = 3_600_000;

interface Call {
  url: string;
  headers: Record<string, string>;
}

/** A scripted origin. Each call consumes the next response. */
function origin(...script: (Response | Error | (() => Response))[]) {
  const calls: Call[] = [];
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), headers: { ...(init?.headers as Record<string, string>) } });
    const next = script.shift();
    if (next === undefined) throw new Error("the test origin was called more often than scripted");
    if (next instanceof Error) throw next;
    return typeof next === "function" ? next() : next;
  }) as typeof globalThis.fetch;
  return { fetch, calls };
}

const ok = (headers: Record<string, string> = { etag: '"v1"', "last-modified": "Thu, 26 Nov 2026 18:45:53 GMT" }) =>
  new Response(recordedFeedBytes(), { status: 200, headers });
const notModified = () => new Response(null, { status: 304 });

describe("FeedSource", () => {
  let dir: string;
  let clock: Date;
  const now = () => clock;
  const sleeps: number[] = [];
  const sleep = async (ms: number) => {
    sleeps.push(ms);
  };
  const make = (fetch: typeof globalThis.fetch, extra = {}) =>
    new FeedSource({ url: URL_, cacheDir: dir, fetch, now, sleep, ...extra });

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "make-the-ferry-test-"));
    clock = new Date("2026-12-24T20:00:00Z");
    sleeps.length = 0;
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("downloads once, identifies itself honestly, and stamps the result", async () => {
    const { fetch, calls } = origin(ok());
    const snapshot = await make(fetch).get();

    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(URL_);
    expect(calls[0]!.headers["User-Agent"]).toBe(USER_AGENT);
    expect(USER_AGENT).toMatch(/^make-the-ferry\/[\d.]+ \(\+https:\/\/github\.com\//);
    expect(USER_AGENT).not.toMatch(/@|Mozilla/);
    expect(snapshot.feed.info.version).toBe("UTC: 26-Nov-2026 18:27");
    expect(snapshot.stamp).toMatchObject({ url: URL_, stale: false, downloadedAt: clock, checkedAt: clock });
    expect(snapshot.stamp.lastModified?.toISOString()).toBe("2026-11-26T18:45:53.000Z");
  });

  it("answers from memory inside the TTL without touching the origin", async () => {
    const { fetch, calls } = origin(ok());
    const source = make(fetch);
    await source.get();
    clock = new Date(clock.getTime() + 5 * HOUR);
    await source.get();
    await source.get();
    expect(calls).toHaveLength(1);
  });

  it("shares one download between concurrent callers", async () => {
    const { fetch, calls } = origin(ok());
    const source = make(fetch);
    const [a, b, c] = await Promise.all([source.get(), source.get(), source.get()]);
    expect(calls).toHaveLength(1);
    expect(a.feed).toBe(b.feed);
    expect(b.feed).toBe(c.feed);
  });

  it("revalidates with a conditional request after the TTL, and a 304 costs no download", async () => {
    const { fetch, calls } = origin(ok(), notModified());
    const source = make(fetch);
    const first = await source.get();
    clock = new Date(clock.getTime() + 7 * HOUR);
    const second = await source.get();

    expect(calls).toHaveLength(2);
    expect(calls[1]!.headers["If-None-Match"]).toBe('"v1"');
    expect(second.feed).toBe(first.feed);
    expect(second.stamp.downloadedAt).toEqual(first.stamp.downloadedAt);
    expect(second.stamp.checkedAt).toEqual(clock);
    expect(second.stamp.stale).toBe(false);
  });

  it("falls back to If-Modified-Since when the origin sends no ETag", async () => {
    const { fetch, calls } = origin(ok({ "last-modified": "Thu, 26 Nov 2026 18:45:53 GMT" }), notModified());
    const source = make(fetch);
    await source.get();
    clock = new Date(clock.getTime() + 7 * HOUR);
    await source.get();
    expect(calls[1]!.headers["If-Modified-Since"]).toBe("Thu, 26 Nov 2026 18:45:53 GMT");
  });

  it("survives a restart: a second process reads the disk copy instead of downloading", async () => {
    const first = origin(ok());
    await make(first.fetch).get();
    const second = origin();
    clock = new Date(clock.getTime() + HOUR);
    const snapshot = await make(second.fetch).get();
    expect(second.calls).toHaveLength(0);
    expect(snapshot.feed.info.version).toBe("UTC: 26-Nov-2026 18:27");
    expect(JSON.parse(readFileSync(join(dir, "feed.json"), "utf8"))).toMatchObject({ url: URL_, etag: '"v1"' });
  });

  it("retries a failing origin a bounded number of times, with backoff", async () => {
    const { fetch, calls } = origin(new TypeError("fetch failed"), new Response("busy", { status: 503 }), ok());
    const snapshot = await make(fetch).get();
    expect(calls).toHaveLength(3);
    expect(sleeps).toEqual([500, 1500]);
    expect(snapshot.stamp.stale).toBe(false);
  });

  it("gives up after three attempts and says why", async () => {
    const { fetch, calls } = origin(
      new Response("", { status: 503 }),
      new Response("", { status: 503 }),
      new Response("", { status: 503 }),
    );
    await expect(make(fetch).get()).rejects.toThrow(FeedUnavailableError);
    expect(calls).toHaveLength(3);
  });

  it("does not retry an answer that will not change", async () => {
    const { fetch, calls } = origin(new Response("", { status: 404 }));
    await expect(make(fetch).get()).rejects.toThrow(/HTTP 404/);
    expect(calls).toHaveLength(1);
  });

  describe("a refresh that fails in a way nobody planned for", () => {
    // A response whose headers throw stands in for any bug between the request and the parse.
    const bug = new Error("boom at /Users/someone/project/src/source.ts:1");
    const broken = async () =>
      ({ status: 200, ok: true, headers: { get: () => { throw bug; } } }) as unknown as Response;

    it("is logged in full to stderr, and the reason handed on does not carry the exception's text", async () => {
      const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
      try {
        const failure = await make(broken).get().catch((error: unknown) => error);
        expect(failure).toBeInstanceOf(FeedUnavailableError);
        expect((failure as Error).message).toBe(
          "Could not refresh the schedule feed: an unexpected error inside the server. The details are in its log (stderr), not here.",
        );
        expect(logged).toHaveBeenCalledWith("make-the-ferry: unexpected error while refreshing the schedule feed:", bug);
      } finally {
        logged.mockRestore();
      }
    });

    it("still serves the copy in hand, with a stale reason that says no more than that", async () => {
      const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
      try {
        const { fetch } = origin(ok());
        await make(fetch).get();
        clock = new Date(clock.getTime() + 7 * 3_600_000);
        const snapshot = await make(broken).get();
        expect(snapshot.stamp.stale).toBe(true);
        expect(snapshot.stamp.staleReason).not.toMatch(/boom|someone/);
        expect(snapshot.stamp.staleReason).toMatch(/unexpected error inside the server/);
      } finally {
        logged.mockRestore();
      }
    });

    it("keeps saying why when the failure is one it knows: the host's answer, a dropped connection, a bad download", async () => {
      const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
      try {
        await expect(make(origin(new Response("", { status: 404 })).fetch).get()).rejects.toThrow(
          "Could not refresh the schedule feed: the feed host answered HTTP 404",
        );
        const reset = new TypeError("fetch failed", { cause: new Error("getaddrinfo ENOTFOUND feed.example.test") });
        await expect(make(origin(reset, reset, reset).fetch).get()).rejects.toThrow(
          "Could not refresh the schedule feed: fetch failed (getaddrinfo ENOTFOUND feed.example.test)",
        );
        await expect(make(origin(new Response("not a zip")).fetch).get()).rejects.toThrow(
          "Could not refresh the schedule feed: The schedule feed is not a readable zip archive.",
        );
        expect(logged).not.toHaveBeenCalled();
      } finally {
        logged.mockRestore();
      }
    });
  });

  it("reports a timeout in plain words", async () => {
    const timeout = Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
    const { fetch } = origin(timeout, timeout, timeout);
    await expect(make(fetch).get()).rejects.toThrow(/the request timed out/);
  });

  it("serves the old copy, marked stale, when a refresh fails", async () => {
    const { fetch, calls } = origin(ok(), new TypeError("fetch failed"), new TypeError("fetch failed"), new TypeError("fetch failed"));
    const source = make(fetch);
    const fresh = await source.get();
    clock = new Date(clock.getTime() + 7 * HOUR);
    const stale = await source.get();

    expect(calls).toHaveLength(4);
    expect(stale.feed).toBe(fresh.feed);
    expect(stale.stamp.stale).toBe(true);
    expect(stale.stamp.staleReason).toMatch(/Could not refresh the schedule feed: fetch failed/);
    expect(stale.stamp.checkedAt).toEqual(fresh.stamp.checkedAt);
  });

  it("does not hammer a failing origin: it waits before trying again", async () => {
    const { fetch, calls } = origin(ok(), new Response("", { status: 404 }), notModified());
    const source = make(fetch);
    await source.get();
    clock = new Date(clock.getTime() + 7 * HOUR);
    expect((await source.get()).stamp.stale).toBe(true);
    clock = new Date(clock.getTime() + 60_000);
    expect((await source.get()).stamp.stale).toBe(true);
    expect(calls).toHaveLength(2);

    clock = new Date(clock.getTime() + 10 * 60_000);
    expect((await source.get()).stamp.stale).toBe(false);
    expect(calls).toHaveLength(3);
  });

  it("refuses to replace a good copy with a bad download", async () => {
    const { fetch } = origin(ok(), new Response("<html>Loading</html>", { status: 200 }));
    const source = make(fetch);
    const good = await source.get();
    clock = new Date(clock.getTime() + 7 * HOUR);
    const after = await source.get();
    expect(after.feed).toBe(good.feed);
    expect(after.stamp.stale).toBe(true);

    // And the copy on disk is still the good one.
    const restarted = await make(origin().fetch, { ttlMs: 1000 * HOUR }).get();
    expect(restarted.feed.info.version).toBe("UTC: 26-Nov-2026 18:27");
  });

  it("refuses an implausibly large download", async () => {
    const { fetch } = origin(new Response("x", { status: 200, headers: { "content-length": String(500 * 1024 * 1024) } }));
    await expect(make(fetch).get()).rejects.toThrow(/implausibly large/);
  });

  it("stops reading a download with no declared length once it passes the limit", async () => {
    // 26 MB in 1 MB chunks, no Content-Length. The body must be cancelled, not buffered whole.
    let pulled = 0;
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled++;
        if (pulled > 200) controller.close();
        else controller.enqueue(new Uint8Array(1024 * 1024));
      },
      cancel() {
        cancelled = true;
      },
    });
    const { fetch, calls } = origin(new Response(body, { status: 200 }));
    await expect(make(fetch).get()).rejects.toThrow(/implausibly large/);
    expect(cancelled).toBe(true);
    expect(pulled).toBeLessThan(40);
    expect(calls).toHaveLength(1); // not retried: it would be just as large the second time
  });

  it("retries a download that drops partway through the body", async () => {
    const broken = () =>
      new Response(
        new ReadableStream<Uint8Array>({
          pull(controller) {
            controller.error(new Error("socket hang up"));
          },
        }),
        { status: 200 },
      );
    const { fetch, calls } = origin(broken, ok());
    const snapshot = await make(fetch).get();
    expect(calls).toHaveLength(2);
    expect(snapshot.stamp.stale).toBe(false);
  });

  it("asks again when the last check is stamped in the future, because the clock moved", async () => {
    const { fetch, calls } = origin(ok(), notModified());
    const source = make(fetch);
    await source.get();
    clock = new Date(clock.getTime() - 48 * HOUR);
    await source.get();
    expect(calls).toHaveLength(2);
  });

  it("ignores a corrupt cache and starts clean", async () => {
    writeFileSync(join(dir, "feed.json"), "{not json");
    writeFileSync(join(dir, "feed.zip"), "nope");
    const { fetch, calls } = origin(ok());
    await make(fetch).get();
    expect(calls).toHaveLength(1);
  });

  it("works with no cache directory at all", async () => {
    const { fetch } = origin(ok());
    const snapshot = await new FeedSource({ url: URL_, cacheDir: null, fetch, now, sleep }).get();
    expect(snapshot.feed.terminals.size).toBeGreaterThan(5);
  });

  it("reads a local file and never calls the network when given a path", async () => {
    const { fetch, calls } = origin();
    const snapshot = await make(fetch, { localPath: FIXTURE_PATH }).get();
    expect(calls).toHaveLength(0);
    expect(snapshot.stamp.url).toBe(pathToFileURL(FIXTURE_PATH).href);
    await expect(make(fetch, { localPath: join(dir, "missing.zip") }).get()).rejects.toThrow(/Could not read the local schedule feed/);
  });

  it("gives a local path with spaces in it a URL that is still a URL", async () => {
    const path = join(dir, "my feeds", "feed copy.zip");
    mkdirSync(join(dir, "my feeds"));
    writeFileSync(path, recordedFeedBytes());
    const snapshot = await make(origin().fetch, { localPath: path }).get();
    expect(snapshot.stamp.url).toMatch(/^file:\/\/\/.*my%20feeds\/feed%20copy\.zip$/);
    expect(fileURLToPath(snapshot.stamp.url)).toBe(path);
  });

  it("reports a local file that is not a feed as no schedule, naming the file", async () => {
    const path = join(dir, "not-a-feed.zip");
    writeFileSync(path, "definitely not a zip");
    const failure = make(origin().fetch, { localPath: path }).get();
    await expect(failure).rejects.toBeInstanceOf(FeedUnavailableError);
    await expect(failure).rejects.toThrow(/not-a-feed\.zip could not be used\. The schedule feed is not a readable zip archive\./);
  });

  it("takes its configuration from the environment", () => {
    expect(optionsFromEnv({ XDG_CACHE_HOME: "/x" }, "linux", "/home/ada")).toMatchObject({
      url: "https://data.trilliumtransit.com/gtfs/bcferries-bc-ca/bcferries-bc-ca.zip",
      cacheDir: "/x/make-the-ferry",
      localPath: undefined,
    });
    expect(
      optionsFromEnv(
        { MAKE_THE_FERRY_FEED_PATH: "/f.zip", MAKE_THE_FERRY_CACHE_DIR: "/c", MAKE_THE_FERRY_FEED_URL: "https://m" },
        "linux",
        "/home/ada",
      ),
    ).toEqual({ url: "https://m", cacheDir: "/c", localPath: "/f.zip" });
  });
});

// A server's working directory is whatever the client happened to start it in,
// so a relative path from the environment names nowhere in particular. 0.1.0
// took XDG_CACHE_HOME=relcache and MAKE_THE_FERRY_CACHE_DIR=rel as given.
describe("paths from the environment", () => {
  const home = "/home/ada";
  const linux = (env: NodeJS.ProcessEnv) => optionsFromEnv(env, "linux", home);

  it("takes an absolute path as it is", () => {
    expect(linux({ MAKE_THE_FERRY_CACHE_DIR: "/srv/cache" }).cacheDir).toBe("/srv/cache");
    expect(linux({ MAKE_THE_FERRY_FEED_PATH: "/srv/feed.zip" }).localPath).toBe("/srv/feed.zip");
    expect(optionsFromEnv({ MAKE_THE_FERRY_CACHE_DIR: "C:\\cache" }, "win32", "C:\\Users\\ada").cacheDir).toBe("C:\\cache");
  });

  it("expands a leading ~, because client configs do not go through a shell", () => {
    expect(linux({ MAKE_THE_FERRY_CACHE_DIR: "~/ferry" }).cacheDir).toBe("/home/ada/ferry");
    expect(linux({ MAKE_THE_FERRY_CACHE_DIR: "~" }).cacheDir).toBe("/home/ada");
    expect(linux({ MAKE_THE_FERRY_FEED_PATH: "~/feeds/bc.zip" }).localPath).toBe("/home/ada/feeds/bc.zip");
    expect(optionsFromEnv({ MAKE_THE_FERRY_FEED_PATH: "~\\feeds\\bc.zip" }, "win32", "C:\\Users\\ada").localPath).toBe(
      "C:\\Users\\ada\\feeds\\bc.zip",
    );
  });

  it.each([
    ["MAKE_THE_FERRY_CACHE_DIR", "rel"],
    ["MAKE_THE_FERRY_CACHE_DIR", "./cache"],
    ["MAKE_THE_FERRY_FEED_PATH", "feed.zip"],
    ["MAKE_THE_FERRY_FEED_PATH", "../feed.zip"],
    ["MAKE_THE_FERRY_FEED_PATH", "~other/feed.zip"],
  ])("refuses %s=%s instead of reading it against the working directory", (name, value) => {
    expect(() => linux({ [name]: value })).toThrow(ConfigError);
    expect(() => linux({ [name]: value })).toThrow(`${name} is "${value}". It has to be an absolute path, or start with ~/.`);
  });

  it("does not take a Windows drive path for absolute anywhere else, or the other way round", () => {
    expect(() => linux({ MAKE_THE_FERRY_CACHE_DIR: "C:\\cache" })).toThrow(/has to be an absolute path/);
    expect(() => optionsFromEnv({ MAKE_THE_FERRY_CACHE_DIR: "cache\\here" }, "win32", "C:\\Users\\ada")).toThrow(/has to be an absolute path/);
  });

  it.each(["not a url", "feed.zip", "/srv/feed.zip", "file:///srv/feed.zip", "ftp://feed.example.test/gtfs.zip"])(
    "refuses MAKE_THE_FERRY_FEED_URL=%s, which is not somewhere a feed can be downloaded from",
    (value) => {
      expect(() => linux({ MAKE_THE_FERRY_FEED_URL: value })).toThrow(ConfigError);
      expect(() => linux({ MAKE_THE_FERRY_FEED_URL: value })).toThrow(/has to be an http:\/\/ or https:\/\/ URL.*MAKE_THE_FERRY_FEED_PATH/);
    },
  );

  it("accepts http and https feed URLs", () => {
    expect(linux({ MAKE_THE_FERRY_FEED_URL: "http://localhost:8080/gtfs.zip" }).url).toBe("http://localhost:8080/gtfs.zip");
    expect(linux({ MAKE_THE_FERRY_FEED_URL: "https://feed.example.test/gtfs.zip" }).url).toBe("https://feed.example.test/gtfs.zip");
  });

  it("treats an empty variable as unset", () => {
    expect(linux({ MAKE_THE_FERRY_CACHE_DIR: "", MAKE_THE_FERRY_FEED_PATH: "", MAKE_THE_FERRY_FEED_URL: "" })).toEqual({
      url: DEFAULT_FEED_URL,
      cacheDir: "/home/ada/.cache/make-the-ferry",
      localPath: undefined,
    });
  });
});

describe("where the cache goes", () => {
  const home = "/home/ada";
  const winHome = "C:\\Users\\ada";
  const local = "C:\\Users\\ada\\AppData\\Local";

  it("honours an absolute XDG_CACHE_HOME on every platform", () => {
    expect(defaultCacheDir({ XDG_CACHE_HOME: "D:\\x", LOCALAPPDATA: local }, "win32", winHome)).toBe("D:\\x\\make-the-ferry");
    expect(defaultCacheDir({ XDG_CACHE_HOME: "/x" }, "linux", home)).toBe("/x/make-the-ferry");
  });

  it("ignores a relative XDG_CACHE_HOME, as the XDG specification says to", () => {
    expect(defaultCacheDir({ XDG_CACHE_HOME: "relcache" }, "linux", home)).toBe("/home/ada/.cache/make-the-ferry");
    expect(defaultCacheDir({ XDG_CACHE_HOME: "./relcache" }, "darwin", home)).toBe("/home/ada/.cache/make-the-ferry");
    expect(defaultCacheDir({ XDG_CACHE_HOME: "relcache", LOCALAPPDATA: local }, "win32", winHome)).toBe(`${local}\\make-the-ferry`);
    expect(defaultCacheDir({ XDG_CACHE_HOME: "" }, "linux", home)).toBe("/home/ada/.cache/make-the-ferry");
  });

  it("uses %LOCALAPPDATA% on Windows and ~/.cache elsewhere", () => {
    expect(defaultCacheDir({ LOCALAPPDATA: local }, "win32", winHome)).toBe(`${local}\\make-the-ferry`);
    expect(defaultCacheDir({ LOCALAPPDATA: local }, "darwin", home)).toBe("/home/ada/.cache/make-the-ferry");
    expect(defaultCacheDir({}, "win32", winHome)).toBe("C:\\Users\\ada\\.cache\\make-the-ferry");
    expect(defaultCacheDir({ LOCALAPPDATA: "Local" }, "win32", winHome)).toBe("C:\\Users\\ada\\.cache\\make-the-ferry");
  });

  it("defaults to this machine's platform and home directory, and is absolute", () => {
    expect(isAbsolute(defaultCacheDir({}))).toBe(true);
    expect(isAbsolute(defaultCacheDir({ XDG_CACHE_HOME: "relcache" }))).toBe(true);
  });
});

describe("the network really is blocked in tests", () => {
  it("fails if a FeedSource is built without a fake fetch", async () => {
    const source = new FeedSource({ url: URL_, cacheDir: null, sleep: async () => {} });
    await expect(source.get()).rejects.toThrow(/Network access is blocked in tests/);
  });
});
