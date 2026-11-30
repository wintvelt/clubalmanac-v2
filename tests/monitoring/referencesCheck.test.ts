import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getFunctionName } from "convex/server";
import crons from "../../convex/crons";
import { internal } from "../../convex/_generated/api";
import { MONITORED_TABLES } from "../../convex/monitoring";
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
} from "../faces/_faces";
import {
  afterBlobRound,
  checkReferencesRef,
  failedScheduled,
  isReferenceLine,
  isReferencesNotRunLine,
  newHalfLimitedT,
  newThreeQuarterLimitedT,
  prodLike,
  runMon1,
  runReferencesCheck,
  runSwitchCheck,
  SCALE,
  scaleWorld,
  type Kind,
} from "../faces/_scale";

// WP55 besluit B1 — de controle van de verwijzingen (`MONITORED_FKS`, alle
// tabellen) in stappen, buiten MON1. Spec:
// docs/work-packages/WP55-gezichten-prod-schaal.md §B1.
//
// MON1 (`integrityCheck`) leest alleen de uitkomst; `integrityReport` (verify,
// WP12) blijft de volledige controle in één keer doen en is hier het orakel
// voor "dezelfde regels als nu" (§B1.3).

useFacesEnv();

// MON1 plant bij drift een mail. Zonder Mailjet-env faalt die geplande
// action (UNVERIFIED_SENDER), en dan slaat `expectNoFailures` aan op de mail
// in plaats van op de controle. Zoals tests/monitoring/integrity.test.ts:
// de env gezet en Mailjet nagespeeld (`useFacesEnv` haalt de stub weer weg).
const MAILJET_ENV = ["MAILJET_VERIFIED_SENDERS", "MAILJET_API_KEY", "MAILJET_API_SECRET"] as const;
beforeEach(() => {
  process.env.MAILJET_VERIFIED_SENDERS = "info@clubalmanac.com";
  process.env.MAILJET_API_KEY = "k";
  process.env.MAILJET_API_SECRET = "s";
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(new Response(JSON.stringify({ Messages: [{ Status: "success" }] }), { status: 200 })),
  );
});
afterEach(() => {
  for (const n of MAILJET_ENV) delete process.env[n];
});

type Cron = { name: string; schedule: { type: string; hourUTC?: number; minuteUTC?: number } };
const allCrons = () => (crons as unknown as { crons: Record<string, Cron> }).crons;
const minutes = (c: Cron) => (c.schedule.hourUTC ?? 0) * 60 + (c.schedule.minuteUTC ?? 0);

const refLines = (lines: string[]) => lines.filter(isReferenceLine).sort();

async function expectNoFailures(t: T): Promise<void> {
  expect(await failedScheduled(t), "geplande functies die faalden").toEqual([]);
}

/**
 * Een kleine wereld met losse verwijzingen in verschillende tabellen, ook die
 * van de gezichten, verplicht en optioneel. Geeft de verwachte regels.
 */
async function driftWorld(t: T): Promise<string[]> {
  const w = await seedWorld(t);
  const p = await seedPhoto(t, w.users.bob, { albums: inClub(w) });
  await settle(t, new FakeService().set(p.photoId, [face(LEFT, person(5))]));
  return await t.run(async (ctx) => {
    const now = Date.now();
    // albumLastSeen.albumId → een album dat weg is.
    const gone = await ctx.db.insert("albums", { groupId: w.groups.club, name: "Weg", createdBy: w.users.bob, createdAt: now });
    const seen = await ctx.db.insert("albumLastSeen", { userId: w.users.alice, albumId: gone, lastSeenAt: now });
    // albumPhotos.albumId → hetzelfde album.
    const ap = await ctx.db.insert("albumPhotos", {
      albumId: gone,
      photoId: p.photoId,
      groupId: w.groups.club,
      addedAt: now,
      addedBy: w.users.bob,
    });
    await ctx.db.delete(gone);
    // groups.coverPhotoId (optioneel) → een foto die weg is.
    const storageId = await ctx.storage.store(new Blob([new Uint8Array([0xff, 0xd8, 9])]));
    const photo = await ctx.db.insert("photos", { ownerId: w.users.bob, storageId, createdAt: now });
    await ctx.db.patch(w.groups.other, { coverPhotoId: photo });
    await ctx.db.delete(photo);
    await ctx.storage.delete(storageId);
    // faces.userId (optioneel) → een lid dat weg is.
    const ghost = await ctx.db.insert("users", { subject: "user_ghost", email: "ghost@x.com", photoCount: 0, photoLimit: 1000, createdAt: now });
    const ghostFace = await ctx.db.insert("faces", {
      photoId: p.photoId,
      box: { x: 0.7, y: 0.7, w: 0.1, h: 0.1 },
      score: 0.9,
      userId: ghost,
      how: "member",
    });
    await ctx.db.delete(ghost);
    // faceEmbeddings.faceId → een gezicht dat weg is.
    const lost = await ctx.db.insert("faces", { photoId: p.photoId, box: { x: 0.5, y: 0.5, w: 0.1, h: 0.1 }, score: 0.9 });
    const emb = await ctx.db.insert("faceEmbeddings", { faceId: lost, embedding: person(6) });
    await ctx.db.delete(lost);
    return [
      `albumLastSeen/${seen}: albumId dangling`,
      `albumPhotos/${ap}: albumId dangling`,
      `groups/${w.groups.other}: coverPhotoId dangling`,
      `faces/${ghostFace}: userId dangling`,
      `faceEmbeddings/${emb}: faceId dangling`,
    ];
  });
}

