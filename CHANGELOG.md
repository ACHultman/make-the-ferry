# Changelog

All notable changes to this project are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.3.0] - 2026-12-24

I compared the schedule file with BC Ferries' own schedule pages, and it is not good enough to tell anyone when to leave. So neither the server nor the web app does that any more until a person has checked the sailing. This changes what both tools return. A client written against 0.2.x needs changing.

### What I found

- Twelve routes, both directions, eleven dates: 218 route-dates, 142 the same. Then every day of every table I read: 1,526 direction-days, 1,139 the same. [docs/accuracy.md](docs/accuracy.md) has every row.
- Tsawwassen to Swartz Bay was wrong on 119 of 180 direction-days, in ordinary weeks as well as at Christmas. On Tuesday 12 January 2027 the file lists a 10:00 and a 14:00 from Tsawwassen that BC Ferries does not.
- On Christmas Day the file was wrong on 9 of the 12 routes.
- Horseshoe Bay to Langdale and Earls Cove to Saltery Bay matched on every day.
- The Southern Gulf Islands and Inside Passage routes are in the file one leg at a time, so sailings that call somewhere on the way are missing.

### Changed

- **`leave_by` gives no time to leave for a sailing nobody has confirmed.** New input `confirmed_with_operator`, which needs `sailing_time`. Without it the result has `status: "needs_confirmation"`, `plan: null`, `lead_minutes` (how long before a departure to leave), `expected_sailings` (what the file lists, each with `makeable`), and `next_step`. With it, `status: "confirmed"` and `plan` holds `leave_by`, `leave_in_minutes`, `verdict`, and `in_feed`. `options` and `recommended` are gone.
- **`leave_by` does the sum for a confirmed time the file does not list.** 0.2.1 refused it with "There is no 16:00 sailing". The file misses real sailings, so that refusal was wrong.
- **`next_sailings` returns `expected_sailings`, not `sailings`**, with `confirmed: false`. The text marks each time "expected".
- **Both tools return `check_url` and `accuracy`.** `check_url` is BC Ferries' schedule page for the route where I have opened it myself, and their list of schedules otherwise. `accuracy` has `record` (`matched`, `wrong_on_holidays`, `wrong_on_ordinary_days`, `not_checked`), `finding`, `checked_on`, `current` and `report_url`. The text of every answer opens with "Not confirmed", the address, and the finding.
- **The holiday warning is measured, not guessed.** It was four days before a BC public holiday to three days after. It is now the public holiday itself, and the holiday timetables BC Ferries had published when I looked: 17 to 30 December 2026, 11 to 16 February 2027, 24 to 31 March 2027. `holiday_warning` gains `kind` (`public_holiday` or `holiday_timetable`). It no longer goes quiet when the feed has date exceptions: having some is no evidence they are the right ones.
- **The web app opens on "Not confirmed".** It shows the sailing the file expects, the finding for the route, how long before to leave, a link to BC Ferries' page for the route, and a button: "I checked. The 14:00 is sailing". The time to leave appears after that, with the link still beside it and a way to take it back. The list marks each sailing "expected, not checked" until confirmed.
- **The web app takes a time BC Ferries shows and the file does not.** Type it in and it gets the same sum, and its own row in the list.
- The server's instructions tell the model that every time is expected, and never to confirm on the person's behalf.
- Check-in cutoffs were read again on 24 December 2026, on BC Ferries' schedule pages. The six on file had not changed. Their source links now point at those pages.
- Stale schedule data no longer hides a time you confirmed yourself. The warning stays above it. A wrong device clock still does.

### Added

- **`src/accuracy.ts`**: the comparison as a dated record with the feed version it describes. When the feed version changes, or after 31 March 2027, both the server and the page stop quoting it and say nobody has checked.
- **`docs/accuracy.md`**, `docs/accuracy/operator-tables-2026-12-24.txt` and `scripts/accuracy-compare.mjs`: the write-up, BC Ferries' tables as I read them, and the script that compares them with a feed. A test fails if the numbers in `src/accuracy.ts` stop matching what the script produces.
- **Cutoffs for Port Hardy and Prince Rupert** (with a booking, check-in closes 90 minutes before; the old assumption was 30) **and for Bowen Island** (closes 2 minutes before).
- **The Site workflow watches the feed's dates.** If the feed's last day is within 14 days, or BC Ferries' next timetable starts within 14 days and the feed is still the old version, the run turns red and the `data-pipeline` issue says why. If the feed is a version nobody has compared, it opens an issue labelled `accuracy-check` and stays green.
- The page keeps the sailings you confirmed in local storage under `make-the-ferry:confirmed:v1`, only while there are any, and drops each one six hours after it sails.

### Removed

- `holidayNear`, and the four-days-before, three-days-after window.
- The "demoted" time the page showed under a holiday warning ("If the ordinary timetable is running: leave by 13:15"). It was a time to leave for a sailing that might not exist.

### Not done, on purpose

