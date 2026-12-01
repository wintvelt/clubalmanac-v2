import { describe, expect, it, vi } from "vitest";
import { getFunctionName } from "convex/server";
import { internal } from "../../convex/_generated/api";
import {
  docsOf,
  face,
  FakeService,
  FIXED_NOW,
  HOUR,
  inClub,
  LEFT,
  newT,
  person,
  seedPhoto,
  seedWorld,
  settle,
  useFacesEnv,
  type T,
} from "./_faces";
import {
  checkSwitchedOffRef,
  drainDue,
  faceMonitor,
  isNotRunLine,
  isStuckLine,
  newHalfLimitedT,
  prodLike,
  runSwitchCheck,
  SCALE,
  scaleWorld,
  seedFaces,
  stuckCount,
  type Key,
} from "./_scale";
import { sweepRef, allCrons, expectNoFailures } from "./_wp55";

// WP55 — gezichten op de schaal van prod. Spec:
// docs/work-packages/WP55-gezichten-prod-schaal.md §A3–§A9.
//
// Elke test draait met de grenzen van Convex (`transactionLimits`), op
// minstens 4000 foto's (twee keer prod). Het vangnet en de controle met de
// helft van de grenzen (§A2.4).
//
// Dit bestand: invariant 4, de controle en MON1.
// (WP58: wp55.test.ts opgesplitst zodat de delen naast elkaar draaien; de
// tests zelf zijn ongewijzigd. Gedeelde hulp: _wp55.ts.)

useFacesEnv();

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
