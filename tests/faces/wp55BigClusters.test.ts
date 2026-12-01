import { describe, expect, it } from "vitest";
import { internal } from "../../convex/_generated/api";
import { useFacesEnv } from "./_faces";
import { drainAll, faceMonitor, newLimitedT, SCALE, scaleWorld, seedBigClusters, summaryCounts } from "./_scale";
import { expectNoFailures } from "./_wp55";

// WP55 — gezichten op de schaal van prod. Spec:
// docs/work-packages/WP55-gezichten-prod-schaal.md §A3–§A9.
//
// Elke test draait met de grenzen van Convex (`transactionLimits`), op
// minstens 4000 foto's (twee keer prod). Het vangnet en de controle met de
// helft van de grenzen (§A2.4).
//
// Dit bestand: invariant 5, groepjes van 400 foto's (heraudit fix-cyclus 1).
// (WP58: wp55.test.ts opgesplitst zodat de delen naast elkaar draaien; de
// tests zelf zijn ongewijzigd. Gedeelde hulp: _wp55.ts.)

useFacesEnv();

// --- invariant 5: de inventaris -------------------------------------------------------------

describe("invariant 5: de inventaris op 4000 foto's", () => {
  // Heraudit fix-cyclus 1: een groepje van P foto's kost bij het herberekenen
  // ±P index-reads, niet een vaste schatting per groepje. Na een eerste ronde
  // over Blob bibliotheek zijn groepjes van honderden foto's aannemelijk.
  it("opbouwen en herstellen voor één groep met groepjes van 400 foto's (4000 foto's in de groep): elke stap binnen de grenzen", async () => {
    const t = newLimitedT();
    const world = await scaleWorld(t, { n: SCALE, groups: () => ["A"], on: ["A"] });
    const expected = await seedBigClusters(t, world, 400);
    expect(expected.size).toBe(20);
    for (const n of expected.values()) expect(n).toBe(400);
    // Opbouwen voor alle groepen (runbook WP53).
    await t.mutation(internal.faces.rebuildClusterSummaries, {});
    await drainAll(t);
    await expectNoFailures(t);
    expect(await summaryCounts(t, world.groups.A)).toEqual(expected);
    // Herstellen voor één groep, na een samenvatting die afwijkt en een die ontbreekt.
    await t.run(async (ctx) => {
      const rows = (await ctx.db.query("clusterSummaries").collect()).filter((r) => r.groupId === world.groups.A);
      await ctx.db.patch(rows[0]!._id, { photoCount: 3 });
      await ctx.db.delete(rows[1]!._id);
    });
    await t.mutation(internal.faces.rebuildClusterSummaries, { groupId: world.groups.A });
    await drainAll(t);
    await expectNoFailures(t);
    expect(await summaryCounts(t, world.groups.A)).toEqual(expected);
    // De dagelijkse controle (WP53) ziet geen verschil.
    await t.mutation(internal.faces.checkClusterSummaries, {});
    await drainAll(t);
    await expectNoFailures(t);
    expect((await faceMonitor(t)).lines.filter((l) => /groepjes/i.test(l))).toEqual([]);
  }, 600_000);
});
