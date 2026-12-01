import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";

// WP58 — CI weer snel. Spec: docs/work-packages/WP58-ci-sneller.md §A2 en
// besluit 1. Uitleg en wat te doen bij een upgrade: docs/conventions/ci.md.
//
// convex-test 0.0.52 zoekt de documenten van één tabel door langs álle
// documenten van álle tabellen te lopen (`_iterateDocs`). Met de wereld van
// twee keer prod is dat per query tienduizenden documenten. Deze plugin past
// bij het laden (vitest inlinet convex-test, zie vitest.config.ts) de code van
// convex-test aan: de database houdt per tabel een lijst van ids bij, in
// dezelfde volgorde als de keys van `_documents`, en een query loopt alleen
// langs de lijst van zijn eigen tabel. Verder verandert er niets.
//
// Luid falen: past de code van convex-test niet precies (een andere versie),
// dan gooit de plugin een fout en is elke test met convex-test rood. Wordt de
// plugin niet toegepast, dan faalt tests/_setup/convexTestCheck.ts.
//
// Weg zodra convex-test 0.0.66 of hoger erin zit (die heeft een lijst per
// tabel); dat is een eigen WP.

export const CONVEX_TEST_VERSION = "0.0.52";
export const MARKER = "__wp58PerTable";

/** Wat er staat, en wat ervoor in de plaats komt. Elk stuk moet precies één keer voorkomen. */
const EDITS: { name: string; from: string; to: string }[] = [
  {
    name: "veld _documents",
    from: "    _documents = {};\n",
    to:
      "    _documents = {};\n" +
      "    // WP58: per tabel de ids van _documents, in dezelfde volgorde als Object.keys(_documents).\n" +
      "    _idsByTable = new Map();\n",
  },
  {
    name: "commit: wissen",
    from: "                    delete this._documents[_id];\n",
    to:
      "                    delete this._documents[_id];\n" +
      "                    this._idsByTable.get(tableNameFromId(_id))?.delete(_id);\n",
  },
  {
    name: "commit: schrijven",
    from: "                    this._documents[_id] = write;\n",
    to:
      "                    this._documents[_id] = write;\n" +
      "                    {\n" +
      "                        const wp58Table = tableNameFromId(_id);\n" +
      "                        let wp58Ids = this._idsByTable.get(wp58Table);\n" +
      "                        if (wp58Ids === undefined) {\n" +
      "                            wp58Ids = new Set();\n" +
      "                            this._idsByTable.set(wp58Table, wp58Ids);\n" +
      "                        }\n" +
      "                        wp58Ids.add(_id);\n" +
      "                    }\n",
  },
  {
    name: "_iterateDocs",
    from: "        const ids = new Set(Object.keys(this._documents).filter(isInTable));\n",
    to: "        const ids = new Set(this._idsByTable.get(tableName) ?? []);\n",
  },
];

const isConvexTestIndex = (id: string) => /[\\/]node_modules[\\/]convex-test[\\/]dist[\\/]index\.js$/.test(id.split("?")[0]!);

function fail(reason: string): never {
  throw new Error(
    `WP58: de lijst per tabel past niet op deze convex-test (${reason}). ` +
      `Verwacht: convex-test ${CONVEX_TEST_VERSION}. Zie docs/conventions/ci.md, "convex-test aangepast".`,
  );
}

/** Past de code van convex-test/dist/index.js aan; faalt luid als die niet precies is wat hij verwacht. */
export function patchConvexTest(code: string, version: string): string {
  if (version !== CONVEX_TEST_VERSION) fail(`versie ${version}`);
  let out = code;
  for (const edit of EDITS) {
    const count = out.split(edit.from).length - 1;
    if (count !== 1) fail(`"${edit.name}" ${count} keer gevonden in plaats van één keer`);
    out = out.replace(edit.from, () => edit.to);
  }
  return `${out}\nexport const ${MARKER} = true;\n`;
}

/** Vite-plugin voor vitest.config.ts. */
export function convexTestPerTable() {
  return {
    name: "wp58-convex-test-per-table",
    enforce: "pre" as const,
    transform(code: string, id: string) {
      if (!isConvexTestIndex(id)) return null;
      const file = id.split("?")[0]!;
      const pkg = JSON.parse(readFileSync(join(dirname(file), "..", "package.json"), "utf8")) as { version?: string };
      return { code: patchConvexTest(code, String(pkg.version)), map: null };
    },
  };
}
