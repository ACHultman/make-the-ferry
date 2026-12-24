#!/usr/bin/env node
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { SERVER_NAME, SERVER_VERSION, createServer } from "./server.js";
import { FeedSource, optionsFromEnv } from "./source.js";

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
