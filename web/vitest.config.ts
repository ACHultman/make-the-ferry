import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    // The same rule as the server's tests: anything that reaches for the network fails.
    setupFiles: ["../test/no-network.ts"],
    testTimeout: 60_000,
  },
});
