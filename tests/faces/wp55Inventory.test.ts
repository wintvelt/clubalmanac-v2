import { describe, expect, it } from "vitest";
import { internal } from "../../convex/_generated/api";
import { as, consent, facesInternal, FIXED_NOW, groupsFaces, useFacesEnv, type R } from "./_faces";
import { drainAll, faceMonitor, newLimitedT, prodLike, SCALE, scaleWorld, seedFaces } from "./_scale";
import { expectNoFailures } from "./_wp55";

// WP55 — gezichten op de schaal van prod. Spec:
// docs/work-packages/WP55-gezichten-prod-schaal.md §A3–§A9.
//
// Elke test draait met de grenzen van Convex (`transactionLimits`), op
// minstens 4000 foto's (twee keer prod). Het vangnet en de controle met de
// helft van de grenzen (§A2.4).
//
// Dit bestand: invariant 5, de inventaris (zonder de groepjes van 400).
// (WP58: wp55.test.ts opgesplitst zodat de delen naast elkaar draaien; de
// tests zelf zijn ongewijzigd. Gedeelde hulp: _wp55.ts.)

useFacesEnv();

// --- invariant 5: de inventaris -------------------------------------------------------------

describe("invariant 5: de inventaris op 4000 foto's", () => {
  it("faces:status op 4000 foto's met gezichten en rijen in faceScans", async () => {
    const t = newLimitedT();
    const world = await scaleWorld(t, { n: SCALE, ...prodLike, on: ["A"] });
    await seedFaces(t, world);
    await t.run(async (ctx) => {
      for (const p of world.photos) {
        await ctx.db.insert("faceScans", { photoId: p.photoId, photoCreatedAt: FIXED_NOW, todo: false, failures: 0 });
      }
    });
    const status = (await t.query(facesInternal.status, {})) as R;
    expect(status.photos).toBe(world.photos.filter((p) => p.kind !== "video").length);
  }, 300_000);

  it("FG2 en FG1 (schakelaar aan en uit) met 4000 foto's in de groep: elke geplande stap binnen de grenzen", async () => {
    const t = newLimitedT();
    const world = await scaleWorld(t, { n: SCALE, groups: () => ["A"], on: [] });
    // Zoals na de eerste run met alles uit: elke foto geregistreerd en overgeslagen.
    await t.run(async (ctx) => {
      for (const p of world.photos) {
        await ctx.db.insert("faceScans", { photoId: p.photoId, photoCreatedAt: FIXED_NOW, todo: false, failures: 0 });
      }
    });
    await as.bob(t).mutation(groupsFaces.setFaceRecognition, { groupId: world.groups.A, on: true });
    await drainAll(t);
    await expectNoFailures(t);
    // FG2: elke foto die de service nooit had, staat weer open.
    const open = await t.run(async (ctx) => (await ctx.db.query("faceScans").collect()).filter((s) => s.todo).length);
    expect(open).toBe(SCALE);
    await as.bob(t).mutation(groupsFaces.setFaceRecognition, { groupId: world.groups.A, on: false });
    await drainAll(t);
    await expectNoFailures(t);
  }, 300_000);

  it("reassessGroup en reassessUser met 4000 foto's in de groep", async () => {
    const t = newLimitedT();
    const world = await scaleWorld(t, { n: SCALE, groups: () => ["A"], on: ["A"] });
    await consent(t, "carol");
    await t.mutation(internal.faces.reassessGroup, { groupId: world.groups.A });
    await t.mutation(internal.faces.reassessUser, { userId: world.w.users.carol, rescan: false });
    await t.mutation(internal.faces.reassessUser, { userId: world.w.users.carol, rescan: true });
    await drainAll(t);
    await expectNoFailures(t);
  }, 300_000);

  it("de samenvatting van de groepjes opbouwen en controleren (WP53) met 4000 foto's in de groep", async () => {
    const t = newLimitedT();
    const world = await scaleWorld(t, { n: SCALE, groups: () => ["A"], on: ["A"] });
    await seedFaces(t, world);
    await t.mutation(internal.faces.rebuildClusterSummaries, { groupId: world.groups.A });
    await drainAll(t);
    await t.mutation(internal.faces.checkClusterSummaries, {});
    await drainAll(t);
    await expectNoFailures(t);
    const mon = await faceMonitor(t);
    expect(mon.lines.filter((l) => /groepjes/i.test(l))).toEqual([]);
  }, 600_000);
});
