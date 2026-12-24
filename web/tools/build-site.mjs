#!/usr/bin/env node
// Build the app shell into site/ (or --out <dir>). Schedule data is built
// separately, into site/data, by tools/build-data.ts.
//   node tools/build-site.mjs [--out dir] [--label text]
// --label is appended to the version shown in the footer. The tests use it to
// make a second build that differs from the first.
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { build } from "esbuild";

const here = dirname(fileURLToPath(import.meta.url));
const web = resolve(here, "..");
const option = (name) => {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? undefined : process.argv[at + 1];
};
const out = resolve(option("out") ?? join(web, "site"));
const label = option("label") ?? "";
const pkg = JSON.parse(readFileSync(join(web, "..", "package.json"), "utf8"));
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex").slice(0, 10);

// Keep site/data: it is built by another step and may already be there.
mkdirSync(out, { recursive: true });
for (const name of readdirSync(out)) {
  if (name !== "data") rmSync(join(out, name), { recursive: true, force: true });
}
mkdirSync(join(out, "assets"), { recursive: true });

const common = { bundle: true, minify: true, write: false, logLevel: "warning", absWorkingDir: web, legalComments: "none" };
// Safari 15.4 is the oldest that has :has(), AbortSignal.timeout arrives in 16; the floor is set by the CSS and the fetch code.
const target = ["es2022", "safari16", "chrome110", "firefox115"];

const css = await build({ ...common, entryPoints: ["static/style.css"], target, loader: { ".css": "css" } });
const cssBytes = css.outputFiles[0].contents;
const cssName = `assets/style.${hash(cssBytes)}.css`;
writeFileSync(join(out, cssName), cssBytes);

const theme = await build({ ...common, entryPoints: ["src/app/theme.ts"], target, format: "iife" });
const themeBytes = theme.outputFiles[0].contents;
const themeName = `assets/theme.${hash(themeBytes)}.js`;
writeFileSync(join(out, themeName), themeBytes);

// The version in the footer: the package version, and a hash that moves when any shipped byte of the app does.
const appSource = await build({ ...common, entryPoints: ["src/app/main.ts"], target, format: "esm", define: { __APP_VERSION__: '"0"' } });
const appVersion = `${pkg.version}+${hash(Buffer.concat([appSource.outputFiles[0].contents, cssBytes, themeBytes]))}${label ? ` ${label}` : ""}`;
const app = await build({
  ...common,
  entryPoints: ["src/app/main.ts"],
  target,
  format: "esm",
  define: { __APP_VERSION__: JSON.stringify(appVersion) },
});
const appBytes = app.outputFiles[0].contents;
const appName = `assets/app.${hash(appBytes)}.js`;
writeFileSync(join(out, appName), appBytes);

cpSync(join(web, "static", "icons"), join(out, "icons"), { recursive: true });
cpSync(join(web, "static", "manifest.webmanifest"), join(out, "manifest.webmanifest"));
const html = readFileSync(join(web, "static", "index.html"), "utf8").replace("%CSS%", cssName).replace("%THEME%", themeName).replace("%JS%", appName);
if (/%[A-Z]+%/.test(html)) throw new Error("index.html still has a placeholder in it.");
writeFileSync(join(out, "index.html"), html);
// GitHub Pages serves this for any path that is not a file.
writeFileSync(
  join(out, "404.html"),
  '<!doctype html><html lang="en-CA"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Not here</title><p>Nothing at this address. <a href="./">Make the Ferry is this way.</a></p></html>\n',
);

// Everything the page needs to start with no network. Not data/, and not sw.js itself.
const walk = (dir) => readdirSync(dir).flatMap((name) => (statSync(join(dir, name)).isDirectory() ? walk(join(dir, name)) : [join(dir, name)]));
const shell = walk(out)
  .map((file) => relative(out, file).split("\\").join("/"))
  .filter((file) => !file.startsWith("data/") && file !== "sw.js" && file !== "404.html")
  .sort();
const version = hash(Buffer.concat(shell.map((file) => Buffer.concat([Buffer.from(`${file}\n`), readFileSync(join(out, file))]))));
const sw = await build({
  ...common,
  entryPoints: ["src/sw.ts"],
  target,
  format: "iife",
  define: { __SHELL__: JSON.stringify(shell), __VERSION__: JSON.stringify(version) },
});
writeFileSync(join(out, "sw.js"), sw.outputFiles[0].contents);

const sizes = ["index.html", cssName, themeName, appName, "sw.js", "manifest.webmanifest"].map((file) => {
  const bytes = readFileSync(join(out, file));
  return { file, bytes: bytes.length, gzip: gzipSync(bytes, { level: 9 }).length };
});
const icons = walk(join(out, "icons")).reduce((sum, file) => sum + statSync(file).size, 0);
const data = existsSync(join(out, "data")) ? walk(join(out, "data")) : [];
const report = {
  version: appVersion,
  shellCache: version,
  files: sizes,
  codeBytes: sizes.reduce((sum, s) => sum + s.bytes, 0),
  codeGzip: sizes.reduce((sum, s) => sum + s.gzip, 0),
  iconBytes: icons,
  dataFiles: data.length,
  dataBytes: data.reduce((sum, file) => sum + statSync(file).size, 0),
  dataGzip: data.reduce((sum, file) => sum + gzipSync(readFileSync(file), { level: 9 }).length, 0),
};
writeFileSync(join(out, "..", `${out.split("/").pop()}.sizes.json`), JSON.stringify(report, null, 2));
console.log(`Built ${relative(process.cwd(), out) || "."}: version ${appVersion}, shell ${version}`);
for (const s of sizes) console.log(`  ${s.file.padEnd(34)} ${String(s.bytes).padStart(7)} B  ${String(s.gzip).padStart(6)} B gzip`);
console.log(`  code ${report.codeBytes} B (${report.codeGzip} B gzip), icons ${icons} B, data ${report.dataBytes} B in ${report.dataFiles} files (${report.dataGzip} B gzip)`);
