import { describe, expect, it } from "vitest";
import { facesInternal, useFacesEnv, type R } from "./_faces";
import {
  begin,
  claimable,
  claimBatch,
  end,
  lastRun,
  newLimitedT,
  prodLike,
  SCALE,
  scaleWorld,
  serviceRun,
} from "./_scale";
import { ids, sorted, expectOnce, expectOneScanPerPhoto } from "./_wp55";

// WP55 — gezichten op de schaal van prod. Spec:
// docs/work-packages/WP55-gezichten-prod-schaal.md §A3–§A9.
//
// Elke test draait met de grenzen van Convex (`transactionLimits`), op
// minstens 4000 foto's (twee keer prod). Het vangnet en de controle met de
// helft van de grenzen (§A2.4).
//
// Dit bestand: invariant 1 en 2, claimen en een achterstand.
// (WP58: wp55.test.ts opgesplitst zodat de delen naast elkaar draaien; de
// tests zelf zijn ongewijzigd. Gedeelde hulp: _wp55.ts.)

useFacesEnv();

// --- invariant 1 en 2: claimen ---------------------------------------------------------

describe("invariant 1: claimen en het begin van een run binnen de grenzen", () => {
  it("alle groepen uit (prod vandaag, ×2): één run zonder 500 registreert elke foto, claimt niets en telt als geslaagd", async () => {
    const t = newLimitedT();
    const world = await scaleWorld(t, { n: SCALE, ...prodLike, on: [] });
    const { claimed } = await serviceRun(t);
    expect(claimed).toEqual([]);
    await expectOneScanPerPhoto(t, world);
    const run = await lastRun(t);
    expect(run).toMatchObject({ finished: true, succeeded: true, claimed: 0 });
    // Een tweede run: weer niets, weer geslaagd.
    expect((await serviceRun(t)).claimed).toEqual([]);
    expect(await lastRun(t)).toMatchObject({ finished: true, succeeded: true });
  }, 300_000);

  it("één groep aan met 4000 foto's te doen: begin en claim binnen de grenzen; zonder claim telt de run niet (besluit 17)", async () => {
    const t = newLimitedT();
    const world = await scaleWorld(t, { n: SCALE, groups: () => ["A"], on: ["A"] });
    const idle = await begin(t);
    await end(t, idle);
    expect(await lastRun(t)).toMatchObject({ finished: true, succeeded: false, claimed: 0 });
    const runId = await begin(t);
    const first = await claimBatch(t, runId, 50);
    expect(first).toHaveLength(50);
    expectOnce(ids(first));
    const all = claimable(world, ["A"]);
    for (const id of ids(first)) expect(all.has(id), id).toBe(true);
    const second = await claimBatch(t, runId, 50);
    expect(second).toHaveLength(50);
    expectOnce([...ids(first), ...ids(second)]);
  }, 300_000);
});

describe("invariant 1 en 2: een achterstand groter dan één aanroep", () => {
  it("3950 foto's in een groep die uit staat vóór 50 in een groep die aan staat: één run claimt precies die 50, elk één keer", async () => {
    const t = newLimitedT();
    const world = await scaleWorld(t, { n: SCALE, groups: (i) => (i < SCALE - 50 ? ["B"] : ["A"]), on: ["A"] });
    const { claimed } = await serviceRun(t);
    expectOnce(ids(claimed));
    expect(sorted(ids(claimed))).toEqual(sorted(claimable(world, ["A"])));
    expect(await lastRun(t)).toMatchObject({ finished: true, succeeded: true, claimed: 50 });
    await expectOneScanPerPhoto(t, world);
    expect((await serviceRun(t)).claimed).toEqual([]);
  }, 300_000);

  it("besluit 17: werk ná de eerste 500 nieuwe foto's telt ook als werk bij het begin", async () => {
    const t = newLimitedT();
    await scaleWorld(t, { n: SCALE, groups: (i) => (i < SCALE - 1 ? ["B"] : ["A"]), on: ["A"] });
    const runId = await begin(t);
    await end(t, runId);
    expect(await lastRun(t)).toMatchObject({ finished: true, succeeded: false, claimed: 0 });
  }, 300_000);

  it("foto's zonder formaten houden de rest niet op: 4000 zonder vóór 50 met; daarna komt een foto zodra hij formaten heeft", async () => {
    const t = newLimitedT();
    const n = SCALE + 50;
    const world = await scaleWorld(t, { n, groups: () => ["A"], kind: (i) => (i < SCALE ? "noFormats" : "photo"), on: ["A"] });
    const idle = await begin(t);
    await end(t, idle);
    expect(await lastRun(t), "werk bij het begin: de 50 met formaten").toMatchObject({ succeeded: false });
    const { claimed } = await serviceRun(t);
    expectOnce(ids(claimed));
    expect(sorted(ids(claimed))).toEqual(sorted(claimable(world, ["A"])));
    // Een foto zonder formaten krijgt ze alsnog (zoals de backfill van WP25).
    const late = world.photos[7]!.photoId;
    await t.run(async (ctx) => {
      const blob = await ctx.storage.store(new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe1])]));
      await ctx.db.patch(late, { formats: { klein: blob, groot: blob } });
    });
    expect(ids((await serviceRun(t)).claimed)).toEqual([late]);
  }, 300_000);

  it("prod-achtig met alleen B aan (filmpjes, foto's zonder formaten, foto's in geen album, A met 3000 foto's uit): één run verwerkt precies wat moet, elk één keer", async () => {
    const t = newLimitedT();
    const world = await scaleWorld(t, { n: SCALE, ...prodLike, on: ["B"] });
    const { claimed } = await serviceRun(t);
    expectOnce(ids(claimed));
    expect(sorted(ids(claimed))).toEqual(sorted(claimable(world, ["B"])));
    // De stand van een foto zonder EXIF-stand is 1.
    expect(new Set(claimed.map((c) => c.orientation))).toEqual(new Set([1]));
    expect(await lastRun(t)).toMatchObject({ finished: true, succeeded: true });
    await expectOneScanPerPhoto(t, world);
    expect((await serviceRun(t)).claimed).toEqual([]);
    const status = (await t.query(facesInternal.status, {})) as R;
    expect(status.photos).toBe(world.photos.filter((p) => p.kind !== "video").length);
  }, 600_000);
});
