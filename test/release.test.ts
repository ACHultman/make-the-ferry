/**
 * The version is written down in four places. They have to agree, and the
 * built binary has to say the same thing when asked.
 */
import { execFileSync } from "node:child_process";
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
  const run = (...args: string[]) => execFileSync(process.execPath, [BIN, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

  it("prints its version and exits", () => {
    expect(run("--version")).toBe(`${pkg.version}\n`);
  });

  it("prints help that names the environment variables", () => {
    const help = run("--help");
    for (const name of ["MAKE_THE_FERRY_CACHE_DIR", "MAKE_THE_FERRY_FEED_PATH", "MAKE_THE_FERRY_FEED_URL"]) expect(help).toContain(name);
    expect(help).toMatch(/have to be absolute, or start with ~\//);
  });

  it("refuses an argument it does not know instead of sitting on stdin", () => {
    expect(() => run("--verison")).toThrow(/unknown argument/);
  });
});
