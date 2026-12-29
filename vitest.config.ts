import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: {
    alias: {
      "@xboard/core": path.resolve(__dirname, "packages/core/src/index.ts"),
      "@xboard/user-sdk": path.resolve(__dirname, "packages/user-sdk/src/index.ts"),
      "@xboard/admin-sdk": path.resolve(__dirname, "packages/admin-sdk/src/index.ts")
    }
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts", "packages/**/*.test.ts"],
    testTimeout: 15000
  }
});
