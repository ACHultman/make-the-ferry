/**
 * The data build as the workflow runs it: a command with an exit code, and a
 * directory that is either the new schedule or exactly what it was.
 */
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { FIXTURE_PATH } from "../../test/helpers.js";

const web = fileURLToPath(new URL("..", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "make-the-ferry-data-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const run = (...args: string[]) => spawnSync(process.execPath, ["tools/run.mjs", "tools/build-data.ts", ...args], { cwd: web, encoding: "utf8" });
const listing = (out: string): string[] => [...readdirSync(out), ...readdirSync(join(out, "r")).map((name) => `r/${name}`)].sort();

describe("build-data", () => {
  const out = join(dir, "data");

  it("writes an index and one file per route, and says what it checked", () => {
    const result = run("--feed", FIXTURE_PATH, "--out", out, "--now", "2026-12-24T19:00:00Z", "--summary", join(dir, "summary.md"));
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(/8 routes, 51 terminals, 9 files, \d+ bytes\./);
    expect(result.stdout).toMatch(/Checked against the feed: 52 terminal pairs over 140 days, \d+ sailings, no differences\./);
    const index = JSON.parse(readFileSync(join(out, "index.json"), "utf8"));
    expect(index.builtAt).toBe("2026-12-24T19:00:00.000Z");
    expect(listing(out)).toEqual(["index.json", "r", ...index.routes.map((r: { file: string }) => r.file)].sort());
    expect(readFileSync(join(dir, "summary.md"), "utf8")).toMatch(/^### Schedule data\n\n- Feed version/);
  });

  it("leaves the directory exactly as it was when the feed is not a feed", () => {
    const before = listing(out).map((name) => (name === "r" ? name : readFileSync(join(out, name), "utf8")));
    const broken = join(dir, "broken.zip");
    writeFileSync(broken, "this is not a zip");
    const result = run("--feed", broken, "--out", out);
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/^Data build failed: The local schedule feed at .* could not be used\. The schedule feed is not a readable zip archive\./);
    expect(listing(out).map((name) => (name === "r" ? name : readFileSync(join(out, name), "utf8")))).toEqual(before);
  });

  it("refuses a feed that has shrunk to a fraction of what the site is serving", () => {
    const index = JSON.parse(readFileSync(join(out, "index.json"), "utf8"));
    const previous = join(dir, "previous.json");
    writeFileSync(previous, JSON.stringify({ ...index, routes: [...index.routes, ...index.routes, ...index.routes] }));
    const fresh = join(dir, "fresh");
    const result = run("--feed", FIXTURE_PATH, "--out", fresh, "--previous", previous);
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/Refusing to replace it with less than half/);
    expect(() => readdirSync(fresh)).toThrow();
  });

  it("carries on without the comparison when there is no previous index to read", () => {
    const result = run("--feed", FIXTURE_PATH, "--out", join(dir, "first"), "--previous", join(dir, "nothing-here.json"));
    expect(result.status).toBe(0);
    expect(result.stderr).toMatch(/No usable previous index/);
  });

  it("wants exactly one source", () => {
    expect(run("--out", out).status).toBe(2);
    expect(run("--fetch", "--feed", FIXTURE_PATH, "--out", out).status).toBe(2);
  });

  it("fails, and writes nothing, when asked to fetch and the network says no", () => {
    // Port 9 on localhost: nothing listens there. The tool goes through the server's own downloader, retries included.
    const result = spawnSync(process.execPath, ["tools/run.mjs", "tools/build-data.ts", "--fetch", "--out", join(dir, "unreachable")], {
      cwd: web,
      encoding: "utf8",
      env: { ...process.env, MAKE_THE_FERRY_TEST_FEED_URL: "http://127.0.0.1:9/feed.zip" },
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/^Data build failed: Could not refresh the schedule feed: /);
    expect(() => readdirSync(join(dir, "unreachable"))).toThrow();
  });
});

describe("keep-data", () => {
  // A stand-in for the live site: serves whatever is in `served` under /site/.
  let served = "";
  let fail: string | undefined;
  const server = createServer((request, response) => {
    const path = (request.url ?? "").replace(/^\/site\//, "").split("?")[0] ?? "";
    const file = join(served, path);
    if (!request.url?.startsWith("/site/") || path === fail || !existsSync(file)) {
      response.writeHead(404).end("no");
      return;
    }
    response.writeHead(200, { "content-type": "application/json" }).end(readFileSync(file));
  });
  const keep = (...args: string[]) =>
    new Promise<{ status: number | null; stdout: string; stderr: string }>((done) => {
      const child = spawn(process.execPath, ["tools/run.mjs", "tools/keep-data.ts", ...args], { cwd: web });
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (chunk) => (stdout += chunk));
      child.stderr.on("data", (chunk) => (stderr += chunk));
      child.on("close", (status) => done({ status, stdout, stderr }));
    });
  const from = () => `http://127.0.0.1:${(server.address() as { port: number }).port}/site/`;

  it("copies the live schedule byte for byte, build time included", async () => {
    await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
    served = join(dir, "live");
    expect(run("--feed", FIXTURE_PATH, "--out", join(served, "data"), "--now", "2026-12-20T19:00:00Z").status).toBe(0);
    const out = join(dir, "kept");
    const result = await keep("--from", from(), "--out", out);
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(/built 2026-12-20T19:00:00.000Z, 9 files\./);
    for (const name of listing(out).filter((n) => n !== "r")) {
      expect(readFileSync(join(out, name)).equals(readFileSync(join(served, "data", name))), name).toBe(true);
    }
  });

  it("fails and writes nothing when one route file is missing", async () => {
    const index = JSON.parse(readFileSync(join(served, "data", "index.json"), "utf8"));
    fail = `data/${index.routes[3].file}`;
    const out = join(dir, "kept-partial");
    const result = await keep("--from", from(), "--out", out);
    fail = undefined;
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/^Could not keep the live data: .* answered HTTP 404/);
    expect(existsSync(out)).toBe(false);
  });

  it("fails and writes nothing when there is no live site", async () => {
    const out = join(dir, "kept-none");
    const result = await keep("--from", from().replace("/site/", "/elsewhere/"), "--out", out);
    expect(result.status).toBe(1);
    expect(existsSync(out)).toBe(false);
    await new Promise((closed) => server.close(closed));
  });
});
