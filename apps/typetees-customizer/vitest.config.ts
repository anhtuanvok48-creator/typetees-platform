import { defineConfig } from "vitest/config";
import tsconfigPaths from "vite-tsconfig-paths";

// Separate from vite.config.ts so the React Router plugin and dev-server
// settings don't load during unit tests.
export default defineConfig({
  plugins: [tsconfigPaths()],
  test: {
    environment: "node",
    include: ["app/**/*.test.{ts,tsx}", "storefront/**/*.test.ts", "scripts/**/*.test.ts", "server/**/*.test.ts"],
    restoreMocks: true,
  },
});