describe("B1: de cron", () => {
  it("'references check': dagelijks na de opruimronde van 03:30 en vóór MON1 (04:30), naar monitoring:checkReferences", () => {
    const job = allCrons()["references check"];
    expect(job, "cron 'references check'").toBeDefined();
    expect(job!.schedule.type).toBe("daily");
    expect(minutes(job!)).toBeGreaterThan(minutes(allCrons()["cleanup old upload idempotency"]!));
    expect(minutes(job!)).toBeLessThan(minutes(allCrons()["integrity check"]!));
    expect(job!.name).toBe(getFunctionName(checkReferencesRef));
  });
});

describe("B1: dezelfde regels als nu, uit de uitkomst", () => {
  it("vóór de controle meldt MON1 geen losse verwijzingen; erna precies wat de volledige controle nu vindt", async () => {
    const t = newT();
    const planted = await driftWorld(t);
    const oracle = refLines((await t.query(internal.migration.integrityReport, {})) as string[]);
    for (const line of planted) expect(oracle, "het orakel vindt de geplante regel").toContain(line);
    // MON1 leest alleen de uitkomst: er is nog geen controle geweest.
    expect(refLines(await runMon1(t))).toEqual([]);
    await runReferencesCheck(t);
    await expectNoFailures(t);
    expect(refLines(await runMon1(t))).toEqual(oracle);
  });

  it("integrityReport (verify) blijft de volledige controle in één keer, ook zonder uitkomst", async () => {
    const t = newT();
    const planted = await driftWorld(t);
    const lines = (await t.query(internal.migration.integrityReport, {})) as string[];
    for (const line of planted) expect(lines).toContain(line);
    expect(lines.filter(isReferencesNotRunLine)).toEqual([]);
  });

  it("de controle schrijft niets in de bewaakte tabellen", async () => {
    const t = newT();
    await driftWorld(t);
    const tables = MONITORED_TABLES as string[];
    const before = await docsOf(t, tables);
    await runReferencesCheck(t);
    expect(await docsOf(t, tables)).toEqual(before);
  });

  it("veel losse verwijzingen (1200): de controle loopt af; MON1 meldt er 1000 en één regel met de rest", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await t.run(async (ctx) => {
      const gone = await ctx.db.insert("albums", { groupId: w.groups.club, name: "Weg", createdBy: w.users.bob, createdAt: Date.now() });
      for (let i = 0; i < 1200; i++) {
        await ctx.db.insert("albumLastSeen", { userId: w.users.alice, albumId: gone, lastSeenAt: Date.now() });
      }
      await ctx.db.delete(gone);
    });
    await runReferencesCheck(t);
    await expectNoFailures(t);
    const lines = await runMon1(t);
    expect(lines.filter(isReferenceLine)).toHaveLength(1000);
    const rest = lines.filter((l) => /verwijzingen/i.test(l) && /\b200\b/.test(l));
    expect(rest, "een regel met de 200 die niet getoond zijn").toHaveLength(1);
  });
});