- No automatic accuracy check. bcferries.com's robots.txt disallows its schedule pages to robots. The comparison was a one-off read at a person's pace, and doing it again is a job for a person. `docs/accuracy.md` says how.
- No routes removed. A missing route reads as "no ferry".

## [0.2.1] - 2026-12-24

The MCP server now gives the holiday warning the web app got in 0.2.0. No tool was added or removed and no input changed.

### Added

- **A holiday warning in `next_sailings` and `leave_by`.** In 0.2.0 only the web page warned, and the server kept answering with the ordinary weekly times and one line of caveat, including for Tsawwassen to Swartz Bay on 24 December 2026, where the feed was wrong. Now, when the date asked about or the date of a sailing in the answer is from four days before a BC public holiday to three days after, and the feed carries no date-specific exceptions, the text has the warning above the times: "Holiday week: these may not be the real times. It is close to Christmas Day. ..." The times are still listed. The structured result has a new field, `holiday_warning`, with `holiday`, `holiday_date`, `title` and `detail`. It is `null` on any other date and whenever the feed does carry exceptions. Both tools declare it in their output schemas. The standing caveat about holiday changes is unchanged.

### Changed

- The holiday dates, the window and the words of the warning moved from `web/src/core/holidays.ts` to `src/holidays.ts`. The server and the page import the same file, so they warn about the same dates in the same words. The page is unchanged.
- CI and `npm run pedant` audit the server with mcp-pedant v0.3.0, up from v0.2.0. It still scores 100.

### Fixed

- README: the robots.txt hours for bcferries.com are the ones the file states today (09:00 to 12:00 UTC), the comment on `npm run check` says what it runs, and there is a Related section. CONTRIBUTING says what npm 12 needs.

## [0.2.0] - 2026-12-24

A web app. The MCP server's three tools, their inputs and their output are unchanged.

### Added

