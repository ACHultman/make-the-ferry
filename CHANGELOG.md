# Changelog

All notable changes to this project are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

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

[Unreleased]: https://github.com/ACHultman/make-the-ferry/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/ACHultman/make-the-ferry/releases/tag/v0.1.0
