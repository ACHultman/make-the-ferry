#!/usr/bin/env node
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { createServer } from "./server.js";
import { FeedSource, optionsFromEnv } from "./source.js";
import { SERVER_NAME, SERVER_VERSION } from "./version.js";

const HELP = `${SERVER_NAME} ${SERVER_VERSION}
An MCP server for BC ferry schedules. It speaks MCP over stdio and is meant to
be started by an MCP client, not run by hand.

Usage: ${SERVER_NAME} [--version | --help]

Environment (all optional):
  MAKE_THE_FERRY_CACHE_DIR   where the downloaded schedule is kept
  MAKE_THE_FERRY_FEED_PATH   read a GTFS zip from disk and never touch the network
  MAKE_THE_FERRY_FEED_URL    use a different GTFS feed URL

https://github.com/ACHultman/make-the-ferry
`;

const args = process.argv.slice(2);
if (args.includes("--version") || args.includes("-v")) {
  process.stdout.write(`${SERVER_VERSION}\n`);
} else if (args.includes("--help") || args.includes("-h")) {
  process.stdout.write(HELP);
} else if (args.length > 0) {
  // Starting anyway would leave a typo waiting on stdin for a client that is not there.
  process.stderr.write(`${SERVER_NAME}: unknown argument ${JSON.stringify(args[0])}. Try --help.\n`);
  process.exitCode = 2;
} else {
  // One feed source for the life of the process, so the schedule is downloaded
  // once however many tools are called.
  const source = new FeedSource(optionsFromEnv());

  const handle = serveStdio(() => createServer({ loadFeed: () => source.get() }), {
    onerror: (error) => console.error(`${SERVER_NAME}: ${error.message}`),
  });

  // stdout belongs to the protocol. Anything for a human goes to stderr.
  console.error(`${SERVER_NAME} ${SERVER_VERSION} on stdio`);

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => {
      void handle.close().finally(() => process.exit(0));
    });
  }
}
