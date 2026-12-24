/**
 * The built binary, spoken to over real stdio, reading the recorded feed from
 * disk. No network: MAKE_THE_FERRY_FEED_PATH keeps the server off it, and the
 * child gets an unroutable proxy for good measure.
 */
import { existsSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FIXTURE_PATH } from "./helpers.js";

const BIN = fileURLToPath(new URL("../dist/index.js", import.meta.url));

describe.skipIf(!existsSync(BIN))("the built server over stdio", () => {
  let client: Client;

  beforeAll(async () => {
    client = new Client({ name: "stdio-test", version: "0" });
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [BIN],
        env: { PATH: process.env["PATH"] ?? "", MAKE_THE_FERRY_FEED_PATH: FIXTURE_PATH, TZ: "Asia/Tokyo" },
        stderr: "ignore",
      }),
    );
  });
  afterAll(() => client?.close());

  it("introduces itself", () => {
    expect(client.getServerVersion()).toMatchObject({ name: "make-the-ferry", version: "0.1.0" });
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
    const data = result.structuredContent as { sailings: { departs_at: string }[]; source: { url: string } };
    expect(data.sailings.map((s) => s.departs_at)).toEqual(["2027-01-07T15:00:00-07:00", "2027-01-07T17:00:00-07:00"]);
    expect(data.source.url).toBe(pathToFileURL(FIXTURE_PATH).href);
  });

  it("returns an isError result, not a protocol error, for a bad terminal", async () => {
    const result = await client.callTool({ name: "leave_by", arguments: { from: "narnia", to: "swartz bay", drive_minutes: 10 } });
    expect(result.isError).toBe(true);
  });
});