- **A web app at [achultman.github.io/make-the-ferry](https://achultman.github.io/make-the-ferry/).** Pick a route, say how long it takes you to reach the terminal, and it shows when to leave, counting down. Vehicle or on foot, with or without a reservation, a buffer, today, tomorrow or a chosen date. It remembers the last route, favourites and travel-time presets in the browser. It installs to a home screen and works offline after the first visit. Light and dark. No account, no analytics, no location, no third-party requests.
- **A data pipeline for it.** `.github/workflows/site.yml` runs four times a day and after every push to `main` that passes CI. It downloads the feed once, parses it with the server's parser, writes one JSON file per route, checks those files against the feed for every terminal pair on every day the feed covers, deploys to GitHub Pages, and then checks the deployed page in a browser.
- **Failure behaviour for that pipeline.** If the feed cannot be fetched or fails a check, the site keeps the schedule it has with its original build time, and the workflow opens or updates one issue labelled `data-pipeline`. The first successful run closes it. The page warns above the times once its data is more than 48 hours old, and shows no times when today is outside the feed's validity dates.
- **A holiday warning.** Comparing the app with the operator's own pages on 24 December 2026 showed the feed was wrong about Tsawwassen to Swartz Bay that week: it had an 18:00 that did not run and lacked an 08:00 and a 12:00 that did. While the feed carries no date-specific exceptions, the page replaces the answer with a warning for any date from four days before a BC public holiday to three days after. The MCP server's answers are unchanged; they already carry a line about holiday changes.
- A `web` job in CI: unit and property tests, the same tests with the machine set to four other time zones, and Playwright in Chromium, Firefox and WebKit at phone and desktop sizes with an axe scan of every state.
- `web/` is a separate private package with its own lockfile. Nothing in it is installed by `npx github:ACHultman/make-the-ferry`.

### Changed

- The schedule logic moved out of `src/gtfs.ts` into `src/schedule.ts`, which has no Node dependencies, and the leave-by arithmetic moved out of `src/server.ts` into `src/plan.ts`. The server and the web app both import them. `src/gtfs.ts` still exports everything it did.
- The README's data section now says what the site publishes and what I checked about the feed's licence. The feed still states none.

## [0.1.1] - 2026-12-24

A hardening release. No new tools. Three of the changes alter what a caller or an operator sees, so read the first section before upgrading.

### Changed: behaviour you may notice

- **Unknown parameters are refused.** The three tools' input schemas are now closed (`additionalProperties: false`). In 0.1.0 a misspelled parameter was silently dropped: `list_terminals` with `qeury` returned every terminal as if no filter had been asked for. The call now comes back as an `isError` result that names the key, for example `Unrecognized key: "qeury"`. This is a breaking change for any caller that sent extra parameters and relied on them being ignored.
- **Relative paths in the environment are refused at startup.** `MAKE_THE_FERRY_CACHE_DIR` and `MAKE_THE_FERRY_FEED_PATH` have to be absolute, or be `~` or start with `~/`, which is expanded to the home directory. In 0.1.0 a relative value was read against whatever directory the client started the server in. Now the server prints which variable is wrong to stderr and exits with code 1. If your client config has a relative path in it, the server will not start until you make it absolute.
- **A relative `XDG_CACHE_HOME` is ignored**, as the XDG Base Directory specification requires, and the default cache directory is used. In 0.1.0 `XDG_CACHE_HOME=relcache` put the cache in `./relcache` under the working directory. The same goes for a relative `LOCALAPPDATA` on Windows.
- **`MAKE_THE_FERRY_FEED_URL` has to be an `http://` or `https://` URL.** Anything else stops the server at startup. In 0.1.0 a file path there failed later, on the first tool call, as a fetch error.
- **Unexpected errors no longer reach the model verbatim.** If a tool hit an error it did not expect, 0.1.0 returned the exception's message as the tool result. The full error now goes to stderr and the model gets "Something went wrong inside the server. The details are in its log (stderr), not here." The same applies to an unexpected failure while refreshing the feed, which used to appear in the error text or in `stale_reason`. Deliberate messages are unchanged: an unknown or ambiguous terminal, a date the feed does not cover, a sailing that is not scheduled, the feed host's HTTP status, a timeout, a dropped connection, an unreadable download.
- The startup line on stderr now says where the schedule comes from and which cache directory was chosen.

### Added

- A release workflow. Publishing a GitHub Release for a tag checks that the tag is the version in `package.json`, runs the checks on the tagged commit, builds an MCP Bundle (`.mcpb`) and attaches it with a `server.json` that carries the bundle's SHA-256. `server.json` now has the matching package entry. Nothing is published to npm or to the MCP Registry.
- `npm run mcpb` builds that bundle locally.
- `server.json` is validated against the MCP Registry's JSON Schema in CI and in `npm run check`.
- A Dependabot config for the pinned actions and for npm, with development dependencies grouped.

### Fixed

- The startup line was printed before the SIGINT and SIGTERM handlers were registered, so a supervisor that waited for the line and sent a signal straight away could kill the process without the transport being closed.

### Tests and CI

- Every test that talks to the server now does so in both protocol eras, 2026-07-28 and the 2025 handshake, and asserts which was negotiated. In 0.1.0 the SDK client's default meant no test sent a single 2026-07-28 request. The tarball smoke test and `npm run e2e` do the same.
- The stdio tests and the tests of the built binary used to skip themselves when `dist/` was missing. The test run now compiles `dist/` first, so they cannot skip.
- New tests for the command line (`--version`, `--help`, exit code 2 for an unknown argument), for shutdown on a signal and on end of input, and for stdout carrying nothing but protocol messages.
- CI audits with mcp-pedant v0.2.0 instead of v0.1.0, with the same pin in `npm run pedant`. v0.2.0 passes the audited server almost no environment, so the recorded feed is now named in `pass-env`, and a step fails if the audit downloaded anything. No new findings: 100/100.

## [0.1.0] - 2026-12-24

First tagged release.

### Added

- Three read-only tools over stdio: `list_terminals`, `next_sailings` and `leave_by`, each with an output schema.
- The schedule is read from the GTFS feed published for BC Ferries, cached on disk, and revalidated with a conditional request every six hours. A failed refresh serves the old copy marked `stale`.
- Check-in cutoffs for six terminals, transcribed by hand, each with its source page and the date it was read.
- `--version` and `--help`. An unknown argument exits with an error instead of waiting on stdin.
- `server.json`, for the MCP Registry. Not published there yet.

### Fixed

These were found between the first commit and the tag. Nothing was released with them.

- `leave_by` accepted a fractional `cutoff_minutes` and then failed its own output schema. The input is now an integer.
- A download with no `Content-Length` was read into memory whole before the 25 MB limit was checked. The limit now holds while reading.
- `MAKE_THE_FERRY_FEED_PATH` pointing at a file that is not a GTFS zip escaped as an unhandled error. It is now a plain "no schedule" refusal that names the file.
- The `source.url` for a local feed was glued together as `file://` plus the path, which is not a URL on Windows or for a path with spaces.
- `date`, `after` and `sailing_time` had no declared length, and an oversized value was echoed back in the refusal.
- A cache whose last check is stamped in the future, after a clock change, was trusted until the clock caught up.
- On Windows the cache went to `~/.cache`. It now goes to `%LOCALAPPDATA%`.
- Terminal lists were sorted in the host's locale, so the order could differ between machines.

[Unreleased]: https://github.com/ACHultman/make-the-ferry/compare/v0.3.0...HEAD
[0.3.0]: https://github.com/ACHultman/make-the-ferry/releases/tag/v0.3.0
[0.2.1]: https://github.com/ACHultman/make-the-ferry/releases/tag/v0.2.1
[0.2.0]: https://github.com/ACHultman/make-the-ferry/releases/tag/v0.2.0
[0.1.1]: https://github.com/ACHultman/make-the-ferry/releases/tag/v0.1.1
[0.1.0]: https://github.com/ACHultman/make-the-ferry/releases/tag/v0.1.0
