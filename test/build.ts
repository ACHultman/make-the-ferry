import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

/**
 * Runs once before the tests: compile src/ to dist/. The stdio and release
 * tests start dist/index.js as a child process. They used to skip themselves
 * when dist/ was missing, and a test that quietly skips is a test that does
 * not run in the one place it matters.
 */
export default function build(): void {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const tsc = fileURLToPath(new URL("../node_modules/typescript/bin/tsc", import.meta.url));
  execFileSync(process.execPath, [tsc, "-p", "tsconfig.build.json"], { cwd: root, stdio: "inherit" });
}
