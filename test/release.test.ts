/**
 * The version is written down in four places. They have to agree, and the
 * built binary has to say the same thing when asked.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
    // The README quotes the User-Agent, version included.
    expect(readFileSync(new URL("../README.md", import.meta.url), "utf8")).toContain(`\`${USER_AGENT}\``);
  });

  it("has a changelog entry", () => {
    const changelog = readFileSync(new URL("../CHANGELOG.md", import.meta.url), "utf8");
    expect(changelog).toContain(`## [${pkg.version}]`);
  });

  it("is the tag every install command in the README and CONTRIBUTING pins", () => {
    for (const file of ["README.md", "CONTRIBUTING.md"]) {
      const text = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
      const specs = [...text.matchAll(/github:ACHultman\/make-the-ferry(#[\w.-]+)?/g)];
      expect(specs.length, file).toBeGreaterThan(0);
      // Not one left unpinned, and not a 40-character SHA: npm 10 cannot install those.
      expect(new Set(specs.map((match) => match[1])), file).toEqual(new Set([`#v${pkg.version}`]));
    }
  });

  it("uses one registry name everywhere", () => {
    expect(registry.name).toBe("io.github.ACHultman/make-the-ferry");
    expect(pkg.mcpName).toBe(registry.name);
    expect(registry.description.length).toBeLessThanOrEqual(100);
  });
});

describe("the mcp-pedant audit", () => {
  const ci = readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8");

  it("uses the same mcp-pedant release in CI and in `npm run pedant`", () => {
    // Dependabot moves the pin in the workflow. It cannot see the one in a script string.
    const inCi = /ACHultman\/mcp-pedant@[0-9a-f]{40} # (v[\d.]+)/.exec(ci)?.[1];
    const inScript = /ACHultman\/mcp-pedant#(v[\d.]+)/.exec(pkg.scripts.pedant)?.[1];
    expect(inCi).toBeTruthy();
    expect(inScript).toBe(inCi);
  });

  it("hands the audited server the recorded feed both ways, because the reviewer passes on almost no environment", () => {
    const names = "MAKE_THE_FERRY_FEED_PATH,MAKE_THE_FERRY_CACHE_DIR";
    expect(ci).toContain(`pass-env: ${names}`);
    expect(pkg.scripts.pedant).toContain(`--pass-env ${names} `);
    expect(pkg.scripts.pedant).toContain("--fail-on low");
    expect(ci).toContain("fail-on: low");
  });

  it("gives every CI job a timeout", () => {
    for (const file of ["ci.yml", "release.yml", "site.yml"]) {
      const text = readFileSync(new URL(`../.github/workflows/${file}`, import.meta.url), "utf8");
      const jobs = text.match(/^ {4}runs-on:/gm)?.length ?? 0;
      expect(jobs).toBeGreaterThan(0);
      expect(text.match(/^ {4}timeout-minutes:/gm)?.length, file).toBe(jobs);
    }
  });
});

describe("server.json", () => {
  const validate = (path: string) =>
    spawnSync(process.execPath, [fileURLToPath(new URL("../scripts/validate-server-json.mjs", import.meta.url)), path], { encoding: "utf8" });

  it("is valid against the MCP Registry schema it names", () => {
    const result = validate(fileURLToPath(new URL("../server.json", import.meta.url)));
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(read("schemas/server.schema.json").$id).toBe(registry.$schema);
  });

  it("points at the MCP Bundle the release workflow attaches for this version", () => {
    expect(registry.packages).toEqual([
      {
        registryType: "mcpb",
        identifier: `https://github.com/ACHultman/make-the-ferry/releases/download/v${pkg.version}/make-the-ferry-${pkg.version}.mcpb`,
        version: pkg.version,
        transport: { type: "stdio" },
      },
    ]);
  });

  it("is checked, with the bundle, by a release workflow that first holds the tag to package.json", () => {
    const workflow = readFileSync(new URL("../.github/workflows/release.yml", import.meta.url), "utf8");
    expect(workflow).toMatch(/types: \[published\]/);
    expect(workflow).toMatch(/test "\$want" = "\$TAG"/);
    const order = ["test \"$want\"", "npm run check", "npm run mcpb", "validate:server-json -- build/server.json", "gh release upload"].map((step) => workflow.indexOf(step));
    expect(order.every((at) => at > 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(workflow).not.toMatch(/npm publish|mcp-publisher/);
  });

  it("would fail the check if it were not: the validator refuses a file the registry would", () => {
    const dir = mkdtempSync(join(tmpdir(), "make-the-ferry-test-"));
    try {
      const bad = join(dir, "server.json");
      writeFileSync(bad, JSON.stringify({ ...registry, name: "no slash in this name", version: 1 }));
      const result = validate(bad);
      expect(result.status).toBe(1);
      expect(result.stderr).toMatch(/\/name must match pattern/);
      expect(result.stderr).toMatch(/\/version must be string/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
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
