import { defineConfig } from "vitest/config";
export default defineConfig({
  test: {
    environment: "node",
    fileParallelism: false,
    // Background scene summaries are exercised directly in tests/long-session-memory.test.ts.
    env: { TF_MEMORY_SUMMARIES: "off" },
  },
});
