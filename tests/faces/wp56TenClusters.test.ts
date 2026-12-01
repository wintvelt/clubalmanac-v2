import { describe, expect, it } from "vitest";
import { as, facesApi, useFacesEnv } from "./_faces";
import { newLimitedT } from "./_scale";
import { wp56World } from "./_wp56";
import { PLANNED, plannedAfter, xOwners } from "./_wp56Bounds";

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
// Dit bestand: invariant 2, tien groepjes kort na elkaar.
// (WP58: wp56.test.ts opgesplitst zodat de delen naast elkaar draaien; de
// tests zelf zijn ongewijzigd. Getallen en gedeelde hulp: _wp56Bounds.ts.)

useFacesEnv();

// =====================================================================================
// Invariant 2: begrensd per toewijzing, en samengevoegd
// =====================================================================================

describe("invariant 2: al het geplande werk van één toewijzing samen begrensd (twee keer prod)", () => {
  it("tien groepjes kort na elkaar aan alice: samengevoegd, niet tien keer het werk", async () => {
    const t = newLimitedT();
    const world = await wp56World(t);
    const clusters = [...world.xClusters.keys()].slice(0, 10);
    await plannedAfter(t, "tien keer assignCluster (alice)", PLANNED.tenSame, async () => {
      for (const clusterId of clusters) {
        await as.bob(t).mutation(facesApi.assignCluster, { groupId: world.groups.A, clusterId, userId: world.x });
      }
    });
    const owners = await xOwners(t, world);
    expect([...owners.values()].filter((o) => o !== world.x)).toEqual([]);
  }, 1_800_000);
});
