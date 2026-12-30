import { defineConfig } from "vitest/config"
import path from "node:path"

export default defineConfig({
  resolve: {
    alias: { "@": path.resolve(__dirname, "src") },
  },
  // tsconfig keeps JSX for Next ("preserve"); component tests need it compiled.
  esbuild: { jsx: "automatic" },
  test: {
    environment: "node",
    // Component tests (*.test.tsx) opt into happy-dom with a
    // `// @vitest-environment happy-dom` docblock.
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
    // Unit tests only: Prisma is mocked, no test may reach a database.
    env: { DATABASE_URL: "" },
  },
})
