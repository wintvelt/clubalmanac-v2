import { defineConfig } from "vitest/config";
import { convexTestPerTable } from "./tests/_setup/convexTestPerTable.ts";

export default defineConfig({
  // WP58: convex-test 0.0.52 met een lijst per tabel, zodat een query alleen
  // langs zijn eigen tabel loopt. Faalt luid bij andere code van convex-test.
  // Zie docs/conventions/ci.md.
  plugins: [convexTestPerTable()],
  test: {
    // convex-test draait Convex functions in een edge-runtime VM.
    environment: "edge-runtime",
    // Inline: dan gaat convex-test door de plugin hierboven.
    server: { deps: { inline: ["convex-test"] } },
    setupFiles: ["tests/_setup/convexTestCheck.ts"],
    include: ["tests/**/*.test.ts"],
    // Integration tests draaien tegen echte externe services. Aparte config
    // (vitest.integration.config.ts) + script (`npm run test:integration`).
    // Hier excluderen zodat `npm test` ze nooit per ongeluk meepakt.
    exclude: ["**/node_modules/**", "**/dist/**", "tests/integration/**"],
  },
});
