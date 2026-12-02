import * as convexTestModule from "convex-test";
import { MARKER } from "./convexTestPerTable";

// WP58: faalt luid als convex-test zonder de lijst per tabel geladen is (de
// plugin in vitest.config.ts is niet toegepast). Anders zou alles stil traag
// worden. Zie tests/_setup/convexTestPerTable.ts en docs/conventions/ci.md.
if ((convexTestModule as Record<string, unknown>)[MARKER] !== true) {
  throw new Error(
    "WP58: convex-test is geladen zonder de lijst per tabel (de plugin uit tests/_setup/convexTestPerTable.ts " +
      "is niet toegepast). Zie docs/conventions/ci.md, \"convex-test aangepast\".",
  );
}
