#!/usr/bin/env node
// Redraws the picture at the top of the README from a real session.
//
//   npm run build && npm run hero
//
// It runs scripts/e2e.mjs --live, the end-to-end session against the published
// feed, with a throwaway cache directory so the schedule is downloaded fresh,
// and draws two of the exchanges it prints: the next sailings from Tsawwassen
// to Swartz Bay, and when to leave to make them. The text is what the server
// returned. What is cut is marked with a "..." line: the three closing lines of
// the second answer, which repeat the first's. Long lines are wrapped to the
// width of the picture. The only styling added is on the call: its name is
// bold and its arguments are grey.
//
// Not checked in CI. The answer is about now: it changes with the time of day
// and with the feed. Run it by hand when the wording changes, look at the
// result, and commit it.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { BLANK, ELLIPSIS, blocks, prompt, styled, writeHero } from "./lib/terminal-svg.mjs";

const cache = mkdtempSync(join(tmpdir(), "make-the-ferry-hero-"));
const run = spawnSync(process.execPath, [fileURLToPath(new URL("e2e.mjs", import.meta.url)), "--live"], {
  encoding: "utf8",
  env: { ...process.env, MAKE_THE_FERRY_CACHE_DIR: cache },
});
rmSync(cache, { recursive: true, force: true });
if (run.status !== 0) {
  console.error(run.stdout, run.stderr);
  process.exit(1);
}
// The last block ends at the script's own "ok: ..." line.
const session = blocks(run.stdout.slice(0, run.stdout.lastIndexOf("\nok: ")));
const find = (start) => {
  const block = session.find(({ head }) => head.startsWith(`> ${start}`));
  if (!block) throw new Error(`e2e.mjs --live printed no "${start}" exchange`);
  return block;
};
const call = ({ head }) => {
  const [, name, args] = /^> (\S+) (.*)$/.exec(head);
  return prompt(">", name, args);
};
const body = (lines) => lines.map((line) => styled(line));

const sailings = find('next_sailings {"from":"tsawwassen","to":"swartz bay"');
const leave = find('leave_by {"from":"tsawwassen","to":"swartz bay","drive_minutes":40');
// Both answers end with the same paragraph of caveats and the source. Show it once.
const footer = leave.body.findIndex((line) => line.startsWith("Times from the schedule file are expected"));
if (footer === -1 || !sailings.body.includes(leave.body[footer])) throw new Error("the two answers no longer end the same way");

const ok = await writeHero({
  dir: fileURLToPath(new URL("../.github/readme", import.meta.url)),
  title: "make-the-ferry",
  label:
    "A session with the make-the-ferry MCP server. First, next_sailings from Tsawwassen to Swartz Bay: a line saying the times are not confirmed, with the address of BC Ferries' page for the route, what comparing the schedule file with that page found, and then the sailings the file expects. Second, leave_by for the same crossing with a 40-minute drive and a booking: no time to leave, how long before the departure to leave, what the file expects, and how to ask again once the person has checked the sailing with BC Ferries.",
  build: () => [call(sailings), ...body(sailings.body), BLANK, call(leave), ...body(leave.body.slice(0, footer - 1)), ELLIPSIS],
});
process.exit(ok ? 0 : 1);