describe("B1: MON1 meldt als de controle niet liep", () => {
  it("nooit begonnen: geen regel (zoals een deployment vóór de eerste nacht)", async () => {
    const t = newT();
    await driftWorld(t);
    vi.setSystemTime(FIXED_NOW + 72 * HOUR);
    expect((await runMon1(t)).filter(isReferencesNotRunLine)).toEqual([]);
  });

  it("afgerond: 47 uur later geen regel, 49 uur later één, zonder 'gezicht', 'groepjes' of 'schakelaar'", async () => {
    const t = newT();
    await driftWorld(t);
    await runReferencesCheck(t);
    const done = Date.now();
    vi.setSystemTime(done + 47 * HOUR);
    expect((await runMon1(t)).filter(isReferencesNotRunLine)).toEqual([]);
    vi.setSystemTime(done + 49 * HOUR);
    const lines = (await runMon1(t)).filter(isReferencesNotRunLine);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("monitoring:checkReferences");
    expect(lines[0]).not.toMatch(/gezicht|groepjes|schakelaar/i);
  });

  it("begonnen maar blijven steken (4000 foto's, alleen de eerste stap): na 47 uur niets, na 49 uur een regel", async () => {
    const t = newHalfLimitedT();
    await scaleWorld(t, { n: SCALE, ...prodLike, on: ["A"] });
    const start = Date.now();
    await t.mutation(checkReferencesRef, {});
    // De volgende stappen lopen niet (zoals een stap die steeds faalt).
    vi.setSystemTime(start + 47 * HOUR);
    expect((await runMon1(t)).filter(isReferencesNotRunLine)).toEqual([]);
    vi.setSystemTime(start + 49 * HOUR);
    expect((await runMon1(t)).filter(isReferencesNotRunLine)).toHaveLength(1);
  }, 300_000);
});

describe("B1 op 2× prod, na een volledige ronde over Blob bibliotheek", () => {
  const kind = (i: number): Kind => (i % 50 === 0 ? "video" : "photo");

  it("de controle loopt in stappen onder de helft van de grenzen en vindt losse verwijzingen aan het eind van grote tabellen", async () => {
    const t = newHalfLimitedT();
    const world = await scaleWorld(t, { n: SCALE, groups: prodLike.groups, kind, on: ["A"] });
    await afterBlobRound(t, world);
    // Aan het eind van albumPhotos, faces en faceEmbeddings.
    const planted = await t.run(async (ctx) => {
      const now = Date.now();
      const photoId = world.photos[world.photos.length - 1]!.photoId;
      const gone = await ctx.db.insert("albums", { groupId: world.groups.A, name: "Weg", createdBy: world.w.users.bob, createdAt: now });
      const ap = await ctx.db.insert("albumPhotos", { albumId: gone, photoId, groupId: world.groups.A, addedAt: now, addedBy: world.w.users.bob });
      await ctx.db.delete(gone);
      const ghost = await ctx.db.insert("users", { subject: "user_ghost", email: "ghost@x.com", photoCount: 0, photoLimit: 1000, createdAt: now });
      const ghostFace = await ctx.db.insert("faces", { photoId, box: { x: 0.8, y: 0.8, w: 0.1, h: 0.1 }, score: 0.9, userId: ghost, how: "member" });
      await ctx.db.delete(ghost);
      const lost = await ctx.db.insert("faces", { photoId, box: { x: 0.9, y: 0.9, w: 0.05, h: 0.05 }, score: 0.9 });
      const emb = await ctx.db.insert("faceEmbeddings", { faceId: lost, embedding: person(9) });
      await ctx.db.delete(lost);
      return [
        `albumPhotos/${ap}: albumId dangling`,
        `faces/${ghostFace}: userId dangling`,
        `faceEmbeddings/${emb}: faceId dangling`,
      ].sort();
    });
    await runReferencesCheck(t);
    await expectNoFailures(t);
    expect(refLines(await runMon1(t))).toEqual(planted);
  }, 600_000);

  it("MON1 zelf blijft onder 75% van de grenzen en is schoon (eigen beelden per foto, zoals prod)", async () => {
    const t = newThreeQuarterLimitedT();
    const world = await scaleWorld(t, { n: SCALE, groups: prodLike.groups, kind, on: ["A"], distinctBlobs: true });
    // Na `scaleWorld`: `seedWorld` zet het geheim (en dan zou MON1 "geen geslaagde run" melden).
    delete process.env.FACES_SECRET;
    await afterBlobRound(t, world);
    await runReferencesCheck(t);
    await runSwitchCheck(t);
    await expectNoFailures(t);
    expect(await runMon1(t)).toEqual([]);
    const last = await t.run(async (ctx) => await ctx.db.query("monitoringRuns").order("desc").first());
    expect(last?.driftFound).toBe(false);
  }, 600_000);
});

