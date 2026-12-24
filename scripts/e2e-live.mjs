#!/usr/bin/env node
// End-to-end against the live feed: spawn the built server, talk to it over
// stdio with the SDK client, print what comes back. One download at most; the
// server caches it. Not run in CI.
//   npm run build && npm run e2e:live
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const env = { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "" };
for (const key of ["MAKE_THE_FERRY_CACHE_DIR", "XDG_CACHE_HOME"]) {
  if (process.env[key]) env[key] = process.env[key];
}

const client = new Client({ name: "e2e-live", version: "0" });
await client.connect(
  new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL("../dist/index.js", import.meta.url))],
    env,
  }),
);

const server = client.getServerVersion();
const { tools } = await client.listTools();
console.log(`connected: ${server?.name} ${server?.version}`);
console.log(`tools: ${tools.map((t) => t.name).join(", ")}\n`);

const calls = [
  ["list_terminals", { query: "nanaimo" }],
  ["next_sailings", { from: "tsawwassen", to: "swartz bay", limit: 4 }],
  ["leave_by", { from: "tsawwassen", to: "swartz bay", drive_minutes: 40, has_booking: true }],
  ["leave_by", { from: "horseshoe bay", to: "langdale", drive_minutes: 25 }],
  ["next_sailings", { from: "nanaimo", to: "vancouver" }],
];

let failed = false;
for (const [name, args] of calls) {
  const result = await client.callTool({ name, arguments: args });
  console.log(`> ${name} ${JSON.stringify(args)}${result.isError ? "  [isError]" : ""}`);
  console.log(result.content.map((c) => c.text).join("\n"));
  if (result.structuredContent?.source) {
    const { url, feed_version, downloaded_at, last_checked_at, stale } = result.structuredContent.source;
    console.log(`  structuredContent.source: ${JSON.stringify({ url, feed_version, downloaded_at, last_checked_at, stale })}`);
  }
  console.log();
  // The last call is meant to be refused; the rest are meant to work.
  if (Boolean(result.isError) !== (name === "next_sailings" && args.from === "nanaimo")) failed = true;
}

await client.close();
process.exit(failed ? 1 : 0);
