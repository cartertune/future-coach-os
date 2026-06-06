import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

// Two projects so pure domain logic (graph, safety, artifact, agent) runs in a
// fast node environment with no React/Next coupling, while component tests run
// in a DOM environment. The PRD-required resolver + safety-filter suites live in
// the `node` project and import nothing from Next/React.
export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./", import.meta.url)),
    },
  },
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: "node",
          environment: "node",
          include: [
            "test/scaffold.test.ts",
            "test/seed.test.ts",
            "test/graph/**/*.test.ts",
            "test/safety/**/*.test.ts",
            "test/artifact/**/*.test.ts",
            "test/agent/**/*.test.ts",
            "test/db/**/*.test.ts",
            "test/actions/**/*.test.ts",
            "test/auth/**/*.test.ts",
          ],
        },
      },
      {
        extends: true,
        test: {
          name: "dom",
          environment: "happy-dom",
          setupFiles: ["./test/setup.ts"],
          include: ["test/components/**/*.test.tsx"],
        },
      },
    ],
  },
});
