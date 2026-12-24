/**
 * The version is written down in four places. They have to agree, and the
 * built binary has to say the same thing when asked.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { USER_AGENT } from "../src/source.js";
import { SERVER_NAME, SERVER_VERSION } from "../src/version.js";

const read = (path: string): any => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), "utf8"));
const pkg = read("package.json");
const registry = read("server.json");
const BIN = fileURLToPath(new URL("../dist/index.js", import.meta.url));

describe("the version", () => {
  it("is the same in package.json, server.json and the server itself", () => {
    expect(SERVER_VERSION).toBe(pkg.version);
    expect(registry.version).toBe(pkg.version);
    expect(read("package-lock.json").version).toBe(pkg.version);
    expect(USER_AGENT).toContain(`${SERVER_NAME}/${pkg.version} `);
  });

  it("has a changelog entry", () => {
    const changelog = readFileSync(new URL("../CHANGELOG.md", import.meta.url), "utf8");
    expect(changelog).toContain(`## [${pkg.version}]`);
  });

  it("uses one registry name everywhere", () => {
    expect(registry.name).toBe("io.github.ACHultman/make-the-ferry");
    expect(pkg.mcpName).toBe(registry.name);
    expect(registry.description.length).toBeLessThanOrEqual(100);
  });
});

// test/build.ts compiled it before any test ran. Nothing here skips.
describe("the built binary", () => {
  const run = (...args: string[]) => spawnSync(process.execPath, [BIN, ...args], { encoding: "utf8", input: "" });

  it.each(["--version", "-v"])("prints its version for %s and exits", (flag) => {
    expect(run(flag)).toMatchObject({ status: 0, stdout: `${pkg.version}\n`, stderr: "" });
  });

  it.each(["--help", "-h"])("prints help for %s that names the environment variables and the rule for paths", (flag) => {
    const help = run(flag);
    expect(help).toMatchObject({ status: 0, stderr: "" });
    for (const name of ["MAKE_THE_FERRY_CACHE_DIR", "MAKE_THE_FERRY_FEED_PATH", "MAKE_THE_FERRY_FEED_URL"]) expect(help.stdout).toContain(name);
    expect(help.stdout).toMatch(/have to be absolute, or start with ~\//);
  });

  it.each(["--verison", "serve", "-x"])("refuses %s, which it does not know, instead of sitting on stdin", (arg) => {
    const result = run(arg);
    // Exit code 2, nothing on stdout, and no server: a started server would have printed its "on stdio" line.
    expect(result).toMatchObject({ status: 2, stdout: "", stderr: `make-the-ferry: unknown argument "${arg}". Try --help.\n` });
  });

  it("ends by returning, not by calling process.exit, which can cut off output still in a pipe", () => {
    const entry = readFileSync(new URL("../src/index.ts", import.meta.url), "utf8");
    // The one process.exit left is in the signal handler, after the transport has closed.
    expect(entry.match(/process\.exit\(\d/g)).toHaveLength(1);
    expect(entry).toMatch(/handle\.close\(\)\.finally\(\(\) => process\.exit\(0\)\)/);
    expect(entry).toMatch(/onerror:/);
  });
});
