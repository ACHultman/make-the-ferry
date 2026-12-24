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

export const RELOADED_KEY = "make-the-ferry:reloaded-for-update";

export function registerServiceWorker(hooks: UpdateHooks): UpdateHandle {
  if (!("serviceWorker" in navigator)) return { check: () => undefined };
  const container = navigator.serviceWorker;
  let registration: ServiceWorkerRegistration | undefined;
  let reloading = false;

  /** Which shell a worker holds. Undefined if it does not answer. The worker from the first deployed build does not. */
  const versionOf = (worker: ServiceWorker): Promise<string | undefined> =>
    new Promise((resolve) => {
      const channel = new MessageChannel();
      const done = (value: string | undefined): void => {
        clearTimeout(timer);
        channel.port1.close();
        resolve(value);
      };
      const timer = setTimeout(() => done(undefined), 3000);
      channel.port1.onmessage = (event) => done(typeof event.data === "string" ? event.data : undefined);
      try {
        worker.postMessage({ type: "VERSION" }, [channel.port2]);
      } catch {
        done(undefined);
      }
    });

  // Reload when a worker holding a different shell takes over, so no tab runs
  // old code against a new cache. The first worker claiming a page that had none
  // is not that. Nor is the same worker announced twice, which Firefox on Linux
  // does on some first visits: the page was reloading itself for nothing. So the
  // question asked is what the controller holds, not how many times it changed.
  let held: Promise<string | undefined> | undefined = container.controller ? versionOf(container.controller) : undefined;
  container.addEventListener("controllerchange", () => {
    const controller = container.controller;
    if (!controller) return;
    const before = held;
    const now = versionOf(controller);
    held = now;
    if (before === undefined) return;
    void Promise.all([before, now]).then(([was, is]) => {
      if (reloading || (is !== undefined && was === is)) return;
      reloading = true;
      // Marked so that a test, or a person with the console open, can tell this reload from any other.
      try {
        sessionStorage.setItem(RELOADED_KEY, String(Date.now()));
      } catch {
        // Storage blocked. The reload matters more than the note.
      }
      location.reload();
    });
  });

  // An update is a worker that is installed and waiting behind a different one
  // that controls this page, holding a different shell. I saw Safari show the
  // notice once on a first visit to the deployed site and could not make it do
  // so again in 36 tries, so this checks every part of that sentence instead of
  // trusting the order events arrive in.
  let offered: ServiceWorker | undefined;
  const offer = async (reg: ServiceWorkerRegistration): Promise<void> => {
    const worker = reg.waiting;
    const controller = container.controller;
    if (!worker || worker === offered || worker.state !== "installed" || !controller || controller === worker) return;
    const [waiting, current] = await Promise.all([versionOf(worker), versionOf(controller)]);
    if (waiting !== undefined && waiting === current) return;
    if (reg.waiting !== worker || worker.state !== "installed") return;
    offered = worker;
    hooks.onReady(() => worker.postMessage({ type: "SKIP_WAITING" }));
  };

  const watch = (reg: ServiceWorkerRegistration): void => {
    registration = reg;
    void offer(reg);
    reg.addEventListener("updatefound", () => {
      const installing = reg.installing;
      installing?.addEventListener("statechange", () => {
        if (installing.state === "installed") void offer(reg);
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
