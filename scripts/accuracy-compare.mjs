#!/usr/bin/env node
// Compare a GTFS feed with BC Ferries' own tables, transcribed by a person.
//
//   npm run build
//   node scripts/accuracy-compare.mjs <feed.zip> docs/accuracy/operator-tables-2026-12-24.txt
//
// It asks this project's own findSailings what sails, so it measures what the
// server and the web app would say, and prints Markdown: a sample of dates,
// then every day of every table. docs/accuracy.md is this output with prose
// around it. Nothing here touches the network.
import { readFileSync } from "node:fs";
import { findSailings, parseFeed } from "../dist/gtfs.js";
import * as time from "../dist/time.js";
import { compare, parseTables } from "./lib/operator-tables.mjs";

const [feedPath, tablesPath] = process.argv.slice(2);
if (!feedPath || !tablesPath) {
  console.error("usage: accuracy-compare.mjs <feed.zip> <operator-tables.txt>");
  process.exit(2);
}

const api = { ...time, findSailings };
const feed = parseFeed(new Uint8Array(readFileSync(feedPath)));
const result = compare(feed, parseTables(readFileSync(tablesPath, "utf8"), api), api);
const name = (id) => feed.terminals.get(id)?.name ?? id;
const list = (times) => times.join(" ");
const iso = (compact) => `${compact.slice(0, 4)}-${compact.slice(4, 6)}-${compact.slice(6)}`;

console.log(`Feed version ${JSON.stringify(feed.info.version)}, covering ${iso(feed.info.validFrom)} to ${iso(feed.info.validTo)}.\n`);
console.log("### Sample dates\n");
console.log("| Route and direction | Date | Kind of date | In feed | Published | Difference |");
console.log("| --- | --- | --- | --- | --- | --- |");
let matched = 0;
for (const row of result.samples) {
  const same = row.extra.length === 0 && row.missing.length === 0;
  if (same) matched++;
  const words = same
    ? "same"
    : [row.extra.length ? `feed has, operator does not: ${list(row.extra)}` : "", row.missing.length ? `operator has, feed lacks: ${list(row.missing)}` : ""]
        .filter(Boolean)
        .join("; ");
  console.log(`| ${name(row.from)} to ${name(row.to)} | ${time.formatDay(row.date)} ${row.date.year} | ${row.label} | ${row.fed.length} | ${row.pub.length} | ${words} |`);
}
console.log(`\n${matched} of ${result.samples.length} route-dates are the same.\n`);

console.log("### Every day of every table read\n");
console.log("| Operator page | Period | Direction | Days compared | The same | Days that differ |");
console.log("| --- | --- | --- | --- | --- | --- |");
for (const row of result.periods) {
  const wrong = row.wrong.map((d) => d.slice(5));
  const shown = wrong.length > 10 ? `${wrong.slice(0, 10).join(", ")} and ${wrong.length - 10} more` : wrong.join(", ") || "none";
  console.log(`| ${row.code} | ${iso(row.start)} to ${iso(row.end)} | ${name(row.from)} to ${name(row.to)} | ${row.days} | ${row.days - row.wrong.length} | ${shown} |`);
}

console.log("\n### Per route\n");
console.log("| Operator page | Direction-days compared | The same |");
console.log("| --- | --- | --- |");
for (const [code, total] of result.routes) console.log(`| ${code} | ${total.days} | ${total.matched} |`);
