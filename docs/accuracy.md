# How accurate is the schedule file?

Not accurate enough to tell someone when to leave the house. This is how I know.

Checked on **24 December 2026**. Feed version `UTC: 26-Nov-2026 18:27`, which covers 26 November 2026 to 31 March 2027.

## The short version

I compared the schedule file this project reads with BC Ferries' own schedule pages, for twelve routes, both directions, on eleven dates.

- **218 route-dates compared. 142 the same. 76 different.**
- On the busiest route, Tsawwassen to Swartz Bay, the file was right on 5 of 22. It was wrong in ordinary weeks, not only at Christmas.
- On Christmas Day it was wrong on 9 of the 12 routes. It listed sailings that did not run.
- Two routes were the same on every day I compared: Horseshoe Bay to Langdale, and Earls Cove to Saltery Bay.

Then I compared every day of every table I had read, from 24 December to the end of the feed. That is 1,526 direction-days. 1,139 were the same.

| Route | BC Ferries' page | Direction-days compared | The same | Verdict |
| --- | --- | --- | --- | --- |
| Tsawwassen to Swartz Bay | TSA-SWB | 180 | 61 | Unreliable. Wrong in ordinary weeks. |
| Tsawwassen to Duke Point | TSA-DUK | 196 | 186 | Reliable on ordinary days. Wrong 25 to 28 December and 1 January. |
| Horseshoe Bay to Departure Bay | HSB-NAN | 82 | 76 | Sometimes wrong. A Saturday 19:05 in January that does not sail. |
| Horseshoe Bay to Langdale | HSB-LNG | 82 | 82 | Reliable, as far as I looked. |
| Horseshoe Bay to Bowen Island | HSB-BOW | 196 | 190 | Reliable on ordinary days. Wrong on four public holidays. |
| Swartz Bay to Fulford Harbour | SWB-FUL | 48 | 44 | Reliable on ordinary days. Wrong on 25 December and 1 January. |
| Crofton to Vesuvius Bay | CFT-VES | 48 | 28 | Unreliable. The 22:00 from Crofton is missing on most days. |
| Nanaimo Harbour to Gabriola Island | NAH-GAB | 196 | 192 | Reliable on ordinary days. Wrong on 25 December and 1 January. |
| Comox to Powell River | CMX-PWR | 196 | 192 | Reliable on ordinary days. Wrong on 25 December and 1 January. |
| Earls Cove to Saltery Bay | ERL-SLT | 22 | 22 | Reliable, as far as I looked. |
| Tsawwassen to Long Harbour (Southern Gulf Islands) | TSA-PLH | 196 | 0 | Unreliable. The file lists the route leg by leg. |
| Port Hardy to Prince Rupert (Inside Passage) | PPH-PPR | 84 | 66 | Unreliable. The file has none of the through sailings. |

"Direction-days" counts each direction of a route on each day once. "The same" means the same list of departure times, to the minute.

## What kind of wrong

Three kinds, and they matter differently.

**Wrong on public holidays.** Predictable. On 25 December and 1 January the operator drops the first sailing or two on most routes, and on the big routes it runs a different timetable for the whole holiday period. The file has none of it. `calendar_dates.txt`, where a GTFS feed puts exceptions for particular dates, has a header and no rows. The operator's pages are full of "Only on" and "Not available on" notes against single sailings.

**Wrong in the operator's holiday timetables.** Mostly predictable. BC Ferries splits the season into periods. The file has the same period boundaries for Tsawwassen to Swartz Bay as the operator's page does: 17 to 30 December, 31 December to 10 February, 11 to 16 February, 17 February to 23 March, 24 to 31 March. So someone encoded the periods. But four of those five periods carry the same 22 trips, and the operator's tables differ between them.

**Wrong in ordinary weeks.** Not predictable, and this is the one that decides it. On Tuesday 12 January 2027, nowhere near a holiday, the file lists a 10:00 and a 14:00 from Tsawwassen that BC Ferries does not. Someone who trusted it would leave for a sailing that does not exist and wait two hours for the next. The same thing happens in the other direction, and on Saturdays. From 17 February the two agree again.

By kind of date, in the sample:

| Kind of date | Route-dates | The same |
| --- | --- | --- |
| Thursday 24 December, inside the holiday timetable | 24 | 19 |
| Christmas Day | 24 | 7 |
| Boxing Day | 24 | 18 |
| Monday 28 December, inside the holiday timetable | 24 | 17 |
| New Year's Day | 24 | 7 |
| Ordinary Tuesday, 12 January | 22 | 16 |
| Ordinary Saturday, 16 January | 22 | 16 |
| Ordinary Thursday, 21 January | 18 | 15 |
| Family Day, 15 February | 12 | 7 |
| Ordinary Tuesday in a later period, 2 March | 12 | 10 |
| Ordinary Saturday in a later period, 6 March | 12 | 10 |

The ordinary days that differ are Tsawwassen to Swartz Bay, the Southern Gulf Islands, the Inside Passage, Crofton, and one Saturday sailing from Horseshoe Bay to Departure Bay. Take those five away and ordinary days matched every time. I did not build the product on that, because the first of those five is the route most people will open it for.

One thing the file gets right that I did not expect: the operator lists some sailings as "dangerous goods only", with no passengers. The file leaves all of them out.

## What I changed because of this

No time from the file is an answer until a person has checked it with BC Ferries.

- The web app shows what the file expects, what this comparison found for the route, and a link to BC Ferries' page for that route. It shows how long before the sailing you need to leave. It does not show a time to leave until you press "I checked".
- If BC Ferries shows a sailing the file does not have, you type the time in and get the same sum.
- The MCP server does the same. `next_sailings` calls its times `expected_sailings`. `leave_by` gives no time to leave without `confirmed_with_operator: true` and a `sailing_time`.
- The old holiday warning covered four days before a public holiday to three days after. That was a guess. It is now the public holiday itself, plus the operator's own holiday periods as I read them on the day: 17 to 30 December 2026, 11 to 16 February 2027, 24 to 31 March 2027.
- The numbers above live in `src/accuracy.ts`, with the date and the feed version. When the feed version changes, or after 31 March 2027, both the app and the server stop quoting them and say nobody has checked. A test fails if those numbers stop matching what the comparison produces.

I considered taking the bad routes out. I did not, because a missing route reads as "no ferry", and the arithmetic is still useful once you have the real time.

## The feed

