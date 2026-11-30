import { describe, expect, it, vi } from "vitest";
import { getFunctionName, type FunctionReference } from "convex/server";
import crons from "../../convex/crons";
import { internal } from "../../convex/_generated/api";
import {
  as,
  consent,
  docsOf,
  face,
  FakeService,
  facesInternal,
  FIXED_NOW,
  groupsFaces,
  HOUR,
  inClub,
  LEFT,
  newT,
  person,
  seedPhoto,
  seedWorld,
  settle,
  useFacesEnv,
  type R,
  type T,
} from "./_faces";
import {
  begin,
  checkSwitchedOffRef,
  claimable,
  claimBatch,
  drainAll,
  drainDue,
  end,
  faceMonitor,
  faceStates,
  failedScheduled,
  inOnGroup,
  isNotRunLine,
  isStuckLine,
  lastRun,
  newHalfLimitedT,
  newLimitedT,
  prodLike,
  runSwitchCheck,
  SCALE,
  scaleWorld,
  scanCounts,
  seedBigClusters,
  seedFaces,
  serviceRun,
  summaryCounts,
  stuckCount,
  type Key,
  type ScaleWorld,
} from "./_scale";

// WP55 — gezichten op de schaal van prod. Spec:
// docs/work-packages/WP55-gezichten-prod-schaal.md §A3–§A9.
//
// Elke test draait met de grenzen van Convex (`transactionLimits`), op
// minstens 4000 foto's (twee keer prod). Het vangnet en de controle met de
// helft van de grenzen (§A2.4).

useFacesEnv();

const sweepRef = (
  internal as unknown as { faces: { sweepSwitchedOff: FunctionReference<"mutation", "internal", Record<string, never>> } }
).faces.sweepSwitchedOff;

type Cron = { name: string; schedule: { type: string; hourUTC?: number; minuteUTC?: number } };
const allCrons = () => (crons as unknown as { crons: Record<string, Cron> }).crons;

const ids = (xs: { photoId: string }[]) => xs.map((x) => x.photoId as string);
const sorted = (xs: Iterable<string>) => [...xs].sort();

function expectOnce(claimed: string[]): void {
  const seen = new Set<string>();
  const twice = claimed.filter((id) => (seen.has(id) ? true : (seen.add(id), false)));
  expect(twice, "een foto twee keer geclaimd").toEqual([]);
}

async function expectNoFailures(t: T): Promise<void> {
  expect(await failedScheduled(t), "geplande functies die faalden").toEqual([]);
}

/** Na een run: elke foto precies één rij in faceScans (gate-stap 1). */
async function expectOneScanPerPhoto(t: T, world: ScaleWorld): Promise<void> {
  const counts = await scanCounts(t);
  const missing = world.photos.filter((p) => (counts.get(p.photoId) ?? 0) === 0).length;
  const double = world.photos.filter((p) => (counts.get(p.photoId) ?? 0) > 1).length;
  expect({ missing, double }).toEqual({ missing: 0, double: 0 });
}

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

// --- invariant 4: MON1 en de controle ------------------------------------------------------

describe("invariant 4: de controle buiten MON1", () => {
  it("cron 'faces switch check': dagelijks, na het vangnet (04:15) en vóór MON1 (04:30), naar faces:checkSwitchedOff", () => {
    const job = allCrons()["faces switch check"];
    expect(job, "cron 'faces switch check'").toBeDefined();
    expect(job!.schedule.type).toBe("daily");
    const at = (job!.schedule.hourUTC ?? 0) * 60 + (job!.schedule.minuteUTC ?? 0);
    const sweep = allCrons()["faces switch sweep"]!.schedule;
    const mon1 = allCrons()["integrity check"]!.schedule;
    expect(at).toBeGreaterThan((sweep.hourUTC ?? 0) * 60 + (sweep.minuteUTC ?? 0));
    expect(at).toBeLessThan((mon1.hourUTC ?? 0) * 60 + (mon1.minuteUTC ?? 0));
    expect(job!.name).toBe(getFunctionName(checkSwitchedOffRef));
  });

  /**
   * A aan; B lang geleden uit; C pas een uur vóór de controle uit. De
   * gezichten zijn drie uur oud als de controle loopt.
   */
  async function checkWorld(t: T) {
    const on: Key[] = ["A"];
    const checkAt = FIXED_NOW + 3 * HOUR;
    const world = await scaleWorld(t, { n: SCALE, ...prodLike, on, switchedAt: { C: checkAt - HOUR } });
    const faces = await seedFaces(t, world);
    // Zoals nu (A11 van WP43): automatisch of in een groepje, met kenmerken,
    // op een foto in geen groep die aan staat, en dat al meer dan twee uur.
    const expected = faces.filter((f) => {
      if (f.sort === "manual") return false;
      const p = world.photos.find((x) => x.photoId === f.photoId)!;
      if (p.groups.some((g) => on.includes(g))) return false;
      return !p.groups.includes("C");
    }).length;
    vi.setSystemTime(checkAt);
    return { world, faces, expected };
  }

  it("op 4000 foto's: de controle telt dezelfde gezichten als MON1 nu; MON1 leest daarvoor bijna niets", async () => {
    const t = newHalfLimitedT();
    const { expected } = await checkWorld(t);
    expect(expected).toBeGreaterThan(50);
    await runSwitchCheck(t);
    await expectNoFailures(t);
    const mon = await faceMonitor(t);
    expect(stuckCount(mon.lines)).toBe(expected);
    expect(mon.lines.filter(isNotRunLine)).toEqual([]);
    // Geen hele tabellen: hooguit 100 documenten, ongeacht het aantal foto's.
    expect(mon.documentsRead, "documenten gelezen door het gezichtendeel van MON1").toBeLessThanOrEqual(100);
    expect(mon.databaseQueries, "index-reads van het gezichtendeel van MON1").toBeLessThanOrEqual(30);
  }, 600_000);

  it("de controle schrijft niets buiten zijn eigen uitkomst", async () => {
    const t = newHalfLimitedT();
    await checkWorld(t);
    const tables = ["faces", "faceEmbeddings", "faceScans", "photoPeople", "photos", "albumPhotos", "groups", "clusterSummaries"];
    const before = await docsOf(t, tables);
    await runSwitchCheck(t);
    expect(await docsOf(t, tables)).toEqual(before);
  }, 600_000);

  it("ook alles uit en geen enkel gezicht (prod vandaag, ×2): de controle loopt zonder fout; geen regel", async () => {
    const t = newHalfLimitedT();
    await scaleWorld(t, { n: SCALE, ...prodLike, on: [] });
    await runSwitchCheck(t);
    await expectNoFailures(t);
    const mon = await faceMonitor(t);
    expect(mon.lines.filter((l) => isStuckLine(l) || isNotRunLine(l))).toEqual([]);
  }, 300_000);
});

