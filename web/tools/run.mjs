#!/usr/bin/env node
// Run one of the TypeScript tools in this directory: bundle it with esbuild, then run the bundle.
//   node tools/run.mjs tools/build-data.ts --fetch --out site/data
// The tools import ../src, which is written with ".js" specifiers for tsc, so
// Node cannot run them unbundled.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const [entry, ...args] = process.argv.slice(2);
if (!entry) {
  console.error("usage: run.mjs <tool.ts> [args...]");
  process.exit(2);
}
const here = dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "make-the-ferry-tool-"));
const outfile = join(dir, "tool.mjs");
try {
  await build({
    entryPoints: [resolve(entry)],
    outfile,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    logLevel: "warning",
    absWorkingDir: resolve(here, ".."),
    // fflate ships CommonJS too; this keeps `require` available to anything bundled that wants it.
    banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  });
  const result = spawnSync(process.execPath, [outfile, ...args], { stdio: "inherit" });
  process.exitCode = result.status ?? 1;
} finally {
  rmSync(dir, { recursive: true, force: true });
}
