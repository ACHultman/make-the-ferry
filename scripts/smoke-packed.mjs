#!/usr/bin/env node
// Pack the project the way npm would publish it, install the tarball somewhere
// clean, and check the installed binary runs: --version through the bin shim,
// then an MCP initialize over stdio. Offline: the server reads the recorded
// feed. In Node rather than bash so it also runs on Windows.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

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

  const request = { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "smoke", version: "0" } } };
  const child = spawnSync(process.execPath, [join(work, "node_modules", "make-the-ferry", "dist", "index.js")], {
    input: `${JSON.stringify(request)}\n`,
    encoding: "utf8",
    timeout: 20_000,
    env: { ...process.env, MAKE_THE_FERRY_FEED_PATH: join(root, "test", "fixtures", "feed-2026-11-26.zip") },
  });
  const reply = JSON.parse(child.stdout.split("\n")[0] || "null");
  const info = reply?.result?.serverInfo;
  if (info?.name !== "make-the-ferry" || info?.version !== version) {
    throw new Error(`no serverInfo for ${version} in the reply: ${child.stdout || child.stderr}`);
  }
  console.log(`ok: ${tarball} installs, reports ${reported}, and answers initialize`);
} finally {
  rmSync(work, { recursive: true, force: true, maxRetries: 3 });
}