describe("invariant 4: MON1 meldt als de controle niet liep", () => {
  const report = async (t: T) => (await t.query(internal.migration.integrityReport, {})) as string[];

  /** Een gezicht in een groepje op een foto in de club (aan). */
  async function oneOpenFace(t: T) {
    const w = await seedWorld(t);
    const p = await seedPhoto(t, w.users.bob, { albums: inClub(w) });
    const service = new FakeService().set(p.photoId, [face(LEFT, person(42))]);
    await settle(t, service);
    return { w, photoId: p.photoId };
  }

  it("nooit gelopen en een gezicht dat het vangnet zou wissen: een regel 'liep niet', zonder 'gezicht' en 'groepjes'", async () => {
    const t = newT();
    await oneOpenFace(t);
    vi.setSystemTime(FIXED_NOW + 49 * HOUR);
    const lines = (await report(t)).filter(isNotRunLine);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("faces:checkSwitchedOff");
    expect(lines[0]).not.toMatch(/gezicht/i);
    expect(lines[0]).not.toMatch(/groepjes/i);
  });

  it("ook zonder FACES_SECRET (zoals de regel over kenmerken)", async () => {
    const t = newT();
    await oneOpenFace(t);
    delete process.env.FACES_SECRET;
    vi.setSystemTime(FIXED_NOW + 49 * HOUR);
    expect((await report(t)).filter(isNotRunLine)).toHaveLength(1);
  });

  it("zonder zulke gezichten geen regel", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await seedPhoto(t, w.users.bob, { albums: inClub(w) });
    await settle(t, new FakeService());
    vi.setSystemTime(FIXED_NOW + 72 * HOUR);
    expect((await report(t)).filter(isNotRunLine)).toEqual([]);
  });

  it("na een afgeronde controle 47 uur geen regel; na 49 uur wel", async () => {
    const t = newT();
    await oneOpenFace(t);
    await runSwitchCheck(t);
    const done = Date.now();
    vi.setSystemTime(done + 47 * HOUR);
    expect((await report(t)).filter(isNotRunLine)).toEqual([]);
    vi.setSystemTime(done + 49 * HOUR);
    expect((await report(t)).filter(isNotRunLine)).toHaveLength(1);
  });

  it("de uitkomst van de laatste afgeronde controle: kenmerken die bleven hangen, en weg na het vangnet en een nieuwe controle", async () => {
    const t = newT();
    const { w } = await oneOpenFace(t);
    // Zoals data van vóór besluit 20 (FG1 liep niet): de schakelaar uit zonder cascade.
    await t.run(async (ctx) => {
      await ctx.db.patch(w.groups.club, { faceRecognition: false, faceRecognitionAt: FIXED_NOW });
    });
    vi.setSystemTime(FIXED_NOW + 3 * HOUR);
    await runSwitchCheck(t);
    expect((await report(t)).filter(isStuckLine)).toHaveLength(1);
    await t.mutation(sweepRef, {});
    await drainDue(t);
    // MON1 leest de uitkomst, rekent niet zelf: pas na een nieuwe controle weg.
    expect((await report(t)).filter(isStuckLine)).toHaveLength(1);
    await runSwitchCheck(t);
    expect((await report(t)).filter(isStuckLine)).toEqual([]);
  });
});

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
