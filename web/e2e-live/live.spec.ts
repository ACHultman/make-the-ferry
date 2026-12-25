/**
 * The deployed site against what it should be saying right now.
 *
 * The expectation is worked out here, in Node, at the moment of the test: from
 * the site's own data files by default, or, with FEED_ZIP set to a GTFS zip,
 * from that zip through the MCP server's parser. Then the page has to agree.
 */
import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { type Page, expect, test } from "@playwright/test";
import { type Feed, findSailings, parseFeed } from "../../src/gtfs.js";
import { addDays, formatClock, formatDate, localDateOf, wallTimeToInstant } from "../../src/time.js";
import { STALE_AFTER_MS } from "../src/core/freshness.js";
import { accuracyNote } from "../../src/accuracy.js";
import { holidayWarning } from "../../src/holidays.js";
import { destinationsFrom } from "../../src/schedule.js";
import { type RouteFile, type SnapshotIndex, fromSnapshot, parseIndex } from "../src/core/snapshot.js";
import { answer } from "../src/core/view.js";

const ROUTES = [
  ["vancouver-tsawwassen", "victoria-swartz-bay"],
  ["victoria-swartz-bay", "vancouver-tsawwassen"],
  ["horseshoe-bay-vancouver", "langdale-gibsons"],
  ["horseshoe-bay-vancouver", "departure-bay-nanaimo"],
  ["vancouver-tsawwassen", "duke-point"],
  ["horseshoe-bay-vancouver", "bowen-island-snug-cove"],
  ["victoria-swartz-bay", "fulford-harbour-salt-spring-island"],
] as const;

let index: SnapshotIndex;
let published: Feed;
let reference: Feed;

test.beforeAll(async ({ request }) => {
  const response = await request.get("data/index.json");
  expect(response.status()).toBe(200);
  index = parseIndex(await response.json());
  const files: RouteFile[] = [];
  for (const route of index.routes) files.push((await (await request.get(`data/${route.file}`)).json()) as RouteFile);
  published = fromSnapshot(index, files);
  reference = process.env["FEED_ZIP"] ? parseFeed(readFileSync(process.env["FEED_ZIP"])) : published;
});

