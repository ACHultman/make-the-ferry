/// <reference lib="webworker" />
/**
 * The service worker. It makes the app shell load without a network, and that
 * is all it does.
 *
 * It does not cache, serve or touch schedule data. Requests under data/ are
 * left to the network untouched, so this worker cannot hand anyone a stale
 * schedule. The page keeps its own copy for offline use and labels it; see
 * app/store.ts.
 *
 * Updates: a new worker precaches its own shell under its own cache name and
 * then waits. It takes over when every tab is closed, or when the page sends
 * SKIP_WAITING because the person pressed "Reload". Old shells are deleted on
 * activation.
 */
const sw = self as unknown as ServiceWorkerGlobalScope;
/** Filled in by tools/build-site.mjs: every file of the shell, and a hash of all of them. */
declare const __SHELL__: readonly string[];
declare const __VERSION__: string;

const PREFIX = "make-the-ferry-shell-";
const CACHE = `${PREFIX}${__VERSION__}`;
const scope = (): string => sw.registration.scope;

sw.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      // "reload" so the shell comes from the server, not from an HTTP cache holding the previous one.
      await cache.addAll(__SHELL__.map((path) => new Request(new URL(path, scope()).href, { cache: "reload" })));
      // Just after a deploy a CDN can hand out the new worker and the old page. A page that names
      // files this shell does not have would sit on "Loading" for good, so refuse it and try again later.
      const page = await (await cache.match(new URL("index.html", scope()).href))?.text();
      const named = __SHELL__.filter((path) => /^assets\/.*\.(js|css)$/.test(path));
      if (page === undefined || !named.every((path) => page.includes(path))) {
        await caches.delete(CACHE);
        throw new Error("The page and this worker are from different builds.");
      }
    })(),
  );
});

sw.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) {
        if (name.startsWith(PREFIX) && name !== CACHE) await caches.delete(name);
      }
      await sw.clients.claim();
    })(),
  );
});

sw.addEventListener("message", (event) => {
  const type = (event.data as { type?: string } | null)?.type;
  if (type === "SKIP_WAITING") void sw.skipWaiting();
  // The page asks a waiting worker and its own controller which shell each holds, and only offers a reload if they differ.
  if (type === "VERSION") event.ports[0]?.postMessage(__VERSION__);
});

sw.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== sw.location.origin || !url.href.startsWith(scope())) return;
  const path = url.href.slice(scope().length).split(/[?#]/)[0] ?? "";
  // Schedule data: the network's business, never this worker's.
  if (path.startsWith("data/")) return;

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      const key = request.mode === "navigate" || path === "" ? new URL("index.html", scope()).href : url.href.split(/[?#]/)[0] ?? url.href;
      const cached = await cache.match(key);
      if (cached) return cached;
      return fetch(request);
    })(),
  );
});
