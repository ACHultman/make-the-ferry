// Runs before first paint, as its own small file: the page's CSP allows no
// inline script. Applies a chosen light or dark theme so the page does not
// flash the other one.
(() => {
  try {
    const stored = JSON.parse(localStorage.getItem("make-the-ferry:v1") ?? "null") as { theme?: unknown } | null;
    if (stored?.theme === "light" || stored?.theme === "dark") document.documentElement.dataset["theme"] = stored.theme;
  } catch {
    // No storage, or nothing readable in it. The device's preference applies.
  }
})();
