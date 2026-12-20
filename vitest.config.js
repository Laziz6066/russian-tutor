// Date logic is tested against Tashkent local time (UTC+5, no DST) so the
// results do not depend on the machine that runs the tests. Set before the
// workers start so they inherit it.
process.env.TZ = "Asia/Tashkent";

import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.js"],
  },
});
