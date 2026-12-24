/**
 * Build the copies of the site the tests serve, once, into .e2e/:
 *
 *   a       the app, with the recorded feed, built 12:00 Pacific on 14 Jan 2027
 *   b       a later build of the app (different bytes), and a later schedule in
 *           which every 14:00 has moved to 14:20
 *   dst-*   the app with the invented feed, which covers 2025 to 2027 and so
 *           includes the days Vancouver's clocks changed
 *   future  "a", but its index claims a data format this app cannot read
 */
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { SYNTHETIC, zipOf } from "../../test/helpers.js";

const web = join(dirname(fileURLToPath(import.meta.url)), "..");
export const E2E = join(web, ".e2e");
const node = (...args: string[]): void => void execFileSync(process.execPath, args, { cwd: web, stdio: ["ignore", "ignore", "inherit"] });

export default function setup(): void {
  rmSync(E2E, { recursive: true, force: true });
  mkdirSync(join(E2E, "feeds"), { recursive: true });
  const recorded = join(web, "..", "test", "fixtures", "feed-2026-11-26.zip");

  const files = unzipSync(readFileSync(recorded));
  files["stop_times.txt"] = strToU8(strFromU8(files["stop_times.txt"]!).replaceAll("14:00:00", "14:20:00"));
  files["feed_info.txt"] = strToU8(strFromU8(files["feed_info.txt"]!).replace("UTC: 26-Nov-2026 18:27", "UTC: 24-Dec-2026 20:30"));
  writeFileSync(join(E2E, "feeds", "moved.zip"), zipSync(files));
  writeFileSync(join(E2E, "feeds", "invented.zip"), zipOf(SYNTHETIC));

  const build = (name: string, label: string, feed: string, now: string): void => {
    node("tools/build-site.mjs", "--out", join(E2E, name), "--label", label);
    node("tools/run.mjs", "tools/build-data.ts", "--feed", feed, "--out", join(E2E, name, "data"), "--now", now);
  };
  build("a", "a", recorded, "2027-01-14T19:00:00Z");
  build("b", "b", join(E2E, "feeds", "moved.zip"), "2027-01-14T21:00:00Z");
  // One build of the invented schedule the day before each clock change, so none of them is stale on the day.
  for (const [name, now] of [["dst-2025-03", "2025-03-08T19:00:00Z"], ["dst-2025-11", "2025-11-01T19:00:00Z"], ["dst-2026-11", "2026-10-31T19:00:00Z"]] as const) {
    build(name, "dst", join(E2E, "feeds", "invented.zip"), now);
  }

  // The recorded feed again, built on Christmas Eve 2026, when the real one was wrong about Tsawwassen.
  build("holiday", "a", recorded, "2026-12-24T19:00:00Z");

  cpSync(join(E2E, "a"), join(E2E, "future"), { recursive: true });
  const index = JSON.parse(readFileSync(join(E2E, "future", "data", "index.json"), "utf8"));
  writeFileSync(join(E2E, "future", "data", "index.json"), JSON.stringify({ ...index, format: 2 }));
}
