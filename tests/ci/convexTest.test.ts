import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { modules } from "../_helpers/modules";
import { metered } from "../faces/_wp56";

// WP58 — CI weer snel. Spec: docs/work-packages/WP58-ci-sneller.md
// §Spec-criticus aanvullingen, A2.
//
// De schaaltests van WP55 en WP56 (en referencesCheck, deleteAccountScale)
// zijn traag door convex-test zelf, niet door het opbouwen van hun wereld:
// elke query liep in convex-test 0.0.52 langs álle documenten van álle
// tabellen om die van zijn eigen tabel te vinden. Met 4000 foto's plus
// gezichten, kenmerken en scans is dat per query tienduizenden documenten,
// en de tests doen tienduizenden queries.
//
// De eerste test pint het gedrag dat de versnelling geeft: een query op een kleine tabel
// kost niet meer omdat een andere tabel groot is. Een verhouding, geen
// absolute tijd, met een ruime marge: vóór de versnelling is de verhouding
// ruim 50, erna rond 1.
//
// De andere pinnen wat de schaaltests van convex-test nodig hebben en wat bij een
// andere versie stil zou kunnen wegvallen. Valt het weg, dan worden de
// schaaltests niet rood maar zinloos groen (invariant 4):
//   - `transactionLimits` dwingt de grenzen van Convex af (WP55), ook een
//     eigen, lagere grens (de helft, §A2.4 van WP55);
//   - de leesmeter van WP56 (`tests/faces/_wp56.ts`) telt wat er gelezen
//     wordt. Telt hij niets, dan zit elke bovengrens van WP56 eronder.

type T = ReturnType<typeof convexTest>;

// --- A2: snelheid -------------------------------------------------------------------

const BIG = 30_000;
const QUERIES = 1_000;

/** De snelste van drie metingen: zo telt een toevallige hapering niet mee. */
async function fastest(t: T): Promise<number> {
  let best = Infinity;
  for (let round = 0; round < 3; round++) {
    const ms = await t.run(async (ctx) => {
      const start = performance.now();
      for (let i = 0; i < QUERIES; i++) await ctx.db.query("small").collect();
      return performance.now() - start;
    });
    best = Math.min(best, ms);
  }
  return best;
}

/** `n` documenten in `table`, in transacties onder de schrijfgrens van Convex. */
async function fill(t: T, table: string, n: number): Promise<void> {
  const CHUNK = 10_000;
  for (let start = 0; start < n; start += CHUNK) {
    await t.run(async (ctx) => {
      for (let i = start; i < Math.min(start + CHUNK, n); i++) await ctx.db.insert(table as "small", { i } as never);
    });
  }
}

describe("A2: een query leest alleen zijn eigen tabel (de wereld van twee keer prod blijft snel)", () => {
  it(`${QUERIES} queries op een tabel met één document: even snel met of zonder ${BIG} documenten in een andere tabel`, async () => {
    const alone = convexTest({ modules });
    await fill(alone, "small", 1);
    const crowded = convexTest({ modules });
    await fill(crowded, "small", 1);
    await fill(crowded, "big", BIG);
    // Sanity: de grote tabel is er echt en de kleine heeft één document.
    expect(await crowded.run(async (ctx) => (await ctx.db.query("big").collect()).length)).toBe(BIG);
    expect(await crowded.run(async (ctx) => (await ctx.db.query("small").collect()).length)).toBe(1);

    const base = await fastest(alone);
    const withBig = await fastest(crowded);
    expect(
      withBig,
      `${QUERIES} queries op 'small': ${withBig.toFixed(0)} ms naast ${BIG} documenten in 'big', ${base.toFixed(0)} ms zonder`,
    ).toBeLessThan(base * 5 + 100);
  }, 120_000);
});

// --- A2: wat de schaaltests van convex-test nodig hebben -------------------------------

describe("A2: transactionLimits dwingt de grenzen van Convex af (WP55)", () => {
  it("meer dan 32.000 documenten lezen in één transactie faalt; 30.000 niet", async () => {
    const t = convexTest({ modules, transactionLimits: true });
    await fill(t, "big", 32_100);
    await expect(t.run(async (ctx) => (await ctx.db.query("big").collect()).length)).rejects.toThrow(/too many documents/i);
    await expect(t.run(async (ctx) => (await ctx.db.query("big").take(30_000)).length)).resolves.toBe(30_000);
  }, 120_000);

  it("meer dan 4096 index-reads in één transactie faalt", async () => {
    const t = convexTest({ modules, transactionLimits: true });
    await fill(t, "small", 1);
    await expect(
      t.run(async (ctx) => {
        for (let i = 0; i < 4_200; i++) await ctx.db.query("small").first();
      }),
    ).rejects.toThrow(/index ranges/i);
  }, 120_000);

  it("een eigen, lagere grens (zoals de helft bij WP55) geldt ook", async () => {
    const t = convexTest({
      modules,
      transactionLimits: { databaseQueries: 2048, documentsRead: 16_000, bytesRead: 8 * 1024 * 1024 },
    });
    await fill(t, "big", 16_100);
    await expect(t.run(async (ctx) => (await ctx.db.query("big").collect()).length)).rejects.toThrow(/too many documents/i);
    await expect(t.run(async (ctx) => (await ctx.db.query("big").take(15_000)).length)).resolves.toBe(15_000);
  }, 120_000);
});

describe("A2: de leesmeter van WP56 telt mee", () => {
  it("een transactie die 500 documenten leest: de meter telt er minstens 500, en minstens één index-read", async () => {
    const t = convexTest({ modules });
    await fill(t, "big", 500);
    const { result, reads } = await metered(() => t.run(async (ctx) => (await ctx.db.query("big").collect()).length));
    expect(result).toBe(500);
    expect(reads.documents, "documenten volgens de meter").toBeGreaterThanOrEqual(500);
    expect(reads.bytes, "bytes volgens de meter").toBeGreaterThan(0);
    expect(reads.queries, "index-reads volgens de meter").toBeGreaterThanOrEqual(1);
    expect(reads.transactions).toBeGreaterThanOrEqual(1);
  }, 60_000);
});
