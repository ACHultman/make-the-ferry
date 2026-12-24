# Contributing

Small project, one maintainer. Issues and pull requests are welcome, and short ones get read first.

## Running it

Node 22 or later.

```sh
npm install        # also builds dist/
npm run check      # typecheck, tests, build
npm run e2e        # the built server over stdio against the recorded feed; every result checked against its output schema
npm run smoke      # pack, install the tarball somewhere clean, start it
npm run pedant     # mcp-pedant audit of the built server; set MAKE_THE_FERRY_FEED_PATH to the fixture to keep it offline
npm run e2e:live   # the same end-to-end against the real feed. One download at most. Not run in CI.
```

Tests are offline by construction. `test/no-network.ts` makes any stray network call fail. If a test needs the origin, script it with the fake in `test/source.test.ts`. There is no linter; `tsc` runs with every strict flag I could find.

## What is welcome

- **A cutoff that is wrong or out of date.** Say which terminal, link the operator's page, and give the date you read it. Cutoffs live in `src/cutoffs.ts` with their sources.
- **A sailing this gets wrong against the published schedule.** See below for what I need.
- **Cutoffs for more terminals**, with the same paper trail.
- Windows and timezone edge cases, with a test.

## What is not

- Anything that reads bcferries.com, or an API that scrapes it. The README says why.
- Live conditions, capacity, bookings, fares, or trip planning with connections. They are non-goals, not a backlog.
- New dependencies without a strong reason. There are three at runtime.

## A useful bug report

- The tool call, as JSON, and the `source` block from the answer. It has the feed version, which is usually the whole story.
- What you expected, and where the operator publishes it.
- `npx -y github:ACHultman/make-the-ferry#v0.1.0 --version`, your Node version and your OS.

Security problems go through [SECURITY.md](SECURITY.md), not the issue tracker.

## The README picture

The terminal picture at the top of the README is drawn from real output by `scripts/render-hero.mjs`. If you change what the tool prints, run `npm run build && npm run hero`, look at the four files in `.github/readme/`, and commit them. It asks the live feed about now, so the answer changes with the time of day and it is not checked in CI. The header of the script says what is cut and what styling is added.
