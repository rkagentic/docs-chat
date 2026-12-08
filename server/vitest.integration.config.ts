import { defineConfig } from "vitest/config";

// Integration tests need a running Atlas Local deployment (docker compose up -d mongo) and
// download the embedding model on first run.
export default defineConfig({
  test: {
    include: ["test/integration/**/*.test.ts"],
    environment: "node",
    fileParallelism: false,
    testTimeout: 120_000,
    hookTimeout: 300_000,
  },
});
