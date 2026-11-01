import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    // Workspace/digest/budget share AGENT_SDLC_DATA_DIR — run files serially.
    fileParallelism: false,
    pool: "forks",
    maxWorkers: 1,
  },
});
