import { describe, expect, it } from "vitest";
import { as, groupsFaces, useFacesEnv, type T } from "./_faces";
import {
  claimable,
  drainAll,
  faceStates,
  inOnGroup,
  newHalfLimitedT,
  newLimitedT,
  prodLike,
  SCALE,
  scaleWorld,
  seedFaces,
  serviceRun,
  type Key,
  type ScaleWorld,
} from "./_scale";
import { sweepRef, ids, sorted, expectOnce, expectNoFailures } from "./_wp55";

// WP55 — gezichten op de schaal van prod. Spec:
// docs/work-packages/WP55-gezichten-prod-schaal.md §A3–§A9.
//
// Elke test draait met de grenzen van Convex (`transactionLimits`), op
// minstens 4000 foto's (twee keer prod). Het vangnet en de controle met de
// helft van de grenzen (§A2.4).
//
// Dit bestand: invariant 2 (multi-user) en invariant 3, het vangnet.
// (WP58: wp55.test.ts opgesplitst zodat de delen naast elkaar draaien; de
// tests zelf zijn ongewijzigd. Gedeelde hulp: _wp55.ts.)

useFacesEnv();

describe("invariant 2 en multi-user: niets overslaan dat open moet blijven", () => {
  /** A en B elk 100 foto's, C de rest; alles uit en al geregistreerd. */
  async function registered(t: T): Promise<ScaleWorld> {
    const world = await scaleWorld(t, {
      n: SCALE,
      groups: (i): Key[] => (i % 40 === 0 ? ["A"] : i % 40 === 20 ? ["B"] : ["C"]),
      on: [],
    });
    expect((await serviceRun(t)).claimed).toEqual([]);
    return world;
  }

  it("de schakelaar gaat aan (FG2) na een run die alles oversloeg: de volgende run claimt die foto's, elk één keer", async () => {
    const t = newLimitedT();
    const world = await registered(t);
    await as.bob(t).mutation(groupsFaces.setFaceRecognition, { groupId: world.groups.A, on: true });
    await drainAll(t);
    await expectNoFailures(t);
    const { claimed } = await serviceRun(t);
    expectOnce(ids(claimed));
    expect(sorted(ids(claimed))).toEqual(sorted(claimable(world, ["A"])));
  }, 300_000);

  it("een tweede groep gaat aan tijdens een run: uiterlijk de volgende run claimt ook die foto's; niets dubbel", async () => {
    const t = newLimitedT();
    const world = await registered(t);
    await as.bob(t).mutation(groupsFaces.setFaceRecognition, { groupId: world.groups.A, on: true });
    await drainAll(t);
    const during = await serviceRun(t, {
      afterFirstClaim: async () => {
        await as.dave(t).mutation(groupsFaces.setFaceRecognition, { groupId: world.groups.B, on: true });
        await drainAll(t);
      },
    });
    const next = await serviceRun(t);
    const all = [...ids(during.claimed), ...ids(next.claimed)];
    expectOnce(all);
    expect(sorted(all)).toEqual(sorted(claimable(world, ["A", "B"])));
    await expectNoFailures(t);
  }, 300_000);
});

// --- invariant 3: het vangnet ------------------------------------------------------------

describe("invariant 3: het vangnet in stappen, elke stap binnen de helft van de grenzen", () => {
  it("alle groepen uit en geen enkel gezicht (prod vandaag, ×2): het vangnet loopt zonder fout", async () => {
    const t = newHalfLimitedT();
    await scaleWorld(t, { n: SCALE, ...prodLike, on: [] });
    await t.mutation(sweepRef, {});
    await drainAll(t);
    await expectNoFailures(t);
  }, 300_000);

  it("prod-achtig met gezichten, A aan: daarna geen kenmerken meer buiten een groep die aan staat; de rest precies zoals het was", async () => {
    const t = newHalfLimitedT();
    const on: Key[] = ["A"];
    const world = await scaleWorld(t, { n: SCALE, ...prodLike, on });
    const faces = await seedFaces(t, world);
    const before = await faceStates(t);
    await t.mutation(sweepRef, {});
    await drainAll(t);
    await expectNoFailures(t);
    const after = await faceStates(t);
    let wiped = 0;
    for (const f of faces) {
      const was = before.get(f.faceId)!;
      const now = after.get(f.faceId)!;
      expect(now, `gezicht ${f.faceId} bestaat nog`).toBeDefined();
      if (f.sort === "manual" || inOnGroup(world, f.photoId, on)) {
        expect(now, `${f.sort} op ${f.photoId} blijft`).toEqual(was);
        continue;
      }
      wiped++;
      expect(now.embedding, `${f.sort} op ${f.photoId}: kenmerken weg`).toBe(false);
      expect(now.cluster).toBeUndefined();
      expect(now.open).toBeUndefined();
      if (f.sort === "auto") expect(now.userId, "de automatische toewijzing vervalt").toBeUndefined();
    }
    expect(wiped, "er viel iets te wissen").toBeGreaterThan(300);
  }, 600_000);
});
