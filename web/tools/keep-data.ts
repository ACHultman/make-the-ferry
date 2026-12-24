/**
 * The fallback for a failed data build: copy the schedule the live site is
 * serving, byte for byte, into the new site.
 *
 *   keep-data --from https://achultman.github.io/make-the-ferry/ --out site/data
 *
 * The index is not touched, so its build time stays the time of the last good
 * build and the page's own staleness warning starts counting from there.
 * Exits non-zero, having written nothing, if the live data is missing or does
 * not read back as a schedule.
 */
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { USER_AGENT } from "../../src/source.js";
import { type RouteFile, fromSnapshot, parseIndex } from "../src/core/snapshot.js";

function option(name: string): string | undefined {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? undefined : process.argv[at + 1];
}

async function text(url: string): Promise<string> {
  const response = await fetch(url, { headers: { "User-Agent": USER_AGENT }, cache: "no-store", signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`${url} answered HTTP ${response.status}`);
  return response.text();
}

async function main(): Promise<void> {
  const from = option("from");
  const out = option("out");
  if (!from || !out) {
    console.error("usage: keep-data --from <site url> --out <dir>");
    process.exitCode = 2;
    return;
  }
  const base = new URL("data/", from.endsWith("/") ? from : `${from}/`);
  const files = new Map<string, string>();
  files.set("index.json", await text(new URL("index.json", base).href));
  const index = parseIndex(JSON.parse(files.get("index.json") ?? "null"));
  for (const route of index.routes) files.set(route.file, await text(new URL(route.file, base).href));
  // It has to read back as a schedule, or it is not worth keeping.
  fromSnapshot(index, index.routes.map((route) => JSON.parse(files.get(route.file) ?? "null") as RouteFile));

  const target = resolve(out);
  const staging = `${target}.next`;
  rmSync(staging, { recursive: true, force: true });
  for (const [name, body] of files) {
    mkdirSync(dirname(join(staging, name)), { recursive: true });
    writeFileSync(join(staging, name), body);
  }
  rmSync(target, { recursive: true, force: true });
  renameSync(staging, target);
  console.log(`Kept the live site's schedule: build ${index.build}, built ${index.builtAt}, ${files.size} files.`);
}

main().catch((error: unknown) => {
  console.error(`Could not keep the live data: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
