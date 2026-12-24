// A static file handler that behaves like GitHub Pages where it matters to
// this app: a sub-path, Cache-Control: max-age=600 on everything, and a 404
// for anything that is not a file.
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, normalize, sep } from "node:path";

export const BASE = "/make-the-ferry/";
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};

/** `root` is a function so a test can swap the directory between requests. */
export function staticHandler(root, hooks = {}) {
  return (request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (hooks.intercept?.(url, request, response)) return;
    if (url.pathname === "/" || url.pathname === BASE.slice(0, -1)) {
      response.writeHead(302, { location: BASE }).end();
      return;
    }
    if (!url.pathname.startsWith(BASE)) {
      response.writeHead(404).end("Not under the site's base path.");
      return;
    }
    let path = normalize(decodeURIComponent(url.pathname.slice(BASE.length)));
    if (path === "." || path === "") path = "index.html";
    if (path.startsWith("..") || path.includes(`..${sep}`)) {
      response.writeHead(400).end();
      return;
    }
    const file = join(root(), path);
    if (!existsSync(file) || !statSync(file).isFile()) {
      response.writeHead(404, { "content-type": "text/plain" }).end("Not found");
      return;
    }
    response.writeHead(200, {
      "content-type": TYPES[extname(file)] ?? "application/octet-stream",
      "cache-control": "max-age=600",
    });
    response.end(readFileSync(file));
  };
}
