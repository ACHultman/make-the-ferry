/**
 * The data build. Download the feed (or read a zip), parse it with the
 * server's parser, write the site's files, check them against the feed.
 *
 *   build-data --fetch --out site/data [--previous old/index.json] [--summary file.md]
 *   build-data --feed feed.zip --out site/data [--now 2026-12-24T20:00:00Z]
 *
 * Exits non-zero and writes nothing if the feed cannot be had, does not
 * parse, looks implausible next to --previous, or does not survive the round
 * trip. The workflow keeps the last good data when that happens.
 */
import { appendFileSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { DEFAULT_FEED_URL, FeedSource } from "../../src/source.js";
import { compactDate, localDateOf } from "../../src/time.js";
import { parseIndex } from "../src/core/snapshot.js";
import { buildData, plausible, verifyData } from "./data.js";

function option(name: string): string | undefined {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? undefined : process.argv[at + 1];
}

async function main(): Promise<void> {
  const out = option("out");
  const feedPath = option("feed");
  const fetching = process.argv.includes("--fetch");
  if (!out || (feedPath === undefined) === !fetching) {
    console.error("usage: build-data (--fetch | --feed <zip>) --out <dir> [--previous <index.json>] [--now <iso>] [--summary <file>]");
    process.exitCode = 2;
    return;
  }
  const nowText = option("now");
  const now = nowText ? new Date(nowText) : new Date();
  if (Number.isNaN(now.getTime())) throw new Error(`--now ${nowText} is not a date.`);

  // The server's own downloader: its User-Agent, its timeout, three attempts,
  // the size cap. No cache directory, so this is one plain GET per build.
  // MAKE_THE_FERRY_DATA_FEED_URL is for rehearsing a failure: a test points it at a port nothing
  // listens on, and site.yml takes one from a manual run. Unset or empty means the real feed.
  const url = process.env["MAKE_THE_FERRY_DATA_FEED_URL"] || DEFAULT_FEED_URL;
  const source = new FeedSource(
    fetching ? { url, cacheDir: null, now: () => now } : { localPath: resolve(feedPath ?? ""), cacheDir: null, now: () => now },
  );
  const { feed, stamp } = await source.get();
  if (stamp.stale) throw new Error(stamp.staleReason ?? "The feed could not be refreshed.");

  const data = buildData(feed, { builtAt: now, url: DEFAULT_FEED_URL, lastModified: stamp.lastModified });

  const previousPath = option("previous");
  let previous;
  try {
    previous = previousPath ? parseIndex(JSON.parse(readFileSync(previousPath, "utf8"))) : undefined;
  } catch {
    console.error(`No usable previous index at ${previousPath}. Carrying on without the comparison.`);
  }
  const objection = plausible(data.index, previous, compactDate(localDateOf(now)));
  if (objection) throw new Error(objection);

  const checked = verifyData(feed, data.files);

  // Write beside the target and swap, so a failure part way leaves the old directory alone.
  const target = resolve(out);
  const staging = `${target}.next`;
  rmSync(staging, { recursive: true, force: true });
  for (const [name, text] of data.files) {
    mkdirSync(dirname(join(staging, name)), { recursive: true });
    writeFileSync(join(staging, name), text);
  }
  rmSync(target, { recursive: true, force: true });
  renameSync(staging, target);

  const bytes = [...data.files.values()].reduce((sum, text) => sum + Buffer.byteLength(text), 0);
  const lines = [
    `Feed version ${JSON.stringify(data.index.source.feedVersion)}, covering ${data.index.source.validFrom} to ${data.index.source.validTo}.`,
    `Build ${data.index.build}${previous ? (previous.build === data.index.build ? ", same schedule as the site had" : `, replacing ${previous.build}`) : ""}.`,
    `${data.index.routes.length} routes, ${data.index.terminals.length} terminals, ${data.files.size} files, ${bytes} bytes.`,
    `Checked against the feed: ${checked.pairs} terminal pairs over ${checked.days} days, ${checked.sailings} sailings, no differences.`,
  ];
  console.log(lines.join("\n"));
  const summary = option("summary");
  if (summary) appendFileSync(summary, `### Schedule data\n\n${lines.map((l) => `- ${l}`).join("\n")}\n`);
}

main().catch((error: unknown) => {
  console.error(`Data build failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
