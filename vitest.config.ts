import { defineConfig } from "vitest/config";
import { cloudflareTest } from "@cloudflare/vitest-plugin";

export default defineConfig({
  plugins: [
    // Charge les bindings de wrangler.jsonc (ASSETS, HYPERDRIVE, vars).
    // En test, `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE`
    // (exporté depuis .dev.vars par le script `test`) alimente HYPERDRIVE.
    cloudflareTest({ wrangler: { configPath: "./wrangler.jsonc" } }),
  ],
  test: {
    include: ["tests/unit/**/*.test.ts", "tests/integration/**/*.test.ts"],
  },
});
