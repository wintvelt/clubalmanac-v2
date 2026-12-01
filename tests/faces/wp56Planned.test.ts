import { describe, expect, it } from "vitest";
import type { Id } from "../../convex/_generated/dataModel";
import { as, facesApi, useFacesEnv } from "./_faces";
import { newLimitedT } from "./_scale";
import { wp56World } from "./_wp56";
import { PLANNED, typed, plannedAfter, xOwners } from "./_wp56Bounds";

// WP56 — gezichten snel toewijzen op prod.
// Spec: docs/work-packages/WP56-gezichten-snel-toewijzen.md §A1–§A9.
//
//   Invariant 1: een toewijzing beoordeelt alleen de foto's die kunnen
//                veranderen; het eindresultaat is gelijk aan de volledige
//                herbeoordeling (het orakel: `reassessPhotos` over alle foto's).
//   Invariant 2: al het geplande werk van één toewijzing samen begrensd, bij
//                twee keer prod; tien toewijzingen samengevoegd.
//   Invariant 3: assign, unassign, assignCluster en markNotMember lezen weinig
//                en tonen hun uitkomst meteen.
//   Invariant 4: een resultaat van de service gaat nooit verloren.
//   Invariant 5: "Foto's van …" gepagineerd (`photosOfPage`); `photosOf` voor
//                app 2.0.4 de nieuwste 100; `faces.clusters` weg.
//   Invariant 6: onPhoto, clusterMembers en clusterSummaries lezen weinig.
//
// De getallen staan in §A4. Gemeten met de leesmeter van `_wp56.ts`: wat
// convex-test per transactie telt als gelezen document (zoals
// `getTransactionMetrics`), opgeteld over alle transacties.
//
// Dit bestand: invariant 2, de wereld, assign en assignCluster.
// (WP58: wp56.test.ts opgesplitst zodat de delen naast elkaar draaien; de
// tests zelf zijn ongewijzigd. Getallen en gedeelde hulp: _wp56Bounds.ts.)

useFacesEnv();

// =====================================================================================
// Invariant 2: begrensd per toewijzing, en samengevoegd
// =====================================================================================

describe("invariant 2: al het geplande werk van één toewijzing samen begrensd (twee keer prod)", () => {
  it("de wereld heeft de omvang van invariant 2", async () => {
    const t = newLimitedT();
    const world = await wp56World(t);
    expect(world.photos.length).toBeGreaterThanOrEqual(4000);
    expect(world.faceCount).toBeGreaterThanOrEqual(5000);
    expect(world.members).toHaveLength(20);
    for (const m of world.members.slice(0, 19)) expect(world.refPhotos.get(m)).toHaveLength(50);
  }, 300_000);

  it("assign: alice wijst haar eerste gezicht aan; haar 149 andere gezichten worden van haar, en de ronde van besluit 15 vindt de foto's die opnieuw door de service moeten", async () => {
    const t = newLimitedT();
    const world = await wp56World(t);
    const [photoId, faceId] = [...world.xFaces.entries()][0]!;
    await plannedAfter(t, "assign (alice, eerste referentie)", PLANNED.typical, () =>
      as.alice(t).mutation(facesApi.assign, { photoId: photoId as Id<"photos">, userId: world.x, faceId }),
    );
    const owners = await xOwners(t, world);
    expect([...owners.values()].filter((o) => o !== world.x)).toEqual([]);
    // Besluit 15: de foto's van de groep met een gezicht zonder kenmerken, zonder lid en zonder "geen lid".
    const marked = await t.run(async (ctx) => {
      let n = 0;
      for (const p of world.forgottenPhotos) {
        const s = await typed(ctx.db)
          .query("faceScans")
          .withIndex("by_photo", (q) => q.eq("photoId", p))
          .first();
        if (s?.todo === true && s.again === true) n++;
      }
      return { n, rounds: (await ctx.db.query("faceRounds").collect()).length };
    });
    expect(marked).toEqual({ n: world.forgottenPhotos.length, rounds: 1 });
  }, 600_000);

  it("assignCluster: een groepje van 12 foto's aan alice; daarna zijn al haar gezichten van haar", async () => {
    const t = newLimitedT();
    const world = await wp56World(t);
    const clusterId = [...world.xClusters.keys()][3]!;
    await plannedAfter(t, "assignCluster (12 foto's, alice)", PLANNED.typical, () =>
      as.bob(t).mutation(facesApi.assignCluster, { groupId: world.groups.A, clusterId, userId: world.x }),
    );
    const owners = await xOwners(t, world);
    expect([...owners.values()].filter((o) => o !== world.x)).toEqual([]);
  }, 600_000);
});