- **Who makes it.** `feed_info.txt` names Trillium Solutions, Inc. as publisher, with the contact `support+bcferries-bc-ca@trilliumtransit.com`. `agency.txt` names BC Ferries. The [Mobility Database](https://mobilitydatabase.org/feeds/gtfs/mdb-690) lists it as the official feed. It states no licence.
- **How it encodes seasons.** 126 services in `calendar.txt`, each with a start date, an end date and days of the week. A seasonal change is a new set of services with new dates. There are no date exceptions at all.
- **How often it changes.** The file I downloaded was last modified on 26 November 2026 at 18:45 GMT (ETag `"126ff-661325a63a2b9"`, 75,519 bytes, sha256 `c314c34d…66ad`). The Mobility Database holds ten versions between 10 April and 27 November 2026: 10 April, 14 May, 27 May, 24 July, 21 August, 28 September, 10 October, 13 November, 25 November, 27 November. So a new file every two to eight weeks, bunched around timetable changes. Two of those versions claimed to be valid from 2000 to 2050. The database gave the feed its "seal of reliability" on 27 August and took it away on 9 September.
- **How current it was.** The file had not changed for four weeks. BC Ferries' schedule pages said "Last updated: Dec 24, 2026".
- **This repository's own history.** None worth the name. The site's data build first ran on 24 December 2026.

## Check-in cutoffs

I read the check-in rules on the same pages. `src/cutoffs.ts` had six terminals. All six still matched. Three things changed:

| Terminal | What the page says | What changed |
| --- | --- | --- |
| Tsawwassen, Swartz Bay, Horseshoe Bay, Duke Point, Langdale | As in `src/cutoffs.ts` | Nothing. The date read is now 2026-12-24. |
| Departure Bay | "Arrive 30 to 60 minutes prior", and two lines later that check-in opens 120 minutes prior | Nothing. I kept 60, because arriving before check-in opens does not help you. |
| Bowen Island (Snug Cove) | Check-in closes 2 minutes before departure | Added. The app assumed 10. |
| Port Hardy, Prince Rupert | With a booking, check-in opens 120 and closes 90 minutes before. Without, it closes 20 before. "Bookings are strongly recommended for this route." | Added. The app assumed 30, which would have had you arrive an hour after check-in closed. |

Reservations: vehicles from Horseshoe Bay to Departure Bay must be booked and paid in advance, which the app already refused to plan without one. Port Hardy to Prince Rupert is the other route where turning up without a booking is a bad plan.

Time zone: the operator's pages give times with no zone, and every terminal is in the Pacific zone. The times in the file are the same wall-clock times as on the pages. So "all times are Pacific" holds. The file's `agency_timezone` says `America/Los_Angeles`, which has been an hour off Vancouver since 1 November 2026. This project ignores it and reads the times as Vancouver's.

## What I could not check

- **The next season.** BC Ferries' pages stopped at 31 March 2027, the same day the feed does. I could not compare anything after it.
- **24 to 31 March 2027** on Tsawwassen to Swartz Bay. The period is on the operator's picker. I did not read its table.
- **Most of the network.** Twelve routes of about twenty-five. The rest say "I have not compared this route".
- **Real sailings.** A published schedule is not a boat. I compared two documents.
- **Transitland's history of the feed.** Their page would not load for me.
- **Whether the link for each route still works next season.** The addresses are the ones I opened on the day.

## How I read BC Ferries' pages

bcferries.com's `robots.txt` disallows `/routes-fares` and `/seasonal-schedules` to robots, and asks for ten seconds between requests. This project has always taken that as a no to scraping, and still does. Nothing in the server, the web app or the build fetches a page from bcferries.com.

For this comparison the pages were read once, in an ordinary desktop browser, by an AI assistant working for me at the pace of a person: about 28 pages, ten seconds or more apart, cookie banner left alone, no bot check bypassed, no hidden API. What was read is typed out in [`accuracy/operator-tables-2026-12-24.txt`](accuracy/operator-tables-2026-12-24.txt). That is a one-off, with a person's volume, and I am saying so here because it is a line someone else might draw differently.

There is no scheduled accuracy check and there will not be one. The site's terms page is about carriage and says nothing either way about automated reading. `robots.txt` does, and it says no.

## Doing it again

When the feed changes, the Site workflow opens an issue labelled `accuracy-check`. Then:

1. Open `https://www.bcferries.com/routes-fares/schedules/seasonal/<CODE>` for each route in a browser. Pick each period on the page. Write the tables into a new file beside `docs/accuracy/operator-tables-2026-12-24.txt`, in the same format. The format is described at the top of that file.
2. Download the feed once. `npm run build`.
3. `node scripts/accuracy-compare.mjs feed.zip docs/accuracy/<your file>.txt`
4. Put the per-route numbers, the feed version, the dates and the operator's holiday periods into `src/accuracy.ts`. Replace the tables below with what the script printed. `npm test` fails until the record and the tables agree for the routes in the test fixture.
5. Read the check-in text on the same pages and update `src/cutoffs.ts`.

Do step 1 by hand. It takes about half an hour.

## Every comparison

Generated by `scripts/accuracy-compare.mjs` from the feed downloaded on 24 December 2026 and the tables read the same day. Terminal names are the feed's.

### Sample dates

| Route and direction | Date | Kind of date | In feed | Published | Difference |
| --- | --- | --- | --- | --- | --- |
| Vancouver (Tsawwassen) to Victoria (Swartz Bay) | Thu 24 Dec 2026 | the day of the check, holiday timetable | 11 | 12 | feed has, operator does not: 18:00; operator has, feed lacks: 08:00 12:00 |
| Vancouver (Tsawwassen) to Victoria (Swartz Bay) | Fri 25 Dec 2026 | Christmas Day | 11 | 8 | feed has, operator does not: 10:00 14:00 18:00 |
| Vancouver (Tsawwassen) to Victoria (Swartz Bay) | Sat 26 Dec 2026 | Boxing Day | 10 | 16 | operator has, feed lacks: 06:00 08:00 12:00 16:00 18:00 20:00 |
| Vancouver (Tsawwassen) to Victoria (Swartz Bay) | Mon 28 Dec 2026 | holiday timetable | 10 | 16 | operator has, feed lacks: 08:00 12:00 16:00 18:00 20:00 22:00 |
| Victoria (Swartz Bay) to Vancouver (Tsawwassen) | Thu 24 Dec 2026 | the day of the check, holiday timetable | 10 | 12 | feed has, operator does not: 16:00; operator has, feed lacks: 08:00 10:00 14:00 |
| Victoria (Swartz Bay) to Vancouver (Tsawwassen) | Fri 25 Dec 2026 | Christmas Day | 11 | 8 | feed has, operator does not: 08:00 12:00 16:00 |
| Victoria (Swartz Bay) to Vancouver (Tsawwassen) | Sat 26 Dec 2026 | Boxing Day | 10 | 16 | operator has, feed lacks: 06:00 10:00 14:00 16:00 18:00 20:00 |
| Victoria (Swartz Bay) to Vancouver (Tsawwassen) | Mon 28 Dec 2026 | holiday timetable | 9 | 16 | operator has, feed lacks: 08:00 10:00 14:00 16:00 18:00 20:00 22:00 |
| Vancouver (Tsawwassen) to Victoria (Swartz Bay) | Fri 1 Jan 2027 | New Year's Day | 11 | 10 | feed has, operator does not: 10:00 |
| Vancouver (Tsawwassen) to Victoria (Swartz Bay) | Tue 12 Jan 2027 | ordinary Tuesday | 10 | 8 | feed has, operator does not: 10:00 14:00 |
| Vancouver (Tsawwassen) to Victoria (Swartz Bay) | Sat 16 Jan 2027 | ordinary Saturday | 10 | 8 | feed has, operator does not: 10:00 14:00 |
| Vancouver (Tsawwassen) to Victoria (Swartz Bay) | Thu 21 Jan 2027 | ordinary Thursday | 11 | 10 | feed has, operator does not: 10:00 |
| Victoria (Swartz Bay) to Vancouver (Tsawwassen) | Fri 1 Jan 2027 | New Year's Day | 11 | 10 | feed has, operator does not: 08:00 |
| Victoria (Swartz Bay) to Vancouver (Tsawwassen) | Tue 12 Jan 2027 | ordinary Tuesday | 9 | 8 | feed has, operator does not: 12:00 |
| Victoria (Swartz Bay) to Vancouver (Tsawwassen) | Sat 16 Jan 2027 | ordinary Saturday | 10 | 8 | feed has, operator does not: 08:00 12:00 |
| Victoria (Swartz Bay) to Vancouver (Tsawwassen) | Thu 21 Jan 2027 | ordinary Thursday | 10 | 10 | same |
| Vancouver (Tsawwassen) to Victoria (Swartz Bay) | Tue 2 Mar 2027 | ordinary Tuesday, later period | 10 | 10 | same |
| Vancouver (Tsawwassen) to Victoria (Swartz Bay) | Sat 6 Mar 2027 | ordinary Saturday, later period | 10 | 10 | same |
| Victoria (Swartz Bay) to Vancouver (Tsawwassen) | Tue 2 Mar 2027 | ordinary Tuesday, later period | 10 | 10 | same |
| Victoria (Swartz Bay) to Vancouver (Tsawwassen) | Sat 6 Mar 2027 | ordinary Saturday, later period | 10 | 10 | same |
| Vancouver (Tsawwassen) to Victoria (Swartz Bay) | Mon 15 Feb 2027 | Family Day | 10 | 15 | operator has, feed lacks: 08:00 12:00 16:00 18:00 22:00 |
| Victoria (Swartz Bay) to Vancouver (Tsawwassen) | Mon 15 Feb 2027 | Family Day | 9 | 15 | operator has, feed lacks: 08:00 10:00 14:00 16:00 18:00 20:00 |
| Horseshoe Bay (Vancouver) to Departure Bay (Nanaimo) | Thu 24 Dec 2026 | the day of the check, holiday timetable | 8 | 8 | same |
| Horseshoe Bay (Vancouver) to Departure Bay (Nanaimo) | Fri 25 Dec 2026 | Christmas Day | 8 | 8 | same |
| Horseshoe Bay (Vancouver) to Departure Bay (Nanaimo) | Sat 26 Dec 2026 | Boxing Day | 8 | 8 | same |
| Horseshoe Bay (Vancouver) to Departure Bay (Nanaimo) | Mon 28 Dec 2026 | holiday timetable | 8 | 8 | same |
| Horseshoe Bay (Vancouver) to Departure Bay (Nanaimo) | Fri 1 Jan 2027 | New Year's Day | 8 | 8 | same |
| Departure Bay (Nanaimo) to Horseshoe Bay (Vancouver) | Thu 24 Dec 2026 | the day of the check, holiday timetable | 8 | 8 | same |
| Departure Bay (Nanaimo) to Horseshoe Bay (Vancouver) | Fri 25 Dec 2026 | Christmas Day | 8 | 8 | same |
| Departure Bay (Nanaimo) to Horseshoe Bay (Vancouver) | Sat 26 Dec 2026 | Boxing Day | 8 | 8 | same |
| Departure Bay (Nanaimo) to Horseshoe Bay (Vancouver) | Mon 28 Dec 2026 | holiday timetable | 8 | 8 | same |
| Departure Bay (Nanaimo) to Horseshoe Bay (Vancouver) | Fri 1 Jan 2027 | New Year's Day | 8 | 8 | same |
| Horseshoe Bay (Vancouver) to Departure Bay (Nanaimo) | Tue 12 Jan 2027 | ordinary Tuesday | 7 | 7 | same |
| Horseshoe Bay (Vancouver) to Departure Bay (Nanaimo) | Sat 16 Jan 2027 | ordinary Saturday | 8 | 7 | feed has, operator does not: 19:05 |
| Horseshoe Bay (Vancouver) to Departure Bay (Nanaimo) | Thu 21 Jan 2027 | ordinary Thursday | 7 | 7 | same |
| Departure Bay (Nanaimo) to Horseshoe Bay (Vancouver) | Tue 12 Jan 2027 | ordinary Tuesday | 7 | 7 | same |
| Departure Bay (Nanaimo) to Horseshoe Bay (Vancouver) | Sat 16 Jan 2027 | ordinary Saturday | 7 | 7 | same |
| Departure Bay (Nanaimo) to Horseshoe Bay (Vancouver) | Thu 21 Jan 2027 | ordinary Thursday | 7 | 7 | same |
| Vancouver (Tsawwassen) to Duke Point | Thu 24 Dec 2026 | the day of the check, holiday timetable | 8 | 8 | same |
| Vancouver (Tsawwassen) to Duke Point | Fri 25 Dec 2026 | Christmas Day | 8 | 4 | feed has, operator does not: 05:15 07:45 20:15 22:45 |
| Vancouver (Tsawwassen) to Duke Point | Sat 26 Dec 2026 | Boxing Day | 6 | 7 | operator has, feed lacks: 11:30 |
| Vancouver (Tsawwassen) to Duke Point | Mon 28 Dec 2026 | holiday timetable | 8 | 9 | operator has, feed lacks: 11:30 |
| Duke Point to Vancouver (Tsawwassen) | Thu 24 Dec 2026 | the day of the check, holiday timetable | 8 | 8 | same |
| Duke Point to Vancouver (Tsawwassen) | Fri 25 Dec 2026 | Christmas Day | 8 | 4 | feed has, operator does not: 05:15 07:45 20:15 22:45 |
| Duke Point to Vancouver (Tsawwassen) | Sat 26 Dec 2026 | Boxing Day | 6 | 8 | operator has, feed lacks: 09:00 14:00 |
| Duke Point to Vancouver (Tsawwassen) | Mon 28 Dec 2026 | holiday timetable | 8 | 10 | operator has, feed lacks: 09:00 14:00 |
| Vancouver (Tsawwassen) to Duke Point | Fri 1 Jan 2027 | New Year's Day | 8 | 4 | feed has, operator does not: 05:15 07:45 20:15 22:45 |
| Vancouver (Tsawwassen) to Duke Point | Tue 12 Jan 2027 | ordinary Tuesday | 8 | 8 | same |
| Vancouver (Tsawwassen) to Duke Point | Sat 16 Jan 2027 | ordinary Saturday | 6 | 6 | same |
| Vancouver (Tsawwassen) to Duke Point | Thu 21 Jan 2027 | ordinary Thursday | 8 | 8 | same |
| Vancouver (Tsawwassen) to Duke Point | Mon 15 Feb 2027 | Family Day | 8 | 8 | same |
| Vancouver (Tsawwassen) to Duke Point | Tue 2 Mar 2027 | ordinary Tuesday, later period | 8 | 8 | same |
| Vancouver (Tsawwassen) to Duke Point | Sat 6 Mar 2027 | ordinary Saturday, later period | 6 | 6 | same |
| Duke Point to Vancouver (Tsawwassen) | Fri 1 Jan 2027 | New Year's Day | 8 | 4 | feed has, operator does not: 05:15 07:45 20:15 22:45 |
| Duke Point to Vancouver (Tsawwassen) | Tue 12 Jan 2027 | ordinary Tuesday | 8 | 8 | same |
| Duke Point to Vancouver (Tsawwassen) | Sat 16 Jan 2027 | ordinary Saturday | 6 | 6 | same |
| Duke Point to Vancouver (Tsawwassen) | Thu 21 Jan 2027 | ordinary Thursday | 8 | 8 | same |
| Duke Point to Vancouver (Tsawwassen) | Mon 15 Feb 2027 | Family Day | 8 | 8 | same |
| Duke Point to Vancouver (Tsawwassen) | Tue 2 Mar 2027 | ordinary Tuesday, later period | 8 | 8 | same |
| Duke Point to Vancouver (Tsawwassen) | Sat 6 Mar 2027 | ordinary Saturday, later period | 6 | 6 | same |
| Horseshoe Bay (Vancouver) to Langdale (Gibsons) | Thu 24 Dec 2026 | the day of the check, holiday timetable | 8 | 8 | same |
| Horseshoe Bay (Vancouver) to Langdale (Gibsons) | Fri 25 Dec 2026 | Christmas Day | 7 | 7 | same |
| Horseshoe Bay (Vancouver) to Langdale (Gibsons) | Sat 26 Dec 2026 | Boxing Day | 8 | 8 | same |
| Horseshoe Bay (Vancouver) to Langdale (Gibsons) | Mon 28 Dec 2026 | holiday timetable | 8 | 8 | same |
| Horseshoe Bay (Vancouver) to Langdale (Gibsons) | Fri 1 Jan 2027 | New Year's Day | 7 | 7 | same |
| Langdale (Gibsons) to Horseshoe Bay (Vancouver) | Thu 24 Dec 2026 | the day of the check, holiday timetable | 8 | 8 | same |
| Langdale (Gibsons) to Horseshoe Bay (Vancouver) | Fri 25 Dec 2026 | Christmas Day | 7 | 7 | same |
| Langdale (Gibsons) to Horseshoe Bay (Vancouver) | Sat 26 Dec 2026 | Boxing Day | 8 | 8 | same |
| Langdale (Gibsons) to Horseshoe Bay (Vancouver) | Mon 28 Dec 2026 | holiday timetable | 8 | 8 | same |
| Langdale (Gibsons) to Horseshoe Bay (Vancouver) | Fri 1 Jan 2027 | New Year's Day | 7 | 7 | same |
| Horseshoe Bay (Vancouver) to Langdale (Gibsons) | Tue 12 Jan 2027 | ordinary Tuesday | 8 | 8 | same |
| Horseshoe Bay (Vancouver) to Langdale (Gibsons) | Sat 16 Jan 2027 | ordinary Saturday | 8 | 8 | same |
| Horseshoe Bay (Vancouver) to Langdale (Gibsons) | Thu 21 Jan 2027 | ordinary Thursday | 8 | 8 | same |
| Langdale (Gibsons) to Horseshoe Bay (Vancouver) | Tue 12 Jan 2027 | ordinary Tuesday | 8 | 8 | same |
| Langdale (Gibsons) to Horseshoe Bay (Vancouver) | Sat 16 Jan 2027 | ordinary Saturday | 8 | 8 | same |
| Langdale (Gibsons) to Horseshoe Bay (Vancouver) | Thu 21 Jan 2027 | ordinary Thursday | 8 | 8 | same |
| Horseshoe Bay (Vancouver) to Bowen Island (Snug Cove) | Thu 24 Dec 2026 | the day of the check, holiday timetable | 15 | 15 | same |
| Horseshoe Bay (Vancouver) to Bowen Island (Snug Cove) | Fri 25 Dec 2026 | Christmas Day | 15 | 13 | feed has, operator does not: 05:45 06:50 |
| Horseshoe Bay (Vancouver) to Bowen Island (Snug Cove) | Sat 26 Dec 2026 | Boxing Day | 14 | 14 | same |
| Horseshoe Bay (Vancouver) to Bowen Island (Snug Cove) | Mon 28 Dec 2026 | holiday timetable | 15 | 15 | same |
| Horseshoe Bay (Vancouver) to Bowen Island (Snug Cove) | Fri 1 Jan 2027 | New Year's Day | 15 | 13 | feed has, operator does not: 05:45 06:50 |
| Horseshoe Bay (Vancouver) to Bowen Island (Snug Cove) | Tue 12 Jan 2027 | ordinary Tuesday | 15 | 15 | same |
| Horseshoe Bay (Vancouver) to Bowen Island (Snug Cove) | Sat 16 Jan 2027 | ordinary Saturday | 14 | 14 | same |
| Horseshoe Bay (Vancouver) to Bowen Island (Snug Cove) | Thu 21 Jan 2027 | ordinary Thursday | 15 | 15 | same |
| Horseshoe Bay (Vancouver) to Bowen Island (Snug Cove) | Mon 15 Feb 2027 | Family Day | 15 | 15 | same |
| Horseshoe Bay (Vancouver) to Bowen Island (Snug Cove) | Tue 2 Mar 2027 | ordinary Tuesday, later period | 15 | 15 | same |
| Horseshoe Bay (Vancouver) to Bowen Island (Snug Cove) | Sat 6 Mar 2027 | ordinary Saturday, later period | 14 | 14 | same |
| Bowen Island (Snug Cove) to Horseshoe Bay (Vancouver) | Thu 24 Dec 2026 | the day of the check, holiday timetable | 16 | 16 | same |
| Bowen Island (Snug Cove) to Horseshoe Bay (Vancouver) | Fri 25 Dec 2026 | Christmas Day | 16 | 13 | feed has, operator does not: 05:15 06:15 07:30 |
| Bowen Island (Snug Cove) to Horseshoe Bay (Vancouver) | Sat 26 Dec 2026 | Boxing Day | 15 | 15 | same |
| Bowen Island (Snug Cove) to Horseshoe Bay (Vancouver) | Mon 28 Dec 2026 | holiday timetable | 16 | 16 | same |
| Bowen Island (Snug Cove) to Horseshoe Bay (Vancouver) | Fri 1 Jan 2027 | New Year's Day | 16 | 13 | feed has, operator does not: 05:15 06:15 07:30 |
| Bowen Island (Snug Cove) to Horseshoe Bay (Vancouver) | Tue 12 Jan 2027 | ordinary Tuesday | 16 | 16 | same |
| Bowen Island (Snug Cove) to Horseshoe Bay (Vancouver) | Sat 16 Jan 2027 | ordinary Saturday | 15 | 15 | same |
| Bowen Island (Snug Cove) to Horseshoe Bay (Vancouver) | Thu 21 Jan 2027 | ordinary Thursday | 16 | 16 | same |
| Bowen Island (Snug Cove) to Horseshoe Bay (Vancouver) | Mon 15 Feb 2027 | Family Day | 16 | 15 | feed has, operator does not: 05:15 |
| Bowen Island (Snug Cove) to Horseshoe Bay (Vancouver) | Tue 2 Mar 2027 | ordinary Tuesday, later period | 16 | 16 | same |
| Bowen Island (Snug Cove) to Horseshoe Bay (Vancouver) | Sat 6 Mar 2027 | ordinary Saturday, later period | 15 | 15 | same |
| Victoria (Swartz Bay) to Fulford Harbour (Salt Spring Island) | Thu 24 Dec 2026 | the day of the check, holiday timetable | 8 | 8 | same |
| Victoria (Swartz Bay) to Fulford Harbour (Salt Spring Island) | Fri 25 Dec 2026 | Christmas Day | 8 | 7 | feed has, operator does not: 07:00 |
| Victoria (Swartz Bay) to Fulford Harbour (Salt Spring Island) | Sat 26 Dec 2026 | Boxing Day | 8 | 8 | same |
| Victoria (Swartz Bay) to Fulford Harbour (Salt Spring Island) | Mon 28 Dec 2026 | holiday timetable | 8 | 8 | same |
| Victoria (Swartz Bay) to Fulford Harbour (Salt Spring Island) | Fri 1 Jan 2027 | New Year's Day | 8 | 7 | feed has, operator does not: 07:00 |
| Victoria (Swartz Bay) to Fulford Harbour (Salt Spring Island) | Tue 12 Jan 2027 | ordinary Tuesday | 8 | 8 | same |
| Victoria (Swartz Bay) to Fulford Harbour (Salt Spring Island) | Sat 16 Jan 2027 | ordinary Saturday | 8 | 8 | same |
| Fulford Harbour (Salt Spring Island) to Victoria (Swartz Bay) | Thu 24 Dec 2026 | the day of the check, holiday timetable | 8 | 8 | same |
| Fulford Harbour (Salt Spring Island) to Victoria (Swartz Bay) | Fri 25 Dec 2026 | Christmas Day | 8 | 7 | feed has, operator does not: 06:15 |
| Fulford Harbour (Salt Spring Island) to Victoria (Swartz Bay) | Sat 26 Dec 2026 | Boxing Day | 8 | 8 | same |
| Fulford Harbour (Salt Spring Island) to Victoria (Swartz Bay) | Mon 28 Dec 2026 | holiday timetable | 8 | 8 | same |
| Fulford Harbour (Salt Spring Island) to Victoria (Swartz Bay) | Fri 1 Jan 2027 | New Year's Day | 8 | 7 | feed has, operator does not: 06:15 |
| Fulford Harbour (Salt Spring Island) to Victoria (Swartz Bay) | Tue 12 Jan 2027 | ordinary Tuesday | 8 | 8 | same |
| Fulford Harbour (Salt Spring Island) to Victoria (Swartz Bay) | Sat 16 Jan 2027 | ordinary Saturday | 8 | 8 | same |
| Crofton (Osborne Bay) to Vesuvius Bay (Salt Spring Island) | Thu 24 Dec 2026 | the day of the check, holiday timetable | 11 | 12 | operator has, feed lacks: 22:00 |
| Crofton (Osborne Bay) to Vesuvius Bay (Salt Spring Island) | Fri 25 Dec 2026 | Christmas Day | 14 | 9 | feed has, operator does not: 06:30 07:40 21:00 22:00 23:00 |
| Crofton (Osborne Bay) to Vesuvius Bay (Salt Spring Island) | Sat 26 Dec 2026 | Boxing Day | 13 | 13 | same |
| Crofton (Osborne Bay) to Vesuvius Bay (Salt Spring Island) | Mon 28 Dec 2026 | holiday timetable | 11 | 12 | operator has, feed lacks: 22:00 |
| Crofton (Osborne Bay) to Vesuvius Bay (Salt Spring Island) | Fri 1 Jan 2027 | New Year's Day | 14 | 9 | feed has, operator does not: 06:30 07:40 21:00 22:00 23:00 |
| Crofton (Osborne Bay) to Vesuvius Bay (Salt Spring Island) | Tue 12 Jan 2027 | ordinary Tuesday | 12 | 13 | operator has, feed lacks: 22:00 |
| Crofton (Osborne Bay) to Vesuvius Bay (Salt Spring Island) | Sat 16 Jan 2027 | ordinary Saturday | 13 | 13 | same |
| Vesuvius Bay (Salt Spring Island) to Crofton (Osborne Bay) | Thu 24 Dec 2026 | the day of the check, holiday timetable | 12 | 12 | same |
| Vesuvius Bay (Salt Spring Island) to Crofton (Osborne Bay) | Fri 25 Dec 2026 | Christmas Day | 14 | 9 | feed has, operator does not: 06:00 07:05 20:30 21:30 22:30 |
| Vesuvius Bay (Salt Spring Island) to Crofton (Osborne Bay) | Sat 26 Dec 2026 | Boxing Day | 13 | 13 | same |
| Vesuvius Bay (Salt Spring Island) to Crofton (Osborne Bay) | Mon 28 Dec 2026 | holiday timetable | 12 | 12 | same |
| Vesuvius Bay (Salt Spring Island) to Crofton (Osborne Bay) | Fri 1 Jan 2027 | New Year's Day | 14 | 9 | feed has, operator does not: 06:00 07:05 20:30 21:30 22:30 |
| Vesuvius Bay (Salt Spring Island) to Crofton (Osborne Bay) | Tue 12 Jan 2027 | ordinary Tuesday | 13 | 13 | same |
| Vesuvius Bay (Salt Spring Island) to Crofton (Osborne Bay) | Sat 16 Jan 2027 | ordinary Saturday | 13 | 13 | same |
| Nanaimo Harbour to Gabriola Island | Thu 24 Dec 2026 | the day of the check, holiday timetable | 23 | 23 | same |
| Nanaimo Harbour to Gabriola Island | Fri 25 Dec 2026 | Christmas Day | 23 | 13 | feed has, operator does not: 05:45 06:55 07:35 08:45 09:55 11:15 13:10 14:20 15:30 16:40 |
| Nanaimo Harbour to Gabriola Island | Sat 26 Dec 2026 | Boxing Day | 22 | 22 | same |
| Nanaimo Harbour to Gabriola Island | Mon 28 Dec 2026 | holiday timetable | 23 | 23 | same |
| Nanaimo Harbour to Gabriola Island | Fri 1 Jan 2027 | New Year's Day | 23 | 13 | feed has, operator does not: 05:45 06:55 07:35 08:45 09:55 11:15 13:10 14:20 15:30 16:40 |
| Nanaimo Harbour to Gabriola Island | Tue 12 Jan 2027 | ordinary Tuesday | 23 | 23 | same |
| Nanaimo Harbour to Gabriola Island | Sat 16 Jan 2027 | ordinary Saturday | 22 | 22 | same |
| Nanaimo Harbour to Gabriola Island | Thu 21 Jan 2027 | ordinary Thursday | 23 | 23 | same |
| Nanaimo Harbour to Gabriola Island | Mon 15 Feb 2027 | Family Day | 23 | 23 | same |
| Nanaimo Harbour to Gabriola Island | Tue 2 Mar 2027 | ordinary Tuesday, later period | 23 | 23 | same |
| Nanaimo Harbour to Gabriola Island | Sat 6 Mar 2027 | ordinary Saturday, later period | 22 | 22 | same |
| Gabriola Island to Nanaimo Harbour | Thu 24 Dec 2026 | the day of the check, holiday timetable | 24 | 24 | same |
| Gabriola Island to Nanaimo Harbour | Fri 25 Dec 2026 | Christmas Day | 24 | 13 | feed has, operator does not: 05:15 06:20 07:05 08:10 09:20 10:35 11:50 13:45 14:55 16:05 17:15 |
| Gabriola Island to Nanaimo Harbour | Sat 26 Dec 2026 | Boxing Day | 22 | 22 | same |
| Gabriola Island to Nanaimo Harbour | Mon 28 Dec 2026 | holiday timetable | 24 | 24 | same |
| Gabriola Island to Nanaimo Harbour | Fri 1 Jan 2027 | New Year's Day | 24 | 13 | feed has, operator does not: 05:15 06:20 07:05 08:10 09:20 10:35 11:50 13:45 14:55 16:05 17:15 |
| Gabriola Island to Nanaimo Harbour | Tue 12 Jan 2027 | ordinary Tuesday | 24 | 24 | same |
| Gabriola Island to Nanaimo Harbour | Sat 16 Jan 2027 | ordinary Saturday | 22 | 22 | same |
| Gabriola Island to Nanaimo Harbour | Thu 21 Jan 2027 | ordinary Thursday | 24 | 24 | same |
| Gabriola Island to Nanaimo Harbour | Mon 15 Feb 2027 | Family Day | 24 | 24 | same |
| Gabriola Island to Nanaimo Harbour | Tue 2 Mar 2027 | ordinary Tuesday, later period | 24 | 24 | same |
| Gabriola Island to Nanaimo Harbour | Sat 6 Mar 2027 | ordinary Saturday, later period | 22 | 22 | same |
| Comox (Little River) to Powell River (Westview) | Thu 24 Dec 2026 | the day of the check, holiday timetable | 4 | 4 | same |
| Comox (Little River) to Powell River (Westview) | Fri 25 Dec 2026 | Christmas Day | 4 | 3 | feed has, operator does not: 06:00 |
| Comox (Little River) to Powell River (Westview) | Sat 26 Dec 2026 | Boxing Day | 4 | 4 | same |
| Comox (Little River) to Powell River (Westview) | Mon 28 Dec 2026 | holiday timetable | 4 | 4 | same |
| Comox (Little River) to Powell River (Westview) | Fri 1 Jan 2027 | New Year's Day | 4 | 3 | feed has, operator does not: 06:00 |
| Comox (Little River) to Powell River (Westview) | Tue 12 Jan 2027 | ordinary Tuesday | 4 | 4 | same |
| Comox (Little River) to Powell River (Westview) | Sat 16 Jan 2027 | ordinary Saturday | 4 | 4 | same |
| Comox (Little River) to Powell River (Westview) | Thu 21 Jan 2027 | ordinary Thursday | 4 | 4 | same |
| Comox (Little River) to Powell River (Westview) | Mon 15 Feb 2027 | Family Day | 4 | 4 | same |
| Comox (Little River) to Powell River (Westview) | Tue 2 Mar 2027 | ordinary Tuesday, later period | 4 | 4 | same |
| Comox (Little River) to Powell River (Westview) | Sat 6 Mar 2027 | ordinary Saturday, later period | 4 | 4 | same |
| Powell River (Westview) to Comox (Little River) | Thu 24 Dec 2026 | the day of the check, holiday timetable | 4 | 4 | same |
| Powell River (Westview) to Comox (Little River) | Fri 25 Dec 2026 | Christmas Day | 4 | 3 | feed has, operator does not: 07:55 |
| Powell River (Westview) to Comox (Little River) | Sat 26 Dec 2026 | Boxing Day | 4 | 4 | same |
| Powell River (Westview) to Comox (Little River) | Mon 28 Dec 2026 | holiday timetable | 4 | 4 | same |
| Powell River (Westview) to Comox (Little River) | Fri 1 Jan 2027 | New Year's Day | 4 | 3 | feed has, operator does not: 07:55 |
| Powell River (Westview) to Comox (Little River) | Tue 12 Jan 2027 | ordinary Tuesday | 4 | 4 | same |
| Powell River (Westview) to Comox (Little River) | Sat 16 Jan 2027 | ordinary Saturday | 4 | 4 | same |
| Powell River (Westview) to Comox (Little River) | Thu 21 Jan 2027 | ordinary Thursday | 4 | 4 | same |
| Powell River (Westview) to Comox (Little River) | Mon 15 Feb 2027 | Family Day | 4 | 4 | same |
| Powell River (Westview) to Comox (Little River) | Tue 2 Mar 2027 | ordinary Tuesday, later period | 4 | 4 | same |
| Powell River (Westview) to Comox (Little River) | Sat 6 Mar 2027 | ordinary Saturday, later period | 4 | 4 | same |
| Earls Cove to Saltery Bay | Thu 24 Dec 2026 | the day of the check, holiday timetable | 8 | 8 | same |
| Earls Cove to Saltery Bay | Fri 25 Dec 2026 | Christmas Day | 7 | 7 | same |
| Earls Cove to Saltery Bay | Sat 26 Dec 2026 | Boxing Day | 8 | 8 | same |
| Earls Cove to Saltery Bay | Mon 28 Dec 2026 | holiday timetable | 8 | 8 | same |
| Earls Cove to Saltery Bay | Fri 1 Jan 2027 | New Year's Day | 7 | 7 | same |
| Saltery Bay to Earls Cove | Thu 24 Dec 2026 | the day of the check, holiday timetable | 8 | 8 | same |
| Saltery Bay to Earls Cove | Fri 25 Dec 2026 | Christmas Day | 7 | 7 | same |
| Saltery Bay to Earls Cove | Sat 26 Dec 2026 | Boxing Day | 8 | 8 | same |
| Saltery Bay to Earls Cove | Mon 28 Dec 2026 | holiday timetable | 8 | 8 | same |
| Saltery Bay to Earls Cove | Fri 1 Jan 2027 | New Year's Day | 7 | 7 | same |
| Vancouver (Tsawwassen) to Salt Spring Island (Long Harbour) | Thu 24 Dec 2026 | the day of the check, holiday timetable | 0 | 2 | operator has, feed lacks: 09:55 19:30 |
| Vancouver (Tsawwassen) to Salt Spring Island (Long Harbour) | Fri 25 Dec 2026 | Christmas Day | 0 | 2 | operator has, feed lacks: 09:55 19:30 |
| Vancouver (Tsawwassen) to Salt Spring Island (Long Harbour) | Sat 26 Dec 2026 | Boxing Day | 1 | 2 | operator has, feed lacks: 22:00 |
| Vancouver (Tsawwassen) to Salt Spring Island (Long Harbour) | Mon 28 Dec 2026 | holiday timetable | 0 | 3 | operator has, feed lacks: 09:55 14:30 19:30 |
| Vancouver (Tsawwassen) to Salt Spring Island (Long Harbour) | Fri 1 Jan 2027 | New Year's Day | 0 | 2 | operator has, feed lacks: 09:55 19:30 |
| Vancouver (Tsawwassen) to Salt Spring Island (Long Harbour) | Tue 12 Jan 2027 | ordinary Tuesday | 0 | 2 | operator has, feed lacks: 09:55 19:30 |
| Vancouver (Tsawwassen) to Salt Spring Island (Long Harbour) | Sat 16 Jan 2027 | ordinary Saturday | 1 | 2 | operator has, feed lacks: 22:00 |
| Vancouver (Tsawwassen) to Salt Spring Island (Long Harbour) | Thu 21 Jan 2027 | ordinary Thursday | 0 | 2 | operator has, feed lacks: 09:55 19:30 |
| Vancouver (Tsawwassen) to Salt Spring Island (Long Harbour) | Mon 15 Feb 2027 | Family Day | 0 | 2 | operator has, feed lacks: 09:55 21:05 |
| Vancouver (Tsawwassen) to Salt Spring Island (Long Harbour) | Tue 2 Mar 2027 | ordinary Tuesday, later period | 0 | 2 | operator has, feed lacks: 09:55 19:30 |
| Vancouver (Tsawwassen) to Salt Spring Island (Long Harbour) | Sat 6 Mar 2027 | ordinary Saturday, later period | 1 | 2 | operator has, feed lacks: 22:00 |
| Salt Spring Island (Long Harbour) to Vancouver (Tsawwassen) | Thu 24 Dec 2026 | the day of the check, holiday timetable | 0 | 2 | operator has, feed lacks: 06:20 15:35 |
| Salt Spring Island (Long Harbour) to Vancouver (Tsawwassen) | Fri 25 Dec 2026 | Christmas Day | 1 | 2 | operator has, feed lacks: 06:20 |
| Salt Spring Island (Long Harbour) to Vancouver (Tsawwassen) | Sat 26 Dec 2026 | Boxing Day | 1 | 2 | operator has, feed lacks: 15:30 |
| Salt Spring Island (Long Harbour) to Vancouver (Tsawwassen) | Mon 28 Dec 2026 | holiday timetable | 0 | 3 | operator has, feed lacks: 06:20 15:35 16:45 |
| Salt Spring Island (Long Harbour) to Vancouver (Tsawwassen) | Fri 1 Jan 2027 | New Year's Day | 1 | 2 | operator has, feed lacks: 06:20 |
| Salt Spring Island (Long Harbour) to Vancouver (Tsawwassen) | Tue 12 Jan 2027 | ordinary Tuesday | 0 | 2 | operator has, feed lacks: 06:20 15:35 |
| Salt Spring Island (Long Harbour) to Vancouver (Tsawwassen) | Sat 16 Jan 2027 | ordinary Saturday | 1 | 2 | operator has, feed lacks: 15:30 |
| Salt Spring Island (Long Harbour) to Vancouver (Tsawwassen) | Thu 21 Jan 2027 | ordinary Thursday | 0 | 2 | operator has, feed lacks: 06:20 15:35 |
| Salt Spring Island (Long Harbour) to Vancouver (Tsawwassen) | Mon 15 Feb 2027 | Family Day | 0 | 2 | operator has, feed lacks: 06:20 14:55 |
| Salt Spring Island (Long Harbour) to Vancouver (Tsawwassen) | Tue 2 Mar 2027 | ordinary Tuesday, later period | 0 | 2 | operator has, feed lacks: 06:20 15:35 |
| Salt Spring Island (Long Harbour) to Vancouver (Tsawwassen) | Sat 6 Mar 2027 | ordinary Saturday, later period | 1 | 2 | operator has, feed lacks: 15:30 |
| Port Hardy (Bear Cove) to Prince Rupert | Thu 24 Dec 2026 | the day of the check, holiday timetable | 0 | 0 | same |
| Port Hardy (Bear Cove) to Prince Rupert | Fri 25 Dec 2026 | Christmas Day | 0 | 0 | same |
| Port Hardy (Bear Cove) to Prince Rupert | Sat 26 Dec 2026 | Boxing Day | 0 | 0 | same |
| Port Hardy (Bear Cove) to Prince Rupert | Mon 28 Dec 2026 | holiday timetable | 0 | 0 | same |
| Port Hardy (Bear Cove) to Prince Rupert | Fri 1 Jan 2027 | New Year's Day | 0 | 0 | same |
| Port Hardy (Bear Cove) to Prince Rupert | Tue 12 Jan 2027 | ordinary Tuesday | 0 | 0 | same |
| Port Hardy (Bear Cove) to Prince Rupert | Sat 16 Jan 2027 | ordinary Saturday | 0 | 1 | operator has, feed lacks: 18:00 |
| Port Hardy (Bear Cove) to Prince Rupert | Thu 21 Jan 2027 | ordinary Thursday | 0 | 0 | same |
| Prince Rupert to Port Hardy (Bear Cove) | Thu 24 Dec 2026 | the day of the check, holiday timetable | 0 | 0 | same |
| Prince Rupert to Port Hardy (Bear Cove) | Fri 25 Dec 2026 | Christmas Day | 0 | 1 | operator has, feed lacks: 11:00 |
| Prince Rupert to Port Hardy (Bear Cove) | Sat 26 Dec 2026 | Boxing Day | 0 | 0 | same |
| Prince Rupert to Port Hardy (Bear Cove) | Mon 28 Dec 2026 | holiday timetable | 0 | 0 | same |
| Prince Rupert to Port Hardy (Bear Cove) | Fri 1 Jan 2027 | New Year's Day | 0 | 1 | operator has, feed lacks: 11:00 |
| Prince Rupert to Port Hardy (Bear Cove) | Tue 12 Jan 2027 | ordinary Tuesday | 0 | 1 | operator has, feed lacks: 18:30 |
| Prince Rupert to Port Hardy (Bear Cove) | Sat 16 Jan 2027 | ordinary Saturday | 0 | 0 | same |
| Prince Rupert to Port Hardy (Bear Cove) | Thu 21 Jan 2027 | ordinary Thursday | 0 | 0 | same |

142 of 218 route-dates are the same.

### Every day of every table

From 24 December 2026 to the end of the feed. A period that started earlier is counted from the 24th.

| Operator page | Period | Direction | Days compared | The same | Days that differ |
| --- | --- | --- | --- | --- | --- |
| TSA-SWB | 2026-12-17 to 2026-12-30 | Vancouver (Tsawwassen) to Victoria (Swartz Bay) | 7 | 0 | 12-24, 12-25, 12-26, 12-27, 12-28, 12-29, 12-30 |
| TSA-SWB | 2026-12-17 to 2026-12-30 | Victoria (Swartz Bay) to Vancouver (Tsawwassen) | 7 | 0 | 12-24, 12-25, 12-26, 12-27, 12-28, 12-29, 12-30 |
| TSA-SWB | 2026-12-31 to 2027-02-10 | Vancouver (Tsawwassen) to Victoria (Swartz Bay) | 42 | 4 | 12-31, 01-01, 01-02, 01-03, 01-05, 01-06, 01-07, 01-08, 01-09, 01-10 and 28 more |
| TSA-SWB | 2026-12-31 to 2027-02-10 | Victoria (Swartz Bay) to Vancouver (Tsawwassen) | 42 | 17 | 12-31, 01-01, 01-02, 01-03, 01-04, 01-07, 01-08, 01-09, 01-11, 01-12 and 15 more |
| TSA-SWB | 2027-02-17 to 2027-03-23 | Vancouver (Tsawwassen) to Victoria (Swartz Bay) | 35 | 20 | 02-17, 02-22, 02-23, 03-01, 03-07, 03-11, 03-14, 03-16, 03-17, 03-18 and 5 more |
| TSA-SWB | 2027-02-17 to 2027-03-23 | Victoria (Swartz Bay) to Vancouver (Tsawwassen) | 35 | 18 | 02-17, 02-21, 02-22, 02-23, 02-28, 03-01, 03-07, 03-11, 03-14, 03-16 and 7 more |
| TSA-SWB | 2027-02-11 to 2027-02-16 | Vancouver (Tsawwassen) to Victoria (Swartz Bay) | 6 | 1 | 02-11, 02-12, 02-13, 02-14, 02-15 |
| TSA-SWB | 2027-02-11 to 2027-02-16 | Victoria (Swartz Bay) to Vancouver (Tsawwassen) | 6 | 1 | 02-12, 02-13, 02-14, 02-15, 02-16 |
| HSB-NAN | 2026-12-17 to 2027-01-03 | Horseshoe Bay (Vancouver) to Departure Bay (Nanaimo) | 11 | 10 | 01-02 |
| HSB-NAN | 2026-12-17 to 2027-01-03 | Departure Bay (Nanaimo) to Horseshoe Bay (Vancouver) | 11 | 10 | 01-02 |
| HSB-NAN | 2027-01-04 to 2027-02-02 | Horseshoe Bay (Vancouver) to Departure Bay (Nanaimo) | 30 | 26 | 01-09, 01-16, 01-23, 01-30 |
| HSB-NAN | 2027-01-04 to 2027-02-02 | Departure Bay (Nanaimo) to Horseshoe Bay (Vancouver) | 30 | 30 | none |
| TSA-DUK | 2026-12-17 to 2026-12-28 | Vancouver (Tsawwassen) to Duke Point | 5 | 1 | 12-25, 12-26, 12-27, 12-28 |
| TSA-DUK | 2026-12-17 to 2026-12-28 | Duke Point to Vancouver (Tsawwassen) | 5 | 1 | 12-25, 12-26, 12-27, 12-28 |
| TSA-DUK | 2026-12-29 to 2027-03-31 | Vancouver (Tsawwassen) to Duke Point | 93 | 92 | 01-01 |
| TSA-DUK | 2026-12-29 to 2027-03-31 | Duke Point to Vancouver (Tsawwassen) | 93 | 92 | 01-01 |
| HSB-LNG | 2026-12-17 to 2027-01-03 | Horseshoe Bay (Vancouver) to Langdale (Gibsons) | 11 | 11 | none |
| HSB-LNG | 2026-12-17 to 2027-01-03 | Langdale (Gibsons) to Horseshoe Bay (Vancouver) | 11 | 11 | none |
| HSB-LNG | 2027-01-04 to 2027-02-02 | Horseshoe Bay (Vancouver) to Langdale (Gibsons) | 30 | 30 | none |
| HSB-LNG | 2027-01-04 to 2027-02-02 | Langdale (Gibsons) to Horseshoe Bay (Vancouver) | 30 | 30 | none |
| HSB-BOW | 2026-06-03 to 2027-03-31 | Horseshoe Bay (Vancouver) to Bowen Island (Snug Cove) | 98 | 96 | 12-25, 01-01 |
| HSB-BOW | 2026-06-03 to 2027-03-31 | Bowen Island (Snug Cove) to Horseshoe Bay (Vancouver) | 98 | 94 | 12-25, 01-01, 02-15, 03-29 |
| SWB-FUL | 2026-12-10 to 2027-01-16 | Victoria (Swartz Bay) to Fulford Harbour (Salt Spring Island) | 24 | 22 | 12-25, 01-01 |
| SWB-FUL | 2026-12-10 to 2027-01-16 | Fulford Harbour (Salt Spring Island) to Victoria (Swartz Bay) | 24 | 22 | 12-25, 01-01 |
| CFT-VES | 2026-12-11 to 2027-01-16 | Crofton (Osborne Bay) to Vesuvius Bay (Salt Spring Island) | 24 | 6 | 12-24, 12-25, 12-27, 12-28, 12-29, 12-30, 12-31, 01-01, 01-03, 01-04 and 8 more |
| CFT-VES | 2026-12-11 to 2027-01-16 | Vesuvius Bay (Salt Spring Island) to Crofton (Osborne Bay) | 24 | 22 | 12-25, 01-01 |
| NAH-GAB | 2026-04-01 to 2027-03-31 | Nanaimo Harbour to Gabriola Island | 98 | 96 | 12-25, 01-01 |
| NAH-GAB | 2026-04-01 to 2027-03-31 | Gabriola Island to Nanaimo Harbour | 98 | 96 | 12-25, 01-01 |
| CMX-PWR | 2026-04-01 to 2027-03-31 | Comox (Little River) to Powell River (Westview) | 98 | 96 | 12-25, 01-01 |
| CMX-PWR | 2026-04-01 to 2027-03-31 | Powell River (Westview) to Comox (Little River) | 98 | 96 | 12-25, 01-01 |
| ERL-SLT | 2026-12-17 to 2027-01-03 | Earls Cove to Saltery Bay | 11 | 11 | none |
| ERL-SLT | 2026-12-17 to 2027-01-03 | Saltery Bay to Earls Cove | 11 | 11 | none |
| TSA-PLH | 2026-11-25 to 2027-05-06 | Vancouver (Tsawwassen) to Salt Spring Island (Long Harbour) | 98 | 0 | 12-24, 12-25, 12-26, 12-27, 12-28, 12-29, 12-30, 12-31, 01-01, 01-02 and 88 more |
| TSA-PLH | 2026-11-25 to 2027-05-06 | Salt Spring Island (Long Harbour) to Vancouver (Tsawwassen) | 98 | 0 | 12-24, 12-25, 12-26, 12-27, 12-28, 12-29, 12-30, 12-31, 01-01, 01-02 and 88 more |
| PPH-PPR | 2026-12-24 to 2027-02-03 | Port Hardy (Bear Cove) to Prince Rupert | 42 | 33 | 12-27, 12-30, 01-02, 01-09, 01-13, 01-16, 01-23, 01-27, 01-30 |
| PPH-PPR | 2026-12-24 to 2027-02-03 | Prince Rupert to Port Hardy (Bear Cove) | 42 | 33 | 12-25, 12-29, 01-01, 01-08, 01-12, 01-15, 01-22, 01-26, 01-29 |

### Per route

| Operator page | Direction-days compared | The same |
| --- | --- | --- |
| TSA-SWB | 180 | 61 |
| HSB-NAN | 82 | 76 |
| TSA-DUK | 196 | 186 |
| HSB-LNG | 82 | 82 |
| HSB-BOW | 196 | 190 |
| SWB-FUL | 48 | 44 |
| CFT-VES | 48 | 28 |
| NAH-GAB | 196 | 192 |
| CMX-PWR | 196 | 192 |
| ERL-SLT | 22 | 22 |
| TSA-PLH | 196 | 0 |
| PPH-PPR | 84 | 66 |
