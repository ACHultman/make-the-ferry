# Contributing

Small project, one maintainer. Issues and pull requests are welcome, and short ones get read first.

## Running it

Node 22 or later.

```sh
npm install        # also builds dist/
npm run check      # typecheck, tests (they compile dist/ first and run in both protocol eras), server.json, tarball smoke
npm run e2e        # the built server over stdio against the recorded feed; every result checked against its output schema
npm run smoke      # pack, install the tarball somewhere clean, start it
npm run pedant     # mcp-pedant audit of the built server; set MAKE_THE_FERRY_FEED_PATH to the fixture's absolute path to keep it offline
npm run mcpb       # build the MCP Bundle and its server.json into build/. Publishes nothing.
npm run e2e:live   # the same end-to-end against the real feed. One download at most. Not run in CI.
```

The web app lives in `web/` and has its own `package.json`. Run the root `npm install` first, because it imports `../src`.

```sh
cd web && npm install
npm run check      # typecheck, unit and property tests, build, data from the recorded feed, Playwright in three browsers
npm run serve      # the built site at http://localhost:4173/make-the-ferry/
```

Anything that changes what a sailing or a leave-by time is belongs in `src/schedule.ts` or `src/plan.ts`, where the server and the page both get it. The holiday rule and the words of its warning are in `src/holidays.ts` for the same reason, and what comparing the feed with BC Ferries' site found is in `src/accuracy.ts`. Neither the server nor the page gives a time to leave for a sailing nobody has confirmed. Do not add a way round that. `web/test/parity.test.ts` fails if they disagree.

Tests are offline by construction. `test/no-network.ts` makes any stray network call fail. If a test needs the origin, script it with the fake in `test/source.test.ts`. There is no linter; `tsc` runs with every strict flag I could find.

## What is welcome

- **A cutoff that is wrong or out of date.** Say which terminal, link the operator's page, and give the date you read it. Cutoffs live in `src/cutoffs.ts` with their sources.
- **A sailing this gets wrong against the published schedule.** See below for what I need.
- **Cutoffs for more terminals**, with the same paper trail.
- Windows and timezone edge cases, with a test.

## What is not

- Anything that reads bcferries.com, or an API that scrapes it. The README says why.
- Analytics, a location prompt, a maps API, or any third-party request from the web app.
- Live conditions, capacity, bookings, fares, or trip planning with connections. They are non-goals, not a backlog.
- New dependencies without a strong reason. There are three at runtime.

## A useful bug report

- The tool call, as JSON, and the `source` block from the answer. It has the feed version, which is usually the whole story.
- What you expected, and where the operator publishes it.
- `npx -y github:ACHultman/make-the-ferry#v0.3.0 --version`, your Node version and your OS. On npm 12, add `--allow-git=root` after `-y`: npm 12 refuses to install from git without it, and npm 10 and 11 ignore it.

Security problems go through [SECURITY.md](SECURITY.md), not the issue tracker.

## Cutting a release

1. Bump the version in `package.json`, `package-lock.json`, `server.json` (three places) and `src/version.ts`, move the changelog's Unreleased notes under the new version, and change the install commands in the README. `npm test` fails until they all agree.
2. Merge, then tag the merge commit `vX.Y.Z` (annotated) and push the tag.
3. Publish a GitHub Release for the tag. `.github/workflows/release.yml` refuses a tag that is not the version in `package.json`, runs the checks on the tagged commit, builds the MCP Bundle, and attaches it with a `server.json` that carries the bundle's SHA-256.

Nothing is published to npm or to the MCP Registry by any of this.

## The README picture

The terminal picture at the top of the README is drawn from real output by `scripts/render-hero.mjs`. If you change what the tool prints, run `npm run build && npm run hero`, look at the four files in `.github/readme/`, and commit them. It asks the live feed about now, so the answer changes with the time of day and it is not checked in CI. The header of the script says what is cut and what styling is added.
