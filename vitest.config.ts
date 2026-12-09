import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["packages/*/test/**/*.test.ts", "apps/*/test/**/*.test.ts"],
    // Some property tests take ~5-6 s on GitHub's runners; the default 5 s limit made a site
    // deploy fail on 30 Nov although nothing was wrong.
    testTimeout: 30_000,
  },
});
