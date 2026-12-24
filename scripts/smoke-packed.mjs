#!/usr/bin/env node
// Pack the project the way npm would publish it, install the tarball somewhere
// clean, and use what got installed: --version through the bin shim, then a
// real session with the SDK client in both protocol eras. This is the test
// that notices a file missing from "files" in package.json. Offline: the
// server reads the recorded feed. In Node rather than bash so it also runs on
// Windows.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const root = fileURLToPath(new URL("..", import.meta.url));
const windows = process.platform === "win32";
// npm and the bin shims are .cmd files on Windows, which need a shell to start.
const run = (command, args, options = {}) => execFileSync(command, args, { encoding: "utf8", shell: windows, ...options });
const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));

const work = mkdtempSync(join(tmpdir(), "make-the-ferry-smoke-"));
try {
  const tarball = run("npm", ["pack", "--silent", "--pack-destination", work], { cwd: root }).trim().split(/\r?\n/).at(-1);
  writeFileSync(join(work, "package.json"), JSON.stringify({ name: "smoke", private: true }));
  run("npm", ["install", "--silent", "--no-audit", "--no-fund", `./${tarball}`], { cwd: work });

  const bin = join(work, "node_modules", ".bin", windows ? "make-the-ferry.cmd" : "make-the-ferry");
  const reported = run(windows ? `"${bin}"` : bin, ["--version"]).trim();
  if (reported !== version) throw new Error(`--version said ${JSON.stringify(reported)}, package.json says ${version}`);

  const entry = join(work, "node_modules", "make-the-ferry", "dist", "index.js");
  const env = { ...process.env, MAKE_THE_FERRY_FEED_PATH: join(root, "test", "fixtures", "feed-2026-11-26.zip") };
  for (const [mode, expected] of [[{ pin: "2026-07-28" }, "2026-07-28"], ["legacy", "2025-11-25"]]) {
    const client = new Client({ name: "smoke", version: "0" }, { versionNegotiation: { mode } });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [entry], env, stderr: "ignore" }));
    try {
      assert.equal(client.getNegotiatedProtocolVersion(), expected);
      assert.deepEqual(client.getServerVersion(), { name: "make-the-ferry", version });
      const found = await client.callTool({ name: "list_terminals", arguments: { query: "nanaimo" } });
      assert.notEqual(found.isError, true, JSON.stringify(found.content));
      assert.equal(found.structuredContent.terminals.length, 2);
      const refused = await client.callTool({ name: "list_terminals", arguments: { qeury: "nanaimo" } });
      assert.equal(refused.isError, true, "a misspelled parameter should be refused");
      console.log(`ok: ${expected} session against the installed package`);
    } finally {
      await client.close();
    }
  }
  console.log(`ok: ${tarball} installs, reports ${reported}, and serves both protocol eras`);
} finally {
  rmSync(work, { recursive: true, force: true, maxRetries: 3 });
}
