import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { ACCURACY } from "../../src/accuracy.js";
import { parseDate } from "../../src/time.js";
import { FIXTURE_PATH } from "../../test/helpers.js";
import { watchFeed } from "../tools/watch.js";

const d = (text: string) => parseDate(text)!;
const RECORDED = { feedVersion: ACCURACY.feedVersion, validFrom: "20261126", validTo: "20270331" };
const NEXT = { feedVersion: "UTC: 12-Mar-2027 17:00", validFrom: "20270401", validTo: "20270630" };

describe("the watch on the feed", () => {
  it("has nothing to say in the middle of a timetable that was compared", () => {
    expect(watchFeed(RECORDED, d("2026-12-24"))).toEqual({ lapse: undefined, boundary: undefined, unchecked: undefined });
    expect(watchFeed(RECORDED, d("2027-03-16"))).toEqual({ lapse: undefined, boundary: undefined, unchecked: undefined });
  });

  it("objects fourteen days before the feed's last day, and keeps objecting", () => {
    expect(watchFeed(RECORDED, d("2027-03-16")).lapse).toBeUndefined();
    expect(watchFeed(RECORDED, d("2027-03-17")).lapse).toBe(
      "The feed's last day is 2027-03-31, in 14 days, and no feed that goes further has been published. After that day the page shows no times at all.",
    );
    expect(watchFeed(RECORDED, d("2027-03-30")).lapse).toContain("in 1 day,");
    expect(watchFeed(RECORDED, d("2027-03-31")).lapse).toContain("today");
    expect(watchFeed(RECORDED, d("2027-04-03")).lapse).toContain("3 days ago");
  });

  it("objects when the operator's next timetable is close and the feed has not changed", () => {
    expect(watchFeed(RECORDED, d("2027-03-17")).boundary).toBeUndefined();
    expect(watchFeed(RECORDED, d("2027-03-18")).boundary).toBe(
      `BC Ferries' next timetable starts on 2027-04-01, in 14 days. The feed has not changed: it is still version "UTC: 26-Nov-2026 18:27", the one compared on 2026-12-24.`,
    );
    expect(watchFeed(RECORDED, d("2027-04-02")).boundary).toContain("1 day ago");
  });

  it("objects to a new version that still stops short of the next timetable", () => {
    const patched = { ...RECORDED, feedVersion: "UTC: 20-Mar-2027 09:00" };
    expect(watchFeed(patched, d("2027-03-25")).boundary).toBe(
      `BC Ferries' next timetable starts on 2027-04-01, in 7 days. The feed is version "UTC: 20-Mar-2027 09:00" and ends on 2027-03-31, before that timetable starts.`,
    );
  });

  it("is satisfied by a new feed that covers the next timetable, and then asks for it to be compared", () => {
    const watch = watchFeed({ ...NEXT, validFrom: "20270315" }, d("2027-03-25"));
    expect(watch.lapse).toBeUndefined();
    expect(watch.boundary).toBeUndefined();
    expect(watch.unchecked).toBe(
      `The site is serving feed version "UTC: 12-Mar-2027 17:00". The accuracy record in src/accuracy.ts describes "UTC: 26-Nov-2026 18:27", compared on 2026-12-24. ` +
        "The page and the server now say that nobody has checked this one.",
    );
  });

  it("says the record has run out when the same feed is still being served after its timetable", () => {
    expect(watchFeed(RECORDED, d("2027-03-31")).unchecked).toBeUndefined();
    expect(watchFeed(RECORDED, d("2027-04-01")).unchecked).toContain("covers the timetable to 2027-03-31, and that has ended");
  });

  it("does not fall over on a feed that states no dates", () => {
    expect(watchFeed({ feedVersion: ACCURACY.feedVersion, validFrom: "", validTo: "" }, d("2026-12-24"))).toEqual({ lapse: undefined, boundary: undefined, unchecked: undefined });
  });
});

describe("feed-watch, as the workflow runs it", () => {
  const web = fileURLToPath(new URL("..", import.meta.url));
  const dir = mkdtempSync(join(tmpdir(), "mtf-watch-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const run = (...args: string[]) => spawnSync(process.execPath, ["tools/run.mjs", ...args], { cwd: web, encoding: "utf8" });
  const built = join(dir, "data");
  const build = run("tools/build-data.ts", "--feed", FIXTURE_PATH, "--out", built, "--now", "2027-01-14T19:00:00Z");

  it("writes two empty outputs when there is nothing to report", () => {
    expect(build.status, build.stderr).toBe(0);
    const output = join(dir, "quiet.txt");
    writeFileSync(output, "");
    const result = run("tools/feed-watch.ts", "--index", join(built, "index.json"), "--now", "2027-01-14T20:00:00Z", "--output", output);
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toBe("Feed watch: the feed's dates are fine.\nAccuracy record: it describes this feed.\n");
    expect(readFileSync(output, "utf8")).toBe("problem=\nunchecked=\n");
  });

  it("writes one plain line for each problem", () => {
    const output = join(dir, "loud.txt");
    writeFileSync(output, "");
    const result = run("tools/feed-watch.ts", "--index", join(built, "index.json"), "--now", "2027-04-02T20:00:00Z", "--output", output);
    expect(result.status, result.stderr).toBe(0);
    const lines = readFileSync(output, "utf8").split("\n");
    expect(lines).toHaveLength(3);
    expect(lines[0]).toMatch(/^problem=The feed's last day is 2027-03-31, 2 days ago, .* BC Ferries' next timetable starts on 2027-04-01, 1 day ago\./);
    expect(lines[1]).toMatch(/^unchecked=The accuracy record in src\/accuracy\.ts covers the timetable to 2027-03-31/);
    expect(lines.join("")).not.toMatch(/[`$<>\\]/);
  });

  it("fails when there is no index to read", () => {
    const result = run("tools/feed-watch.ts", "--index", join(dir, "nothing.json"));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Feed watch failed");
  });
});
