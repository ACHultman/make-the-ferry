/**
 * The page's half of the service worker's update flow.
 *
 * A new worker installs in the background and waits. The page says so and
 * offers a reload; nothing is swapped under a person who is reading a time.
 * When the waiting worker takes over, every open copy of the page reloads so
 * that no tab runs old code against a new cache.
 */

export interface UpdateHooks {
  /** A new version is installed and waiting. Call `apply` to switch to it. */
  readonly onReady: (apply: () => void) => void;
}

export interface UpdateHandle {
  /** Ask the browser to look for a new worker now. */
  readonly check: () => void;
}

export function registerServiceWorker(hooks: UpdateHooks): UpdateHandle {
  if (!("serviceWorker" in navigator)) return { check: () => undefined };
  const container = navigator.serviceWorker;
  let last = container.controller;
  let registration: ServiceWorkerRegistration | undefined;
  let reloading = false;

  container.addEventListener("controllerchange", () => {
    // The first worker claiming a page that had none is not an update. A
    // different worker replacing it is. The same worker announced twice, which
    // Firefox has been seen to do, is neither.
    const previous = last;
    last = container.controller;
    if (previous === null || previous === last) return;
    if (reloading) return;
    reloading = true;
    location.reload();
  });

  const offer = (worker: ServiceWorker | null): void => {
    if (!worker || !container.controller) return;
    hooks.onReady(() => worker.postMessage({ type: "SKIP_WAITING" }));
  };

  const watch = (reg: ServiceWorkerRegistration): void => {
    registration = reg;
    if (reg.waiting) offer(reg.waiting);
    reg.addEventListener("updatefound", () => {
      const installing = reg.installing;
      installing?.addEventListener("statechange", () => {
        if (installing.state === "installed") offer(installing);
      });
    });
  };

  // updateViaCache "none": the worker script is always fetched from the network when checked.
  container.register("sw.js", { scope: "./", updateViaCache: "none" }).then(watch, () => undefined);

  return {
    check: () => {
      registration?.update().catch(() => undefined);
    },
  };
}
