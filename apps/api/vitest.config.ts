import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 30_000,
    env: {
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? "postgres://docchat:docchat@localhost:5432/docchat_test",
      EMBEDDING_PROVIDER: "mock",
      EMBEDDING_DIM: "256",
      LLM_PROVIDER: "mock",
    },
  },
});
