# make-the-ferry

[![CI](https://github.com/ACHultman/make-the-ferry/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/ACHultman/make-the-ferry/actions/workflows/ci.yml)

**Do not leave the house on a sailing time from this alone.** On 24 December 2026 I compared the schedule file this reads with BC Ferries' own schedule pages: twelve routes, both directions, eleven dates. 142 of 218 matched. On Tsawwassen to Swartz Bay, the busiest route, 5 of 22 matched, and it was wrong in ordinary weeks, not only at Christmas. It listed sailings that do not run and left out ones that do. [The whole comparison](docs/accuracy.md).

So this is a calculator, not a timetable. An MCP server and a small web app show what the schedule file expects, send you to BC Ferries' page for the route, and work out when to leave the house once you have checked the sailing there. Until you have, neither gives you a time to leave.

**The web app: [achultman.github.io/make-the-ferry](https://achultman.github.io/make-the-ferry/).** Open it on a phone and add it to the home screen. Same schedule file and same arithmetic as the server. [How it works](#the-web-app) is below.

<picture>
  <source media="(prefers-color-scheme: dark) and (max-width: 640px)" srcset=".github/readme/hero-dark-narrow.svg">
  <source media="(prefers-color-scheme: dark)" srcset=".github/readme/hero-dark.svg">
  <source media="(max-width: 640px)" srcset=".github/readme/hero-light-narrow.svg">
  <img src=".github/readme/hero-light.svg" width="836" alt="A session with the make-the-ferry MCP server on 24 December 2026. First, next_sailings from Tsawwassen to Swartz Bay. The answer opens with: not confirmed, these times come from a third-party schedule file, check with BC Ferries, and the address of their page for the route. Then what the comparison found for this route: wrong on 119 of the 180 days compared. Then a warning that the list is probably wrong because of a public holiday, and the sailings the file expects, each marked expected. Second, leave_by for the same crossing with a 40-minute drive and a booking. It gives no time to leave. It says to leave 1 hour 20 minutes before the departure you confirm, lists what the file expects, and says how to call it again once the person has checked.">
</picture>

Neither can tell you whether the 3:00 is full. (It is. It is always full.)

Not affiliated with, endorsed by, or connected to BC Ferries. This is an unofficial tool built on a public schedule file. For anything that matters, check [bcferries.com](https://www.bcferries.com/) before you get in the car.

## Install

Node 22 or later. CI runs 22, 24 and 26 on Linux, 24 on macOS and Windows. It is not on npm; `npx` clones this repository at the tag and builds it.

Claude Code:

```sh
claude mcp add make-the-ferry -- npx -y github:ACHultman/make-the-ferry#v0.3.0
```

Claude Desktop, in `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "make-the-ferry": {
      "command": "npx",
      "args": ["-y", "github:ACHultman/make-the-ferry#v0.3.0"]
    }
  }
}
```

npm 12 does not install from git unless told to. Add `--allow-git=root` after `-y`. npm 10 and 11 need nothing, and ignore the flag if you leave it in. [More on installing](#more-on-installing) is further down.

## Tools

| Tool | What it does |
| --- | --- |
| `list_terminals` | The terminals in the schedule and where each one sails directly. |
| `next_sailings` | What the schedule file expects between two terminals. The next few from now, or a whole day if you give a date. Marked `confirmed: false`, with the address of BC Ferries' page for the route and what the comparison found for it. |
| `leave_by` | Works back from a departure to the time you have to leave: departure, minus the terminal's check-in cutoff, minus your drive, minus a buffer. Only for a departure the person has checked with BC Ferries: `sailing_time` plus `confirmed_with_operator: true`. Without those it returns the expected sailings, how long before departure to leave, and what to ask the person. No time to leave. |

All three are read-only. `leave_by` does the sum for any time the person confirms, including one the file does not list, because the file misses real sailings. The server's instructions tell the model never to set `confirmed_with_operator` on the person's behalf. That is a request, not a lock. A model that ignores it gets arithmetic on a time it made up, and the answer says the time was "confirmed", which the person can see is not true.

Every answer carries the feed version it came from, when that copy was downloaded, when it was last confirmed current, and a list of what it does not know. Expected failures (a terminal name that matches three places, a date the schedule does not cover) come back as `isError` results with enough detail for the model to fix the call.

Terminals are matched by name. "tsawwassen" is enough. "nanaimo" is three different terminals, so you get a question back instead of a guess.

## The web app

[achultman.github.io/make-the-ferry](https://achultman.github.io/make-the-ferry/) is the same thing without an assistant in the way. Pick where you are sailing from and to, and say how long it takes you to get to the terminal. It shows the sailing the file expects, what I found when I compared that route, how long before the sailing you need to leave, and a link to BC Ferries' page for the route. Check the sailing there, press "I checked", and it shows the time to leave by, counting down, with the link still beside it. If BC Ferries shows a time the file does not have, type it in.

Vehicle or on foot, with or without a reservation, a buffer of your choosing, today, tomorrow or any date the schedule covers. It remembers your last route, your favourites, any travel-time presets ("from home: 40 min") and the sailings you have confirmed in the browser's local storage and nowhere else. A confirmation is dropped six hours after the sailing.

It is a static page on GitHub Pages. There is no server behind it, no account, no analytics, no location permission, no maps API and no request to anyone but GitHub Pages. A content security policy in the page holds it to that. It installs to a home screen and works offline after the first visit.

The arithmetic is not a second implementation. The page bundles the same `findSailings`, `resolveCutoff` and `planDeparture` the MCP server calls, and a test asks a real server and the web code the same questions about the same feed at the same instant and requires the same answers, confirmed and not.

### Where its schedule comes from

Your browser never talks to BC Ferries or to the feed's host. A GitHub Actions workflow, [`site.yml`](.github/workflows/site.yml), does:

1. Four times a day, and after every push to `main` that passes CI, it downloads the GTFS feed once, through the server's own downloader.
2. It parses the feed with the server's parser and writes one small JSON file per route plus an index: 24 files, about 68 kB (19 kB gzipped) for the current feed.
3. Before anything is published it reads those files back and compares them with the feed: every terminal pair, every day the feed covers and a week either side. The current feed is 92 pairs, 140 days and 143,935 sailings. One difference fails the build.
4. It refuses a feed with fewer than half the routes, or less than half the schedule data, of what the site is serving. A truncated file looks like that.
5. It deploys the app and the data together, then opens the deployed site in a browser and checks the times on the page against the data it just built.

### When that goes wrong

- **The feed is down, or fails a check.** The site keeps the schedule it already has, with its original build time. The workflow opens one issue labelled `data-pipeline`, or updates it if it is already open, and closes it on the first run that succeeds. Scheduled runs keep trying.
- **The data gets old.** The page shows the feed's validity dates and when the data was built, next to the answer. If the data is more than 48 hours old, it says so in a box above everything else. If today is outside the feed's validity dates, it shows no times at all and links to BC Ferries.
- **The feed is about to run out, or a new timetable is about to start.** Every run checks the feed's dates. If its last day is within 14 days, or BC Ferries' next timetable starts within 14 days and the feed is still the old version, the run deploys what it has, turns red, and says so in the same `data-pipeline` issue.
- **The feed changes.** My comparison describes one feed version. When the site starts serving another, or after 31 March 2027, the page and the server stop quoting it and say "nobody has checked this one". The workflow opens an issue labelled `accuracy-check` so that I do it again. That is a job for a person: see [Doing it again](docs/accuracy.md#doing-it-again).
- **It is a public holiday.** Holidays are where the file is worst. On Christmas Day 2026 it was wrong on 9 of the 12 routes. On a BC public holiday, and inside the holiday timetables BC Ferries had published when I looked (17 to 30 December 2026, 11 to 16 February 2027, 24 to 31 March 2027), a warning box goes above the answer. Before 0.3.0 the warning covered four days before a holiday to three days after, which was a guess.
- **You are offline.** You get the last schedule your browser downloaded, marked offline with its build time, and the same 48 hour rule.
- **Your phone's clock is wrong.** If the clock is behind the time the data was built, the page says the clock looks wrong instead of counting down from it.
- **A new version of the app.** The service worker caches the page and its code, never the schedule. A new version waits until you press Reload on the notice it shows. It does not swap code under a page you are reading.

The failure path can be rehearsed: run the Site workflow by hand with a `feed_url` that does not answer. The site keeps its data, the issue opens, and the next ordinary run closes it.

GitHub may delay or skip scheduled runs, and it disables schedules in a repository with no activity for 60 days. The 48 hour warning exists for those days.

### Its limits

Everything under [What it cannot know](#what-it-cannot-know) applies. "I checked" is your word. The page cannot see BC Ferries' site and does not try. The link goes to their page for the route, not for the date, so you pick the date there. For routes I have not opened myself it goes to their list of schedules. It also has no idea where you are: the travel time is whatever you type. Times are shown in Pacific time whatever your phone is set to, and the page says so when your phone is set to something else. I have tested it in Chromium, Firefox and WebKit through Playwright, at phone and desktop sizes. I have not tested the install prompt on a physical iPhone or Android phone, and I have not yet stood at a terminal with it.

## What it looks like

Real output, captured over stdio against the live feed on 24 December 2026 at about 17:15 in Vancouver.

```
> next_sailings {"from":"tsawwassen","to":"swartz bay","limit":4}
Vancouver (Tsawwassen) to Victoria (Swartz Bay), from Thu 24 Dec 17:16

Not confirmed. These times come from a third-party schedule file, not from BC Ferries. Check with BC Ferries before anyone leaves: https://www.bcferries.com/routes-fares/schedules/seasonal/TSA-SWB
This route: Compared with BC Ferries' site on 2026-12-24. Wrong on 119 of the 180 days I compared, ordinary weeks included. It lists sailings that do not run and leaves out ones that do.

Public holiday: this list is probably wrong. Fri 25 Dec is Christmas Day. On Christmas Day and New Year's Day the schedule file I read was wrong on 9 of the 12 routes I compared: it listed sailings that did not run. Use BC Ferries' own schedule for this date.

18:00 expected, arrives 19:35 (1 h 35 min)
19:00 expected, arrives 20:35 (1 h 35 min)
21:00 expected, arrives 22:35 (1 h 35 min)
Fri 25 Dec:
07:00 expected, arrives 08:35 (1 h 35 min)

Times from the schedule file are expected, not confirmed. When I compared it with BC Ferries' site on 24 December 2026 it was wrong about the busiest route on most days.
Scheduled times only. No delays, cancellations, or how full a sailing is.
This feed version carries no date-specific exceptions, so holiday changes will not show.
Source: BC Ferries GTFS schedule feed, version "UTC: 26-Nov-2026 18:27", last checked just now.
```

That first line is an 18:00. BC Ferries' page had no 18:00 that day.

```
> leave_by {"from":"tsawwassen","to":"swartz bay","drive_minutes":40,"has_booking":true}
Vancouver (Tsawwassen) to Victoria (Swartz Bay), driving on, with a booking.

Not confirmed. These times come from a third-party schedule file, not from BC Ferries. Check with BC Ferries before anyone leaves: https://www.bcferries.com/routes-fares/schedules/seasonal/TSA-SWB
This route: Compared with BC Ferries' site on 2026-12-24. Wrong on 119 of the 180 days I compared, ordinary weeks included. It lists sailings that do not run and leaves out ones that do.

Holiday timetable: this list is probably wrong. BC Ferries runs a separate timetable from Thu 17 Dec to Wed 30 Dec, around Christmas Day. The schedule file I read had the ordinary one for those dates on the busiest routes: sailings were added, moved and missing. Use BC Ferries' own schedule for this date.

No time to leave yet, because no sailing has been confirmed.
You need to leave 1 h 20 min before the departure you confirm.

What the file expects:
18:00 expected, and too late to make if it runs as listed
19:00 expected
21:00 expected

Ask the person to open https://www.bcferries.com/routes-fares/schedules/seasonal/TSA-SWB, find their sailing for the date, and tell you its departure time. Then call leave_by again with that time as sailing_time and confirmed_with_operator: true.

Working: departure, minus 30 min cutoff, minus 40 min drive, minus 10 min buffer.
Booking check-in for vehicles at Vancouver (Tsawwassen) opens 60 and closes 30 minutes before the scheduled departure. (BC Ferries' site, as read 2026-12-24. Not live.)

Times from the schedule file are expected, not confirmed. When I compared it with BC Ferries' site on 24 December 2026 it was wrong about the busiest route on most days.
Scheduled times only. No delays, cancellations, or how full a sailing is.
This feed version carries no date-specific exceptions, so holiday changes will not show.
Source: BC Ferries GTFS schedule feed, version "UTC: 26-Nov-2026 18:27", last checked just now.
```

On Boxing Day BC Ferries ran a 12:00 from Tsawwassen that the file does not have. Once the person has read that on BC Ferries' page:

```
> leave_by {"from":"tsawwassen","to":"swartz bay","drive_minutes":40,"has_booking":true,"date":"2026-12-26","sailing_time":"12:00","confirmed_with_operator":true}
Vancouver (Tsawwassen) to Victoria (Swartz Bay), driving on, with a booking.

The Sat 26 Dec 12:00 sailing, which you confirmed with BC Ferries.
Leave by Sat 26 Dec 10:40. That is in 41 h 23 min. Not before Sat 26 Dec 10:20, or you arrive before check-in opens.
The schedule file does not list this sailing. It has missed real sailings before, so the sum uses the time you confirmed.

Working: departure, minus 30 min cutoff, minus 40 min drive, minus 10 min buffer.
Booking check-in for vehicles at Vancouver (Tsawwassen) opens 60 and closes 30 minutes before the scheduled departure. (BC Ferries' site, as read 2026-12-24. Not live.)

If it has been a while since you checked, check again: https://www.bcferries.com/routes-fares/schedules/seasonal/TSA-SWB

Scheduled times only. No delays, cancellations, or how full a sailing is.
This feed version carries no date-specific exceptions, so holiday changes will not show.
Source: BC Ferries GTFS schedule feed, version "UTC: 26-Nov-2026 18:27", last checked just now.
```

A route that matched on every day I compared gets the same treatment. A good record is not a confirmation.

```
> leave_by {"from":"horseshoe bay","to":"langdale","drive_minutes":25,"date":"2027-01-14"}
Horseshoe Bay (Vancouver) to Langdale (Gibsons), driving on, without a booking.

Not confirmed. These times come from a third-party schedule file, not from BC Ferries. Check with BC Ferries before anyone leaves: https://www.bcferries.com/routes-fares/schedules/seasonal/HSB-LNG
This route: Compared with BC Ferries' site on 2026-12-24. The same on all 82 days I compared, Christmas Day and New Year's Day included.

No time to leave yet, because no sailing has been confirmed.
You need to leave 45 min before the departure you confirm.

What the file expects:
Thu 14 Jan 07:30 expected
Thu 14 Jan 09:50 expected
Thu 14 Jan 12:10 expected
...
```

```
> next_sailings {"from":"nanaimo","to":"vancouver"}  [isError]
"nanaimo" could be more than one departure terminal: Departure Bay (Nanaimo) (departure-bay-nanaimo); Duke Point (duke-point); Nanaimo Harbour (nanaimo-harbour). Say which.
```

The same answers come back as `structuredContent` with ISO 8601 timestamps (`2026-12-24T19:00:00-07:00`), the cutoff rule and its source, a `source` block, and the fields that carry the finding. From the unconfirmed `leave_by` above:

```json
{
  "status": "needs_confirmation",
  "lead_minutes": 80,
  "plan": null,
  "check_url": "https://www.bcferries.com/routes-fares/schedules/seasonal/TSA-SWB",
  "accuracy": {
    "record": "wrong_on_ordinary_days",
    "finding": "Compared with BC Ferries' site on 2026-12-24. Wrong on 119 of the 180 days I compared, ordinary weeks included. It lists sailings that do not run and leaves out ones that do.",
    "checked_on": "2026-12-24",
    "current": true,
    "report_url": "https://github.com/ACHultman/make-the-ferry/blob/main/docs/accuracy.md"
  },
  "holiday_warning": {
    "kind": "holiday_timetable",
    "holiday": "Christmas Day",
    "holiday_date": "2026-12-25",
    "title": "Holiday timetable: this list is probably wrong",
    "detail": "BC Ferries runs a separate timetable from Thu 17 Dec to Wed 30 Dec, around Christmas Day. The schedule file I read had the ordinary one for those dates on the busiest routes: sailings were added, moved and missing. Use BC Ferries' own schedule for this date."
  },
  "source": {
    "name": "BC Ferries GTFS schedule feed",
    "publisher": "Trillium Solutions, Inc.",
    "url": "https://data.trilliumtransit.com/gtfs/bcferries-bc-ca/bcferries-bc-ca.zip",
    "license": "not stated by the publisher",
    "feed_version": "UTC: 26-Nov-2026 18:27",
    "valid_from": "2026-11-26",
    "valid_to": "2027-03-31",
    "downloaded_at": "2026-12-24T17:16:35-07:00",
    "last_checked_at": "2026-12-24T17:16:35-07:00",
    "last_modified": "2026-11-26T11:45:53-07:00",
    "age_minutes": 0,
    "stale": false,
    "stale_reason": null
  }
}
```

`accuracy.record` is one of `matched`, `wrong_on_holidays`, `wrong_on_ordinary_days` and `not_checked`. Once confirmed, `status` is `confirmed` and `plan` holds `leave_by`, `leave_in_minutes`, `verdict` and `in_feed`.

## More on installing

Anything else that speaks MCP over stdio: run `npx -y github:ACHultman/make-the-ferry#v0.3.0`, or clone, `npm install`, and point your client at `node dist/index.js`. `--version` prints the version and exits. `--help` lists the settings.

**Pinning.** `#v0.3.0` is a tag, and it is what I would use. Without it you get whatever `main` is on the day npm's cache is cold. To pin a commit instead, use a short SHA: the first twelve characters, from the release page. A full 40-character SHA fails under `npx` on npm 10 with "GitFetcher requires an Arborist constructor to pack a tarball". npm 11 and 12 accept it. Releases are listed in [CHANGELOG.md](CHANGELOG.md).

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
`https://data.trilliumtransit.com/gtfs/bcferries-bc-ca/bcferries-bc-ca.zip`. The feed names Trillium Solutions as its publisher and BC Ferries as the agency, and the [Mobility Database](https://mobilitydatabase.org/feeds/gtfs/mdb-690) lists it as the official feed. It is one 75 kB zip that changes every two to eight weeks. Official does not mean right: see the top of this page.

The feed does not state a licence. Its `feed_license` field is empty and I have not found terms for it anywhere else. I am treating it as what it appears to be, a file put at a public URL so that trip planners can read it, and behaving accordingly:

- One download, kept on disk. After six hours the server asks the origin whether the file has changed (a conditional request, usually answered with a 304 and no body). In normal use that is a handful of tiny requests a day.
- A 15 second timeout, three attempts at most, and a ten minute wait after a failed refresh before trying again. A download is abandoned at 25 MB.
- A User-Agent that says what this is and where to find it: `make-the-ferry/0.3.0 (+https://github.com/ACHultman/make-the-ferry)`.
- If the origin is unreachable and there is a copy on disk, you get the copy, marked `stale`, with the reason.
- The web app's data build is one more reader of the same kind: one GET of the feed per run, four scheduled runs a day plus one per push to `main`, with the same User-Agent, timeout and retry limit. Browsers never contact the feed's host.
- The zip itself is not redistributed here, apart from a trimmed copy of eight routes in `test/fixtures` so the tests can run offline. What the site does publish is derived from it: terminal names, route names and sailing times, as JSON, with the feed's version, validity dates and URL attached. The page names the feed, its publisher and the agency, and says that no licence is stated.

That last point is a judgement call, so here is what I checked on 24 December 2026. The feed's own `feed_license` is empty. The Mobility Database entry lists it as the official feed and gives no licence. Transitland's catalogue record for the feed marks derived products as allowed and attribution as not required, which is their reading, not the publisher's. Trillium's terms for the agencies it hosts say the data goes in a publicly searchable and accessible directory. The terms page on bcferries.com has a copyright line and nothing about schedule data. I found no statement that forbids republishing schedule times and none that grants it in so many words.

If you publish this feed and would rather I did something differently, open an issue and I will. That includes taking the site's data down.

**Check-in cutoffs** are not in any feed. BC Ferries publishes them per terminal, and they differ. I transcribed the ones below by hand from BC Ferries' schedule pages, which repeat the departure terminal's check-in rules, and `leave_by` reports the page and the date every time it uses one. For any other terminal it assumes 30 minutes with a booking and 10 without, says that it is assuming, and takes a `cutoff_minutes` override.

| Terminal | As read |
| --- | --- |
| Tsawwassen | 2026-12-24 |
| Swartz Bay (to Tsawwassen) | 2026-12-24 |
| Horseshoe Bay | 2026-12-24 |
| Departure Bay | 2026-12-24 |
| Duke Point | 2026-12-24 |
| Langdale | 2026-12-24 |
| Bowen Island (no booking: closes 2 minutes before) | 2026-12-24 |
| Port Hardy and Prince Rupert, to each other (with a booking: closes 90 minutes before) | 2026-12-24 |

The last two are new in 0.3.0. For Port Hardy the old assumption was 30 minutes, an hour too late.

**What no code here reads** is bcferries.com itself. Its robots.txt disallows the schedule pages (`/routes-fares`, `/seasonal-schedules`) and asks crawlers for one request per ten seconds, between 09:00 and 12:00 UTC only. That is what it said when I read it on 24 December 2026. The site also sits behind a bot check that turns away anything that is not a browser. Both of those are a no, and I took them as one. The unofficial APIs that scrape the site for live conditions have the same problem at one remove, so this does not use them either.

That is also why there is no automatic accuracy check, and why the app asks you to look at their page instead of looking for you. The comparison at the top was a one-off: about 28 pages, read once in an ordinary browser at a person's pace, and typed out into [`docs/accuracy/`](docs/accuracy/). [How I read them](docs/accuracy.md#how-i-read-bc-ferries-pages) says exactly what that was.

## What it cannot know

- **How full a sailing is.** That lives on the operator's current conditions page and nowhere I can legitimately read. Making the cutoff without a booking gets you in the line-up, not on the boat.
- **Delays and cancellations.** Weather, mechanical trouble, a crew shortage: none of it is in a schedule.
- **Whether a sailing in its list runs.** This is the one that matters. See the top of this page. The file was wrong on about a third of the route-dates I compared, and on most days for Tsawwassen to Swartz Bay.
- **Whether a sailing missing from its list runs.** Same file, same problem. `leave_by` and the web app both take a time you read on BC Ferries' page instead.
- **Holiday schedules.** The feed carries no date-specific exceptions. On Christmas Day 2026 it described an ordinary Friday and was wrong on 9 of 12 routes. Both the server and the app warn on a public holiday and inside the operator's holiday timetables I have on record. Neither knows what the holiday timetable is.
- **Whether my comparison still holds.** It is dated 24 December 2026 and covers one feed version, to 31 March 2027. After either changes, the answer is "nobody has checked".
- **Traffic.** `drive_minutes` is yours. So is being wrong about the tunnel.
- **Connections.** Direct sailings only. It will tell you Tsawwassen does not sail to Horseshoe Bay; it will not route you through Nanaimo.
- **Fares**, or cutoffs at terminals other than the ones in the table above.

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

The Playwright suite runs in Chromium, Firefox and WebKit at a phone and a desktop size. It covers the unconfirmed and confirmed answer, a typed-in time, each kind of route record, public holidays, offline, old and out-of-date data, a schedule that changes under an open page, the service worker's update flow, six device time zones, the days the clocks used to change, and an axe scan of each state in light and dark. The app is plain TypeScript and DOM calls, bundled with esbuild: about 73 kB of HTML, CSS and JavaScript, 25 kB gzipped.

Unit tests run against a recorded, trimmed copy of the feed and a small invented one for the cases the real feed does not contain this season (a three-stop route, calendar exceptions, a by-request stop). `test/no-network.ts` makes any stray network call fail. `scripts/trim-feed.mjs` regenerates the fixture from a full feed. `scripts/accuracy-compare.mjs` compares a feed with BC Ferries' tables as typed out in `docs/accuracy/`, and a test holds the numbers in `src/accuracy.ts` to what it produces.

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
