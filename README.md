# make-the-ferry

[![CI](https://github.com/ACHultman/make-the-ferry/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/ACHultman/make-the-ferry/actions/workflows/ci.yml)

An MCP server and a small web app that answer two questions about BC ferries: when is the next sailing, and when do I have to leave the house to be on it.

**The web app: [achultman.github.io/make-the-ferry](https://achultman.github.io/make-the-ferry/).** Open it on a phone and add it to the home screen. Same schedule and same arithmetic as the server. [How it works](#the-web-app) is below.

<picture>
  <source media="(prefers-color-scheme: dark) and (max-width: 640px)" srcset=".github/readme/hero-dark-narrow.svg">
  <source media="(prefers-color-scheme: dark)" srcset=".github/readme/hero-dark.svg">
  <source media="(max-width: 640px)" srcset=".github/readme/hero-light-narrow.svg">
  <img src=".github/readme/hero-light.svg" width="836" alt="A session with the make-the-ferry MCP server on 24 December 2026. First, next_sailings from Tsawwassen to Swartz Bay. The answer opens with a warning that it is holiday week, close to Christmas Day, and these may not be the real times. Then the next four scheduled departures, 17:00, 18:00, 19:00 and 21:00, each with its arrival time, a note that these are scheduled times only, and the feed version. Second, leave_by for the same crossing with a 40-minute drive and a booking. The same warning, then: the 17:00 is too late, for the 18:00 leave by 16:40 and not before 16:20, for the 19:00 leave by 17:40, with the working shown: departure, minus 30 minutes cutoff, minus 40 minutes drive, minus 10 minutes buffer.">
</picture>

Both read the published schedule. Neither can tell you whether the 3:00 is full. (It is. It is always full.)

Not affiliated with, endorsed by, or connected to BC Ferries. This is an unofficial tool built on a public schedule file. For anything that matters, check [bcferries.com](https://www.bcferries.com/) before you get in the car.

## Install

Node 22 or later. CI runs 22, 24 and 26 on Linux, 24 on macOS and Windows. It is not on npm; `npx` clones this repository at the tag and builds it.

Claude Code:

```sh
claude mcp add make-the-ferry -- npx -y github:ACHultman/make-the-ferry#v0.2.1
```

Claude Desktop, in `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "make-the-ferry": {
      "command": "npx",
      "args": ["-y", "github:ACHultman/make-the-ferry#v0.2.1"]
    }
  }
}
```

npm 12 does not install from git unless told to. Add `--allow-git=root` after `-y`. npm 10 and 11 need nothing, and ignore the flag if you leave it in. [More on installing](#more-on-installing) is further down.

## Tools

| Tool | What it does |
| --- | --- |
| `list_terminals` | The terminals in the schedule and where each one sails directly. |
| `next_sailings` | Scheduled departures between two terminals. The next few from now, or a whole day if you give a date. |
| `leave_by` | Works back from a sailing to the time you have to leave: departure, minus the terminal's check-in cutoff, minus your drive, minus a buffer. |

All three are read-only. Every answer carries the feed version it came from, when that copy was downloaded, when it was last confirmed current, and a list of what it does not know. Expected failures (a terminal name that matches three places, a date the schedule does not cover) come back as `isError` results with enough detail for the model to fix the call.

Terminals are matched by name. "tsawwassen" is enough. "nanaimo" is three different terminals, so you get a question back instead of a guess.

## The web app

[achultman.github.io/make-the-ferry](https://achultman.github.io/make-the-ferry/) is the same question without an assistant in the way. Pick where you are sailing from and to, say how long it takes you to get to the terminal, and it shows the time to leave by, counting down. Vehicle or on foot, with or without a reservation, a buffer of your choosing, today, tomorrow or any date the schedule covers. It remembers your last route, your favourites and any travel-time presets ("from home: 40 min") in the browser's local storage and nowhere else.

It is a static page on GitHub Pages. There is no server behind it, no account, no analytics, no location permission, no maps API and no request to anyone but GitHub Pages. A content security policy in the page holds it to that. It installs to a home screen and works offline after the first visit.

The arithmetic is not a second implementation. The page bundles the same `findSailings`, `resolveCutoff` and `planLeave` the MCP server calls, and a test asks a real server and the web code the same questions about the same feed at the same instant and requires the same answers.

### Where its schedule comes from

Your browser never talks to BC Ferries or to the feed's host. A GitHub Actions workflow, [`site.yml`](.github/workflows/site.yml), does:

1. Four times a day, and after every push to `main` that passes CI, it downloads the GTFS feed once, through the server's own downloader.
2. It parses the feed with the server's parser and writes one small JSON file per route plus an index: 24 files, about 68 kB (19 kB gzipped) for the current feed.
3. Before anything is published it reads those files back and compares them with the feed: every terminal pair, every day the feed covers and a week either side. The current feed is 92 pairs, 140 days and 143,935 sailings. One difference fails the build.
4. It refuses a feed with fewer than half the routes, or less than half the schedule data, of what the site is serving. A truncated file looks like that.
5. It deploys the app and the data together, then opens the deployed site in a browser and checks the times on the page against the data it just built.

### When that goes wrong

- **The feed is down, or fails a check.** The site keeps the schedule it already has, with its original build time. The workflow opens one issue labelled `data-pipeline`, or updates it if it is already open, and closes it on the first run that succeeds. Scheduled runs keep trying.
- **The data gets old.** The page shows the feed's validity dates and when the data was built, next to the answer. If the data is more than 48 hours old, it says so in a box above the times and stops presenting them as the answer. If today is outside the feed's validity dates, it shows no times at all.
- **It is near a public holiday.** BC Ferries runs a different timetable around holidays, and the feed is supposed to carry that as date-specific exceptions. It currently carries none. I compared the two on Thursday 24 December 2026: for Tsawwassen to Swartz Bay the feed listed an 18:00 that the operator's page did not, and lacked the 08:00 and 12:00 that it did. Horseshoe Bay to Langdale matched sailing for sailing. So while the feed has no exceptions, any date from four days before a BC public holiday to three days after gets a warning box in place of the big number, with a link to the operator's schedules. The times stay on the page, labelled as the ordinary weekly ones.
- **You are offline.** You get the last schedule your browser downloaded, marked offline with its build time, and the same 48 hour rule.
- **Your phone's clock is wrong.** If the clock is behind the time the data was built, the page says the clock looks wrong instead of counting down from it.
- **A new version of the app.** The service worker caches the page and its code, never the schedule. A new version waits until you press Reload on the notice it shows. It does not swap code under a page you are reading.

The failure path can be rehearsed: run the Site workflow by hand with a `feed_url` that does not answer. The site keeps its data, the issue opens, and the next ordinary run closes it.

GitHub may delay or skip scheduled runs, and it disables schedules in a repository with no activity for 60 days. The 48 hour warning exists for those days.

### Its limits

Everything under [What it cannot know](#what-it-cannot-know) applies. It also has no idea where you are: the travel time is whatever you type. Times are shown in Pacific time whatever your phone is set to, and the page says so when your phone is set to something else. I have tested it in Chromium, Firefox and WebKit through Playwright, at phone and desktop sizes. I have not tested the install prompt on a physical iPhone or Android phone.

## What it looks like

Real output, captured over stdio against the live feed on 24 December 2026 at about 15:40 in Vancouver. That is the day before Christmas, so the first two answers open with the holiday warning. The third asks about a Thursday in January, three weeks away, and has none.

```
> next_sailings {"from":"tsawwassen","to":"swartz bay","date":"2026-12-24","after":"17:00"}
Vancouver (Tsawwassen) to Victoria (Swartz Bay), Thu 24 Dec from 17:00

Holiday week: these may not be the real times. It is close to Christmas Day. BC Ferries changes its timetable around holidays and the schedule file I read does not carry those changes, so these are the ordinary weekly times. Sailings can be added, moved or missing. Check the day's schedule at bcferries.com before you leave.

17:00, arrives 18:35 (1 h 35 min)
18:00, arrives 19:35 (1 h 35 min)
19:00, arrives 20:35 (1 h 35 min)
21:00, arrives 22:35 (1 h 35 min)

Scheduled times only. No delays, cancellations, or how full a sailing is.
This feed version carries no date-specific exceptions, so holiday changes will not show.
Source: BC Ferries GTFS schedule feed, version "UTC: 26-Nov-2026 18:27", last checked just now.
```

The warning is there for a reason. That list has an 18:00, and on that day the operator's own page did not.

```
> leave_by {"from":"tsawwassen","to":"swartz bay","drive_minutes":40,"has_booking":true,"sailing_time":"19:00"}
Vancouver (Tsawwassen) to Victoria (Swartz Bay), driving on, with a booking.

Holiday week: these may not be the real times. It is close to Christmas Day. BC Ferries changes its timetable around holidays and the schedule file I read does not carry those changes, so these are the ordinary weekly times. Sailings can be added, moved or missing. Check the day's schedule at bcferries.com before you leave.

19:00: leave by 17:40. That is in 1 h 59 min. Not before 17:20, or you arrive before check-in opens.
21:00: leave by 19:40. That is in 3 h 59 min. Not before 19:20, or you arrive before check-in opens.

Working: departure, minus 30 min cutoff, minus 40 min drive, minus 10 min buffer.
Booking check-in for vehicles at Vancouver (Tsawwassen) opens 60 and closes 30 minutes before the scheduled departure. (Operator's terminal page, as read 2026-03-03. Not live.)

Scheduled times only. No delays, cancellations, or how full a sailing is.
This feed version carries no date-specific exceptions, so holiday changes will not show.
Source: BC Ferries GTFS schedule feed, version "UTC: 26-Nov-2026 18:27", last checked just now.
```

```
> leave_by {"from":"horseshoe bay","to":"langdale","drive_minutes":25,"date":"2027-01-14"}
Horseshoe Bay (Vancouver) to Langdale (Gibsons), driving on, without a booking.

Thu 14 Jan 07:30: leave by Thu 14 Jan 06:45. That is in 495 h 4 min.
Thu 14 Jan 09:50: leave by Thu 14 Jan 09:05. That is in 497 h 24 min.
Thu 14 Jan 12:10: leave by Thu 14 Jan 11:25. That is in 499 h 44 min.

Working: departure, minus 10 min cutoff, minus 25 min drive, minus 10 min buffer.
Ticket sales and check-in for vehicles at Horseshoe Bay (Vancouver) close 10 minutes before the scheduled departure. (Operator's terminal page, as read 2026-12-05. Not live.)

Making the cutoff without a booking gets you into the line-up. It does not get you onto the boat.
Scheduled times only. No delays, cancellations, or how full a sailing is.
This feed version carries no date-specific exceptions, so holiday changes will not show.
Source: BC Ferries GTFS schedule feed, version "UTC: 26-Nov-2026 18:27", last checked just now.
```

```
> next_sailings {"from":"nanaimo","to":"vancouver"}  [isError]
"nanaimo" could be more than one departure terminal: Departure Bay (Nanaimo) (departure-bay-nanaimo); Duke Point (duke-point); Nanaimo Harbour (nanaimo-harbour). Say which.
```

The same answers come back as `structuredContent` with ISO 8601 timestamps (`2026-12-24T19:00:00-07:00`), the cutoff rule and its source, a `holiday_warning` that is `null` away from a holiday, and a `source` block:

```json
{
  "holiday_warning": {
    "holiday": "Christmas Day",
    "holiday_date": "2026-12-25",
    "title": "Holiday week: these may not be the real times",
    "detail": "It is close to Christmas Day. BC Ferries changes its timetable around holidays and the schedule file I read does not carry those changes, so these are the ordinary weekly times. Sailings can be added, moved or missing. Check the day's schedule at bcferries.com before you leave."
  },
  "source": {
    "name": "BC Ferries GTFS schedule feed",
    "publisher": "Trillium Solutions, Inc.",
    "url": "https://data.trilliumtransit.com/gtfs/bcferries-bc-ca/bcferries-bc-ca.zip",
    "license": "not stated by the publisher",
    "feed_version": "UTC: 26-Nov-2026 18:27",
    "valid_from": "2026-11-26",
    "valid_to": "2027-03-31",
    "downloaded_at": "2026-12-24T15:40:06-07:00",
    "last_checked_at": "2026-12-24T15:40:06-07:00",
    "last_modified": "2026-11-26T11:45:53-07:00",
    "age_minutes": 0,
    "stale": false,
    "stale_reason": null
  }
}
```

## More on installing

Anything else that speaks MCP over stdio: run `npx -y github:ACHultman/make-the-ferry#v0.2.1`, or clone, `npm install`, and point your client at `node dist/index.js`. `--version` prints the version and exits. `--help` lists the settings.

**Pinning.** `#v0.2.1` is a tag, and it is what I would use. Without it you get whatever `main` is on the day npm's cache is cold. To pin a commit instead, use a short SHA (`#1f55b9c9ec84` is the commit v0.2.0 points at). A full 40-character SHA fails under `npx` on npm 10 with "GitFetcher requires an Arborist constructor to pack a tarball". npm 11 and 12 accept it. Releases are listed in [CHANGELOG.md](CHANGELOG.md).

**npm versions.** CI installs from git with npm 10, 11 and 12 on every commit, from an empty directory with an empty cache. npm 12 refuses git dependencies by default (`EALLOWGIT`). `--allow-git=root` is enough: it allows the package you named and nothing its dependencies ask for. With that flag npm 12 runs this package's `prepare` script, which is the TypeScript build, the same as npm 10 and 11 do.

**The MCP Registry.** There is a `server.json` here, but the server is not in the registry yet. The registry has no package type for "builds from a GitHub repository", so `server.json` points at an MCP Bundle (`.mcpb`) attached to each [GitHub Release](https://github.com/ACHultman/make-the-ferry/releases) from v0.1.1 on. The release workflow builds the bundle from the tagged commit and attaches it with a copy of `server.json` that carries the bundle's SHA-256. CI validates `server.json` against the registry's schema. Nothing is published to the registry or to npm.

### Settings

All optional, all environment variables.

| Variable | Default | What it does |
| --- | --- | --- |
| `MAKE_THE_FERRY_CACHE_DIR` | `$XDG_CACHE_HOME/make-the-ferry` if that is set to an absolute path. Otherwise `%LOCALAPPDATA%\make-the-ferry` on Windows and `~/.cache/make-the-ferry` everywhere else. | Where the downloaded schedule is kept. |
| `MAKE_THE_FERRY_FEED_PATH` | unset | Read a GTFS zip from disk and never touch the network. |
| `MAKE_THE_FERRY_FEED_URL` | the feed below | Use a different GTFS feed URL. It has to be `http://` or `https://`. |

**Paths have to be absolute.** `MAKE_THE_FERRY_CACHE_DIR` and `MAKE_THE_FERRY_FEED_PATH` take an absolute path, or one starting with `~/`, which is expanded to your home directory (client config files do not go through a shell, so nothing else would expand it). A relative path such as `cache` or `./feed.zip` is refused: the server prints which variable is wrong to stderr and exits with code 1. A server's working directory is whatever the client happened to start it in, so a relative path would name a different place under each client. A relative `XDG_CACHE_HOME` is ignored and the default is used, which is what the XDG Base Directory specification says to do with one. The server prints where it is reading the schedule from, and the cache directory it chose, to stderr at startup.

## Where the data comes from

**The schedule** is the GTFS feed published for BC Ferries at
`https://data.trilliumtransit.com/gtfs/bcferries-bc-ca/bcferries-bc-ca.zip`. The feed names Trillium Solutions as its publisher and BC Ferries as the agency, and the [Mobility Database](https://mobilitydatabase.org/feeds/gtfs/mdb-690) lists it as the official feed. It is one 75 kB zip that changes a few times a season.

The feed does not state a licence. Its `feed_license` field is empty and I have not found terms for it anywhere else. I am treating it as what it appears to be, a file put at a public URL so that trip planners can read it, and behaving accordingly:

- One download, kept on disk. After six hours the server asks the origin whether the file has changed (a conditional request, usually answered with a 304 and no body). In normal use that is a handful of tiny requests a day.
- A 15 second timeout, three attempts at most, and a ten minute wait after a failed refresh before trying again. A download is abandoned at 25 MB.
- A User-Agent that says what this is and where to find it: `make-the-ferry/0.2.1 (+https://github.com/ACHultman/make-the-ferry)`.
- If the origin is unreachable and there is a copy on disk, you get the copy, marked `stale`, with the reason.
- The web app's data build is one more reader of the same kind: one GET of the feed per run, four scheduled runs a day plus one per push to `main`, with the same User-Agent, timeout and retry limit. Browsers never contact the feed's host.
- The zip itself is not redistributed here, apart from a trimmed copy of eight routes in `test/fixtures` so the tests can run offline. What the site does publish is derived from it: terminal names, route names and sailing times, as JSON, with the feed's version, validity dates and URL attached. The page names the feed, its publisher and the agency, and says that no licence is stated.

That last point is a judgement call, so here is what I checked on 24 December 2026. The feed's own `feed_license` is empty. The Mobility Database entry lists it as the official feed and gives no licence. Transitland's catalogue record for the feed marks derived products as allowed and attribution as not required, which is their reading, not the publisher's. Trillium's terms for the agencies it hosts say the data goes in a publicly searchable and accessible directory. The terms page on bcferries.com has a copyright line and nothing about schedule data. I found no statement that forbids republishing schedule times and none that grants it in so many words.

If you publish this feed and would rather I did something differently, open an issue and I will. That includes taking the site's data down.

**Check-in cutoffs** are not in any feed. BC Ferries publishes them per terminal, and they differ. I transcribed the ones below by hand from archived copies of the terminal pages, and `leave_by` reports the page and the date every time it uses one. For any other terminal it assumes 30 minutes with a booking and 10 without, says that it is assuming, and takes a `cutoff_minutes` override.

| Terminal | As read |
| --- | --- |
| Tsawwassen | 2026-03-03 |
| Swartz Bay (to Tsawwassen) | 2026-05-19 |
| Horseshoe Bay | 2026-12-05 |
| Departure Bay | 2025-12-11 |
| Duke Point | 2025-11-30 |
| Langdale | 2026-07-02 |

**What I deliberately do not use** is bcferries.com itself. Its robots.txt disallows the schedule pages (`/routes-fares`, `/seasonal-schedules`) and asks crawlers for one request per ten seconds, between 09:00 and 12:00 UTC only. That is what it said when I read it on 24 December 2026. The site also sits behind a bot check that turns away anything that is not a browser. Both of those are a no, and I took them as one. The unofficial APIs that scrape the site for live conditions have the same problem at one remove, so this does not use them either.

## What it cannot know

- **How full a sailing is.** That lives on the operator's current conditions page and nowhere I can legitimately read. Making the cutoff without a booking gets you in the line-up, not on the boat.
- **Delays and cancellations.** Weather, mechanical trouble, a crew shortage: none of it is in a schedule.
- **Holiday schedules.** The feed currently carries no date-specific exceptions, so on 25 December this will describe an ordinary Friday, and around Christmas 2026 that was wrong for Tsawwassen to Swartz Bay. The server says so in every answer while that is true. For a date from four days before a BC public holiday to three days after, both go further: `next_sailings` and `leave_by` put a warning above the times and set `holiday_warning` in the structured result, and the web app replaces the answer with the same warning. Neither knows what the holiday timetable is.
- **Traffic.** `drive_minutes` is yours. So is being wrong about the tunnel.
- **Connections.** Direct sailings only. It will tell you Tsawwassen does not sail to Horseshoe Bay; it will not route you through Nanaimo.
- **Fares**, or cutoffs at terminals other than the six above.

## Non-goals

It will not book, rebook, hold a spot, log in, watch for cancellations, or fight a bot check for you.

This grew out of a private script I wrote to check for open slots on a sailing I wanted. This is the part of that idea that works on public data.

## Time

All times are `America/Vancouver`, wherever the server runs. "Today" means today in Vancouver, which from 5 pm onward is not today in UTC.

British Columbia stopped changing its clocks in 2026. The spring-forward on 8 March 2026 was the last, and the province has been on UTC-7 since. Two consequences:

- The feed declares its timezone as `America/Los_Angeles`, which was the same thing until 1 November 2026 and is now an hour behind all winter. I read the feed's times as Vancouver wall-clock times, because that is what a 3:00 sailing means to the people standing at the terminal.
- A Node build with a timezone database older than 2026a still thinks Vancouver falls back. The server checks for that at startup and applies the fixed offset itself, so the answers are right either way.

GTFS times are measured from "noon minus twelve hours" and can run past 24:00, so a sailing stamped 25:10 on Friday's schedule leaves at 01:10 on Saturday. The tests cover that, the days the clocks used to change, the first November they did not, and a host machine set to Tokyo.

## Development

```sh
npm install        # also builds dist/
npm run check      # typecheck, tests (offline; the network is blocked), server.json, packed-tarball smoke
npm run e2e        # the built server over stdio against the recorded feed
npm run smoke      # pack it, install the tarball somewhere clean, run a session in both protocol eras
npm run pedant     # audit the built server with mcp-pedant
npm run e2e:live   # the same end-to-end against the real feed; one download at most
```

The web app is a separate private package in `web/`, with its own lockfile, so none of its build tools reach the package `npx` installs. It imports the schedule code from `src/`.

```sh
cd web && npm install
npm run build && npm run data:fixture   # the app, and schedule data from the recorded feed, into web/site
npm run serve                           # http://localhost:4173/make-the-ferry/
npm run check                           # typecheck, unit and property tests, build, then Playwright
npm run test:zones                      # the unit tests again with the machine in Tokyo, St. John's, Auckland and UTC
npm run e2e:live                        # Playwright against the deployed site and the real clock
```

The Playwright suite runs in Chromium, Firefox and WebKit at a phone and a desktop size. It covers the answer, offline, old and out-of-date data, a schedule that changes under an open page, the service worker's update flow, six device time zones, the days the clocks used to change, and an axe scan of each state in light and dark. The app is plain TypeScript and DOM calls, bundled with esbuild: about 60 kB of HTML, CSS and JavaScript, 21 kB gzipped.

Unit tests run against a recorded, trimmed copy of the feed and a small invented one for the cases the real feed does not contain this season (a three-stop route, calendar exceptions, a by-request stop). `test/no-network.ts` makes any stray network call fail. `scripts/trim-feed.mjs` regenerates the fixture from a full feed.

The in-memory tests, the stdio tests, `npm run e2e` and `npm run smoke` each run once per protocol era, 2026-07-28 and the 2025 handshake, and assert which one was negotiated. `npm run e2e` calls every tool with valid arguments and checks each answer against the output schema the server declared, nested fields included. CI also audits the built server with [mcp-pedant](https://github.com/ACHultman/mcp-pedant), pinned to v0.3.0, and fails on anything it finds.

Windows is covered by CI: the unit tests, the stdio end-to-end and the packed-tarball install all run there. I do not use it day to day, so that is all I can claim.

[CONTRIBUTING.md](CONTRIBUTING.md) says what kinds of changes are welcome. Security reports go through [SECURITY.md](SECURITY.md).

Built on the official TypeScript SDK, `@modelcontextprotocol/server` 2.x, over stdio.

## Related

- [mcp-pedant](https://github.com/ACHultman/mcp-pedant): the reviewer. It audits an MCP server and cites the spec for each finding.
- [mcp-stickler](https://github.com/ACHultman/mcp-stickler): the proxy. It sits between a client and a stdio server and enforces a policy.
- [careful-mcp-server](https://github.com/ACHultman/careful-mcp-server): the starter. It writes a TypeScript MCP server that passes the review.
- [claude-plugins](https://github.com/ACHultman/claude-plugins): the marketplace. It installs my MCP servers as Claude Code plugins.

## Licence

MIT, for the code. The schedule data belongs to its publisher.
