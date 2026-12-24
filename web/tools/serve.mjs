#!/usr/bin/env node
// Serve a built site at http://localhost:<port>/make-the-ferry/, the same
// sub-path GitHub Pages uses, so an absolute URL in the app shows up as a 404
// here instead of in production.
//   node tools/serve.mjs [dir] [port]
import { createServer } from "node:http";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { staticHandler } from "./static-handler.mjs";

const dir = resolve(process.argv[2] ?? fileURLToPath(new URL("../site", import.meta.url)));
const port = Number(process.argv[3] ?? 4173);
createServer(staticHandler(() => dir)).listen(port, "localhost", () => {
  console.log(`http://localhost:${port}/make-the-ferry/  (${dir})`);
});
