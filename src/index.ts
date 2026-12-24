#!/usr/bin/env node
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { createServer } from "./server.js";
import { ConfigError, FeedSource, optionsFromEnv } from "./source.js";
import { SERVER_NAME, SERVER_VERSION } from "./version.js";

const HELP = `${SERVER_NAME} ${SERVER_VERSION}
An MCP server for BC ferry schedules. It speaks MCP over stdio and is meant to
be started by an MCP client, not run by hand.

Usage: ${SERVER_NAME} [--version | --help]

Environment (all optional):
  MAKE_THE_FERRY_CACHE_DIR   where the downloaded schedule is kept
  MAKE_THE_FERRY_FEED_PATH   read a GTFS zip from disk and never touch the network
  MAKE_THE_FERRY_FEED_URL    use a different GTFS feed URL (http:// or https://)

The two paths have to be absolute, or start with ~/. A relative one is refused
at startup: the working directory is whatever the client started the server in.
A relative XDG_CACHE_HOME is ignored, as the XDG specification requires.

https://github.com/ACHultman/make-the-ferry
`;

function main(): void {
  const args = process.argv.slice(2);
  // No process.exit() after these: it can cut off output still on its way down a pipe.
  if (args.includes("--version") || args.includes("-v")) {
    process.stdout.write(`${SERVER_VERSION}\n`);
    return;
  }
  if (args.includes("--help") || args.includes("-h")) {
    process.stdout.write(HELP);
    return;
  }
  if (args.length > 0) {
    // Starting anyway would leave a typo waiting on stdin for a client that is not there.
    process.stderr.write(`${SERVER_NAME}: unknown argument ${JSON.stringify(args[0])}. Try --help.\n`);
    process.exitCode = 2;
    return;
  }

  // Throws ConfigError for a setting that cannot be used, before anything is served.
  const options = optionsFromEnv();
  // One feed source for the life of the process, so the schedule is downloaded
  // once however many tools are called.
  const source = new FeedSource(options);

  const handle = serveStdio(() => createServer({ loadFeed: () => source.get() }), {
    onerror: (error) => console.error(`${SERVER_NAME}: ${error.message}`),
  });

  // stdout belongs to the protocol. Anything for a human goes to stderr.
  const from = options.localPath ? `schedule read from ${options.localPath}` : `schedule from ${options.url}, cache in ${options.cacheDir}`;
  console.error(`${SERVER_NAME} ${SERVER_VERSION} on stdio, ${from}`);

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      void handle.close().finally(() => process.exit(0));
    });
  }
}

try {
  main();
} catch (error) {
  // A setting that cannot be used is a sentence for whoever wrote the client config, not a stack trace.
  if (error instanceof ConfigError) console.error(`${SERVER_NAME}: ${error.message}`);
  else console.error(`${SERVER_NAME}: could not start:`, error);
  process.exitCode = 1;
}
