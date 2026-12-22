import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { conditions: ["source", "node", "import"] },
  ssr: { resolve: { conditions: ["source", "node", "import"] } },
  test: { pool: "threads", include: ["tests/**/*.test.ts"] },
});
