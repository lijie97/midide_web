import { defineConfig } from "vitest/config";

// The *.test.mjs files run under `node --test`; vitest only runs the cross-package TS checks.
export default defineConfig({
  test: { include: ["test/**/*.test.ts"] },
});
