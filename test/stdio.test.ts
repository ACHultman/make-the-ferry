/**
 * The built binary, spoken to over real stdio, reading the recorded feed from
 * disk. No network: MAKE_THE_FERRY_FEED_PATH keeps the server off it.
 * test/build.ts has compiled dist/ before any of this runs, so nothing here
 * skips itself when dist/ is missing.
 */
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { isAbsolute } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ERAS, FIXTURE_PATH } from "./helpers.js";

const BIN = fileURLToPath(new URL("../dist/index.js", import.meta.url));
const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };

// The child gets the parent's environment: Windows will not start a process without most of it.
const env = (extra: Record<string, string> = {}): Record<string, string> => ({
  ...(process.env as Record<string, string>),
  MAKE_THE_FERRY_FEED_PATH: FIXTURE_PATH,
  TZ: "Asia/Tokyo",
  ...extra,
});

describe.each(ERAS)("the built server over stdio, $era", ({ mode, negotiated }) => {
  let client: Client;

  beforeAll(async () => {
    client = new Client({ name: "stdio-test", version: "0" }, { versionNegotiation: { mode } });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [BIN], env: env(), stderr: "ignore" }));
  });
  afterAll(() => client.close());

  it("negotiates the era it was asked for and introduces itself", () => {
    expect(client.getNegotiatedProtocolVersion()).toBe(negotiated);
    expect(client.getServerVersion()).toMatchObject({ name: "make-the-ferry", version });
  });

  it("lists its tools", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(["leave_by", "list_terminals", "next_sailings"]);
  });

  it("answers a dated question the same way on a machine set to Tokyo time", async () => {
    const result = await client.callTool({
      name: "next_sailings",
      arguments: { from: "tsawwassen", to: "swartz bay", date: "2027-01-07", after: "14:30", limit: 2 },
    });
    expect(result.isError).not.toBe(true);
    const data = result.structuredContent as { expected_sailings: { departs_at: string }[]; source: { url: string } };
    expect(data.expected_sailings.map((s) => s.departs_at)).toEqual(["2027-01-07T15:00:00-07:00", "2027-01-07T17:00:00-07:00"]);
    expect(data.source.url).toBe(pathToFileURL(FIXTURE_PATH).href);
  });

  it("returns an isError result, not a protocol error, for a bad terminal", async () => {
    const result = await client.callTool({ name: "leave_by", arguments: { from: "narnia", to: "swartz bay", drive_minutes: 10 } });
    expect(result.isError).toBe(true);
  });
});

describe("configuration that cannot be used", () => {
  const start = (extra: Record<string, string>) => spawnSync(process.execPath, [BIN], { encoding: "utf8", env: env(extra), input: "" });

  it.each([
    ["MAKE_THE_FERRY_CACHE_DIR", "relcache", /MAKE_THE_FERRY_CACHE_DIR is "relcache"\. It has to be an absolute path, or start with ~\/\./],
    ["MAKE_THE_FERRY_FEED_PATH", "feed.zip", /MAKE_THE_FERRY_FEED_PATH is "feed.zip"\. It has to be an absolute path, or start with ~\/\./],
    ["MAKE_THE_FERRY_FEED_URL", "feed.zip", /MAKE_THE_FERRY_FEED_URL is "feed.zip"\. It has to be an http:\/\/ or https:\/\/ URL/],
  ])("%s=%s stops the server at startup, in words, with nothing on stdout", (name, value, message) => {
    const result = start({ [name]: value });
    expect(result.stderr).toMatch(message);
    expect(result).toMatchObject({ status: 1, stdout: "" });
    expect(result.stderr).not.toMatch(/\n\s+at /);
  });

  it("starts with a relative XDG_CACHE_HOME, and says on stderr that the cache is somewhere absolute", () => {
    const result = start({ XDG_CACHE_HOME: "relcache", MAKE_THE_FERRY_FEED_PATH: "" });
    expect(result.status).toBe(0);
    const where = /cache in (.+)$/m.exec(result.stderr)?.[1] ?? "";
    expect(isAbsolute(where), result.stderr).toBe(true);
    expect(where).not.toContain("relcache");
  });
});

describe("the process", () => {
  // Not on Windows: a signal sent from Node there kills the process outright, with no handler run.
  it.skipIf(process.platform === "win32").each(["SIGINT", "SIGTERM"] as const)("closes cleanly and exits 0 on %s", async (signal) => {
    const child = spawn(process.execPath, [BIN], { env: env(), stdio: ["pipe", "pipe", "pipe"] });
    await once(child.stderr, "data");
    child.kill(signal);
    const [code, killedBy] = (await once(child, "exit")) as [number | null, string | null];
    expect({ code, killedBy }).toEqual({ code: 0, killedBy: null });
  });

  it("writes only protocol messages to stdout, and exits when stdin closes", async () => {
    const child = spawn(process.execPath, [BIN], { env: env(), stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));

    const request = {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "raw", version: "0" } },
    };
    child.stdin.write(`${JSON.stringify(request)}\n`);
    await once(child.stdout, "data");
    // Closing stdin is the transport's shutdown signal. No kill, no timeout.
    child.stdin.end();
    const [code] = (await once(child, "exit")) as [number | null];

    expect(code).toBe(0);
    const lines = stdout.split("\n").filter(Boolean);
    expect(lines.length).toBeGreaterThan(0);
    for (const text of lines) expect(JSON.parse(text)).toMatchObject({ jsonrpc: "2.0" });
    expect(stderr).toContain(`make-the-ferry ${version} on stdio`);
  });
});
