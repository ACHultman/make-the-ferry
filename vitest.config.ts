import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    setupFiles: ["test/no-network.ts"],
    // test/stdio.test.ts and test/release.test.ts run the compiled server, so compile it first.
    globalSetup: ["test/build.ts"],
    testTimeout: 15_000,
  },
});
