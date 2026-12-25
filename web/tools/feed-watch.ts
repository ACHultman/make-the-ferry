/**
 * Run the watch (tools/watch.ts) over the schedule the site is about to serve.
 *
 *   feed-watch --index site/data/index.json [--now 2027-03-20T12:00:00Z] [--output "$GITHUB_OUTPUT"]
 *
 * Prints what it found. With --output, appends problem= and unchecked= lines
 * for the workflow, each one line of plain characters. It always exits 0 when
 * it could read the index: turning the run red is the report job's decision.
 */
import { appendFileSync, readFileSync } from "node:fs";
import { localDateOf } from "../../src/time.js";
import { parseIndex } from "../src/core/snapshot.js";
import { watchFeed } from "./watch.js";

function option(name: string): string | undefined {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? undefined : process.argv[at + 1];
}

const indexPath = option("index");
if (!indexPath) {
  console.error("usage: feed-watch --index <index.json> [--now <iso>] [--output <file>]");
  process.exit(2);
}
const nowText = option("now");
const now = nowText ? new Date(nowText) : new Date();
if (Number.isNaN(now.getTime())) {
  console.error(`--now ${nowText} is not a date.`);
  process.exit(2);
}

try {
  const { source } = parseIndex(JSON.parse(readFileSync(indexPath, "utf8")));
  const watch = watchFeed(source, localDateOf(now));
  const problem = [watch.lapse, watch.boundary].filter(Boolean).join(" ");
  // These end up in an issue body by way of a workflow output: one line, nothing a shell or Markdown would act on.
  const plain = (text: string): string => text.replace(/[^A-Za-z0-9 .,:;()'"/_-]/g, "");
  console.log(problem ? `Feed watch: ${problem}` : "Feed watch: the feed's dates are fine.");
  console.log(watch.unchecked ? `Accuracy record: ${watch.unchecked}` : "Accuracy record: it describes this feed.");
  const output = option("output");
  if (output) appendFileSync(output, `problem=${plain(problem)}\nunchecked=${plain(watch.unchecked ?? "")}\n`);
} catch (error) {
  console.error(`Feed watch failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
