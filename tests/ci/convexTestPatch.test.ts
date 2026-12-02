import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { CONVEX_TEST_VERSION, MARKER, patchConvexTest } from "../_setup/convexTestPerTable";

// WP58 fix-cyclus 1 (N2). Spec: docs/work-packages/WP58-ci-sneller.md §A2 en
// besluit 2. De lijst per tabel faalt luid als convex-test niet precies de code
// heeft die hij verwacht: nooit stil traag of stil anders. Getoetst op
// `patchConvexTest` met de echte code van convex-test, en met vier kapotte
// varianten daarvan.

const SOURCE = readFileSync(
  fileURLToPath(new URL("../../node_modules/convex-test/dist/index.js", import.meta.url)),
  "utf8",
);

/** Precies één keer in de echte code; een regel die de aanpassing nodig heeft. */
const ITERATE = "Object.keys(this._documents).filter(isInTable)";
const DELETE = "                    delete this._documents[_id];\n";

describe("N2: de lijst per tabel faalt luid bij andere code van convex-test", () => {
  it("controle: de echte code van convex-test " + CONVEX_TEST_VERSION + " past, en krijgt het merkteken", () => {
    expect(SOURCE.split(ITERATE)).toHaveLength(2);
    expect(SOURCE.split(DELETE)).toHaveLength(2);
    const out = patchConvexTest(SOURCE, CONVEX_TEST_VERSION);
    expect(out).toContain(MARKER);
    expect(out).not.toContain(ITERATE);
  });

  it("een andere versie (0.0.53): een fout die de versie noemt", () => {
    expect(() => patchConvexTest(SOURCE, "0.0.53")).toThrow(/WP58.*0\.0\.53/);
  });

  it("een veranderde regel in _iterateDocs: een fout", () => {
    const changed = SOURCE.replace(ITERATE, "Object.keys(this._documents).filter((id) => isInTable(id))");
    expect(changed).not.toBe(SOURCE);
    expect(() => patchConvexTest(changed, CONVEX_TEST_VERSION)).toThrow(/WP58/);
  });

  it("een stuk dat twee keer voorkomt: een fout (niet alleen het eerste aanpassen)", () => {
    const twice = SOURCE + "\n" + DELETE;
    expect(() => patchConvexTest(twice, CONVEX_TEST_VERSION)).toThrow(/WP58/);
  });

  it("CRLF in plaats van LF: een fout", () => {
    const crlf = SOURCE.replace(/\n/g, "\r\n");
    expect(() => patchConvexTest(crlf, CONVEX_TEST_VERSION)).toThrow(/WP58/);
  });
});