async function open(page: Page): Promise<string[]> {
  const problems: string[] = [];
  const origin = new URL(test.info().project.use.baseURL ?? "").origin;
  page.on("pageerror", (error) => problems.push(`page: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error" && !/Refused to apply a stylesheet|Failed to load resource|Load failed|NetworkError|ERR_INTERNET_DISCONNECTED/.test(message.text())) problems.push(`console: ${message.text()}`);
  });
  page.on("request", (request) => {
    if (!request.url().startsWith(origin)) problems.push(`third-party request: ${request.url()}`);
  });
  await page.goto("./");
  await expect(page.locator("#answer-body")).not.toContainText("Loading the schedule");
  await expect(page.locator("#data-status")).not.toContainText("Checking");
  return problems;
}

test("serves a schedule that is fresh, in date, and whole", async ({ request }) => {
  const age = Date.now() - Date.parse(index.builtAt);
  expect(age, `built ${index.builtAt}`).toBeLessThan(STALE_AFTER_MS);
  expect(age).toBeGreaterThan(-60_000);
  const today = formatDate(localDateOf(new Date())).replaceAll("-", "");
  expect(index.source.validFrom <= today && today <= index.source.validTo, `${index.source.validFrom}..${index.source.validTo}`).toBe(true);
  expect(index.routes.length).toBeGreaterThan(15);
  expect(index.source.url).toBe("https://data.trilliumtransit.com/gtfs/bcferries-bc-ca/bcferries-bc-ca.zip");
  // The headers GitHub Pages sends, which the update flow is built around.
  const sw = await request.get("sw.js");
  expect(sw.status()).toBe(200);
  expect(sw.headers()["content-type"]).toContain("javascript");
  expect((await request.get("manifest.webmanifest")).status()).toBe(200);
});

test("says what the schedule says, for today and tomorrow, on seven routes", async ({ page }) => {
  const problems = await open(page);
  const known = ROUTES.filter(([from, to]) => published.terminals.has(from) && published.terminals.has(to));
  expect(known.length, "routes this test knows that the schedule still has").toBeGreaterThanOrEqual(5);
  for (const [from, to] of known) {
    await page.locator("#from").selectOption(from);
    await page.locator("#to").selectOption(to);
    await page.getByLabel("I have a reservation").check();
    await page.locator("#travel").fill("40");

    for (const which of ["Today", "Tomorrow"] as const) {
      await page.getByRole("button", { name: which, exact: true }).click();
      // Worked out afresh on each attempt: a sailing can leave between the sum and the reading.
      await expect(async () => {
        const now = new Date();
        const date = which === "Today" ? localDateOf(now) : addDays(localDateOf(now), 1);
        const start = which === "Today" ? now : wallTimeToInstant(date, 0, 0);
        const end = wallTimeToInstant(addDays(date, 1), 0, 0);
        const want = findSailings(reference, { from: reference.terminals.get(from)!, to: reference.terminals.get(to)!, notBefore: start, limit: 200, horizonDays: 2 })
          .filter((s) => s.departure < end)
          .map((s) => formatClock(s.departure));
        expect(await page.locator("#sailings .sailing-time").allTextContents(), `${from} to ${to}, ${which}`).toEqual(want);
      }).toPass({ timeout: 10_000 });
    }

    // No time to leave until the sailing is confirmed. Then the big number is the app's own code run here.
    await page.getByRole("button", { name: "Today", exact: true }).click();
    const ask = { fromId: from, toId: to, date: undefined, mode: "vehicle" as const, hasBooking: true, travelMinutes: 40, bufferMinutes: 10, cutoffMinutes: undefined, selectedDeparture: undefined };
    const expected = answer(reference, { ...ask, confirmed: [] }, new Date());
    if (expected.kind === "ok" && expected.headline && expected.headline.leaveIn > 2) {
      const departure = expected.headline.departure;
      await expect(page.locator("#answer .kicker"), `${from} to ${to}`).toHaveText("Not confirmed");
      await expect(page.locator("#answer .big"), `${from} to ${to}`).toHaveCount(0);
      await expect(page.locator("#answer")).not.toContainText(/leave by \d\d:\d\d/i);
      // The link next to the answer goes where the record says, and the record is the one for this route.
      const terminals = reference.terminals;
      const routes = destinationsFrom(reference, terminals.get(from)!).get(to)?.routes ?? [];
      const note = accuracyNote(from, to, routes, index.source.feedVersion, localDateOf(new Date()));
      await expect(page.locator("#check-link")).toHaveAttribute("href", note.link.url);
      await expect(page.locator("#record")).toContainText(note.finding);
      const holiday = holidayWarning([localDateOf(new Date()), localDateOf(departure)]);
      await expect(page.locator("#answer .warning-title"), `${from} to ${to}`).toHaveText(holiday ? [holiday.title] : []);

      await page.locator("#confirm").click();
      const confirmed = answer(reference, { ...ask, confirmed: [departure.getTime()] }, new Date());
      if (confirmed.kind === "ok" && confirmed.headline?.confirmed && confirmed.headline.leaveIn > 2) {
        await expect(page.locator("#answer .big"), `${from} to ${to}`).toHaveText(formatClock(confirmed.headline.by));
        await expect(page.locator("#answer .working")).toContainText(`${formatClock(departure)} sailing, minus ${confirmed.rule.closesMinutes} min check-in cutoff, minus 40 min travel`);
        await expect(page.locator("#check-link")).toHaveAttribute("href", note.link.url);
        await page.locator("#unconfirm").click();
        await expect(page.locator("#answer .big")).toHaveCount(0);
      }
    }
  }
  expect(problems).toEqual([]);
});

test("is accessible, installs its worker, and opens offline with the schedule marked as such", async ({ page, context, browserName }) => {
  const problems = await open(page);
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join("; ")}`)).toEqual([]);

  await page.waitForFunction(async () => navigator.serviceWorker.controller !== null && (await navigator.serviceWorker.getRegistration())?.active?.state === "activated");
  // A first visit is not an update.
  await page.waitForTimeout(1000);
  await expect(page.locator("#notices")).not.toContainText("new version");
  const before = await page.locator("#sailings .sailing-time").allTextContents();
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator("#data-status")).toContainText("Offline.");
  await expect(page.locator("#data-status")).toContainText(`Data built`);
  if (before.length > 1) await expect(page.locator("#sailings .sailing-time").last()).toHaveText(before.at(-1)!);
  await expect(page.locator("#app-version")).toContainText("Version ");
  await context.setOffline(false);
  expect(problems, browserName).toEqual([]);
});

test("tells a device in another time zone whose time it is showing", async ({ page }, info) => {
  test.skip(info.project.name !== "chromium-tokyo");
  await open(page);
  await expect(page.locator("#zone-notice")).toContainText("Your device is set to Asia/Tokyo");
  await expect(page.locator("#date")).toHaveValue(formatDate(localDateOf(new Date())));
});
