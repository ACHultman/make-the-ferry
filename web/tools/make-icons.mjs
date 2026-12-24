#!/usr/bin/env node
// Draw the PNG icons from static/icons/icon.svg. Run by hand when the SVG
// changes, and commit the results; the site build only copies them.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "static", "icons");
const svg = readFileSync(join(dir, "icon.svg"), "utf8");
// A maskable icon is cropped to a circle or squircle by the launcher: full-bleed
// background, and the drawing inside the middle 80%.
const maskable = svg
  .replace('<rect width="512" height="512" rx="96" fill="#16130f"/>', '<rect width="512" height="512" fill="#16130f"/><g transform="translate(256 256) scale(0.74) translate(-256 -256)">')
  .replace("</svg>", "</g></svg>");
// iOS rounds the corners itself and shows black behind any transparency.
const square = svg.replace('rx="96" ', "");

const browser = await chromium.launch();
try {
  for (const [name, size, source] of [
    ["icon-192.png", 192, svg],
    ["icon-512.png", 512, svg],
    ["icon-maskable-512.png", 512, maskable],
    ["apple-touch-icon.png", 180, square],
  ]) {
    const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
    await page.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${source}`);
    writeFileSync(join(dir, name), await page.screenshot({ omitBackground: true, type: "png" }));
    await page.close();
    console.log(name);
  }
} finally {
  await browser.close();
}
