import { describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import type { FunctionReference, GenericDatabaseReader } from "convex/server";
import schema from "../../convex/schema";
import { api, internal } from "../../convex/_generated/api";
import type { DataModel, Id } from "../../convex/_generated/dataModel";
import * as facesModule from "../../convex/faces";
import { modules } from "../_helpers/modules";
import { seedMember } from "../_helpers/membership";
import { withUser } from "../_helpers/auth";
import {
  as,
  consent,
  DAY,
  DIM,
  drain,
  face,
  faceAt,
  facesApi,
  FakeService,
  FIXED_NOW,
  inClub,
  inOther,
  claimOk,
  finish,
  LEFT,
  MODEL,
  newT,
  person,
  result,
  RIGHT,
  sameAs,
  seedPhoto,
  seedWorld,
  settle,
  startRunOk,
  useFacesEnv,
  whoAt,
  withReference,
  type PhotoOfItem,
  type R,
  type T,
  type Who,
} from "./_faces";
import { faceMonitor, newLimitedT, scaleWorld } from "./_scale";
import {
  diffRows,
  drainMetered,
  look,
  faceRows,
  fullReassessment,
  jobIds,
  metered,
  SLOT,
  summaryRows,
  wp56World,
  type Job,
  type Reads,
  type Wp56World,
} from "./_wp56";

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

useFacesEnv();

// --- de getallen (§A4) -------------------------------------------------------------

const MiB = 1024 * 1024;

/** Invariant 2: per toewijzing, al het geplande werk samen. */
const PLANNED = {
  /** Een lid met hooguit 150 foto's (alice), of een groepje van 12 foto's. */
  typical: { documents: 25_000, bytes: 25 * MiB, calls: 10 },
  /** Het lid met de meeste foto's (carol: 800 automatisch, 50 referenties). */
  big: { documents: 50_000, bytes: 50 * MiB, calls: 20 },
  /** Tien groepjes kort na elkaar aan hetzelfde lid. */
  tenSame: { documents: 80_000, bytes: 80 * MiB, calls: 40 },
  /** Tien leden die elk een referentie kwijtraken, kort na elkaar: tien keer `typical`. */
  tenDifferent: { documents: 250_000, bytes: 250 * MiB, calls: 100 },
  /** Elke geplande aanroep afzonderlijk. */
  perCall: { documents: 8_000, bytes: 8 * MiB },
};

/** Invariant 3: één mutation, bij de omvang van invariant 2 (groepjes van 12 foto's). */
const MUTATION = { assign: 600, unassign: 600, assignCluster: 300, markNotMember: 200, bytes: 1 * MiB };

/** Invariant 6: één read, bij de omvang van invariant 2. */
const READ = { onPhoto: 50, clusterMembers: 300, clusterSummaries: 50 };

/** Invariant 5: een pagina van "Foto's van …". */
const PAGE = { max: 100, documents: 8_000, legacy: 100 };

// --- forward-declared (bestaat nog niet) -------------------------------------------

type PageOpts = { numItems: number; cursor: string | null };
type PhotoPage = { page: PhotoOfItem[]; isDone: boolean; continueCursor: string };

const wp56 = (
  api as unknown as {
    faces: {
      photosOfPage: FunctionReference<
        "query",
        "public",
        { userId: Id<"users">; groupId?: Id<"groups">; paginationOpts: PageOpts },
        PhotoPage
      >;
      clusterMembers: FunctionReference<
        "query",
        "public",
        { groupId: Id<"groups">; clusterId: string },
        { photoCount: number; members: { userId: Id<"users">; already: number }[] }
      >;
    };
  }
).faces;

// --- hulp ---------------------------------------------------------------------------

/** De database met de indexen van het schema (de `T` van de helpers is ongetypeerd). */
const typed = (db: unknown) => db as GenericDatabaseReader<DataModel>;

/** Een eenheidsvector uit (dimensie, gewicht)-paren; de gewichten zijn al genormeerd. */
function mix(parts: [number, number][]): number[] {
  const v = new Array<number>(DIM).fill(0);
  for (const [d, x] of parts) v[d] = x;
  return v;
}

/**
 * Invariant 1, het orakel: na het geplande werk verandert een volledige
 * herbeoordeling van elke foto niets meer, aan geen enkel gezicht en aan geen
 * samenvatting. Zo is de uitkomst gelijk aan die van de huidige volledige
 * herbeoordeling na dezelfde toewijzing.
 */
async function expectSameAsFull(t: T): Promise<void> {
  const faces = await faceRows(t);
  const sums = await summaryRows(t);
  await fullReassessment(t);
  expect(diffRows(faces, await faceRows(t)), "gezichten die de volledige herbeoordeling nog verandert").toEqual([]);
  expect(await summaryRows(t), "samenvattingen na de volledige herbeoordeling").toEqual(sums);
}

/** Het gezicht op de plek `box` van een foto, rechtstreeks uit de database. */
async function rowAt(t: T, photoId: Id<"photos">, box: { x: number; y: number }): Promise<R> {
  const row = await t.run(async (ctx) => {
    const faces = await typed(ctx.db)
      .query("faces")
      .withIndex("by_photo", (q) => q.eq("photoId", photoId))
      .collect();
    const f = faces.find((x) => Math.abs(x.box.x - box.x) < 1e-6 && Math.abs(x.box.y - box.y) < 1e-6);
    if (!f) return null;
    const e = await typed(ctx.db)
      .query("faceEmbeddings")
      .withIndex("by_face", (q) => q.eq("faceId", f._id))
      .first();
    return { ...f, embedding: e !== null };
  });
  expect(row, `geen gezicht op ${JSON.stringify(box)}`).not.toBeNull();
  return row as R;
}

function expectPlanned(
  res: { reads: Reads; jobs: Job[]; stopped: boolean },
  bound: { documents: number; bytes: number; calls: number },
  label: string,
): void {
  const ran = res.jobs.filter((j) => j.state === "success" || j.state === "failed");
  if (!res.stopped) {
    expect(res.jobs.filter((j) => j.state === "failed").map((j) => j.name), `${label}: geplande functies die faalden`).toEqual(
      [],
    );
  }
  expect.soft(res.reads.documents, `${label}: documenten, al het geplande werk samen`).toBeLessThanOrEqual(bound.documents);
  expect.soft(res.reads.bytes, `${label}: bytes, al het geplande werk samen`).toBeLessThanOrEqual(bound.bytes);
  expect.soft(ran.length, `${label}: geplande aanroepen`).toBeLessThanOrEqual(bound.calls);
  expect.soft(res.reads.maxDocuments, `${label}: documenten in één geplande aanroep`).toBeLessThanOrEqual(
    PLANNED.perCall.documents,
  );
  expect.soft(res.reads.maxBytes, `${label}: bytes in één geplande aanroep`).toBeLessThanOrEqual(PLANNED.perCall.bytes);
}

/** Wat er gepland staat sinds `before` laten lopen, met de meter, en begrenzen. */
async function plannedAfter(
  t: T,
  label: string,
  bound: { documents: number; bytes: number; calls: number },
  act: () => Promise<unknown>,
): Promise<{ reads: Reads; jobs: Job[]; stopped: boolean }> {
  const before = await jobIds(t);
  await act();
  const res = await drainMetered(t, before, { documents: Math.round(1.2 * bound.documents) });
  expect.soft(res.stopped, `${label}: gestopt boven 1,2 keer ${bound.documents} documenten`).toBe(false);
  expectPlanned(res, bound, label);
  return res;
}

/** Per foto: wie er op de plek van alice' open gezichten (SLOT.x) staat. */
async function xOwners(t: T, world: Wp56World): Promise<Map<string, string | null>> {
  const rows = await t.run(async (ctx) => {
    const out: [string, string | null][] = [];
    for (const faceId of world.xFaces.values()) {
      const f = await ctx.db.get(faceId);
      out.push([faceId as string, f?.userId ?? null]);
    }
    return out;
  });
  return new Map(rows);
}

/** Op hoeveel van zijn foto's `userId` automatisch staat (plek SLOT.auto). */
async function autoCount(t: T, world: Wp56World, userId: Id<"users">): Promise<number> {
  const photos = world.autoPhotos.get(userId) ?? [];
  return await t.run(async (ctx) => {
    let n = 0;
    for (const photoId of photos) {
      const faces = await typed(ctx.db)
        .query("faces")
        .withIndex("by_photo", (q) => q.eq("photoId", photoId))
        .collect();
      if (faces.some((f) => f.box.x === SLOT.auto.x && f.userId === userId && f.how === "auto")) n++;
    }
    return n;
  });
}

// =====================================================================================
// Invariant 1: hetzelfde eindresultaat als de volledige herbeoordeling
// =====================================================================================

describe("invariant 1: een toewijzing geeft hetzelfde eindresultaat als de volledige herbeoordeling", () => {
  /**
   * §A1.1, de gemiste categorie. Foto P: links lijkt op alice (0,8) en op
   * carol (0,6), rechts alleen op carol (0,5). carol heeft een referentie,
   * alice nog niet: links is van carol, rechts in een groepje. Krijgt alice
   * haar eerste referentie, dan neemt zij links en krijgt carol rechts.
   * Rechts lijkt niet op alice, en links hing aan carol, niet aan alice.
   */
  async function contested(t: T) {
    const w = await seedWorld(t);
    const service = new FakeService();
    await consent(t, "alice");
    await withReference(t, w, service, "carol", 41);
    const { photoId } = await seedPhoto(t, w.users.bob, { albums: inClub(w) });
    service.set(photoId, [
      face(LEFT, mix([[40, 0.8], [41, 0.6]])),
      face(RIGHT, mix([[41, 0.5], [42, Math.sqrt(0.75)]])),
    ]);
    await settle(t, service);
    expect(await whoAt(t, "bob", photoId, LEFT)).toBe(w.users.carol);
    expect(await whoAt(t, "bob", photoId, RIGHT)).toBeNull();
    expect((await rowAt(t, photoId, RIGHT)).open).toBe(true);
    return { w, service, photoId };
  }

  it("een nieuwe referentie neemt een gezicht van een ander lid over; dat lid krijgt een ander gezicht op die foto", async () => {
    const t = newT();
    const { w, service, photoId } = await contested(t);
    await withReference(t, w, service, "alice", 40);
    expect(await whoAt(t, "bob", photoId, LEFT)).toBe(w.users.alice);
    expect(await whoAt(t, "bob", photoId, RIGHT)).toBe(w.users.carol);
    await expectSameAsFull(t);
  });

  it("die referentie vervalt weer: carol krijgt links terug, rechts verliest zijn lid en zijn kenmerken", async () => {
    const t = newT();
    const { w, service, photoId } = await contested(t);
    const ref = await withReference(t, w, service, "alice", 40);
    await as.alice(t).mutation(facesApi.unassign, { photoId: ref, userId: w.users.alice });
    await settle(t, service);
    expect(await whoAt(t, "bob", photoId, LEFT)).toBe(w.users.carol);
    expect(await whoAt(t, "bob", photoId, RIGHT)).toBeNull();
    const right = await rowAt(t, photoId, RIGHT);
    expect(right.userId).toBeUndefined();
    expect(right.embedding).toBe(false);
    await expectSameAsFull(t);
  });

  /**
   * §A1.2, het venster van 50. carol heeft 50 referenties: de oudste lijkt op
   * persoon 50, de andere 49 op persoon 51. Op foto Q staat een gezicht dat
   * alleen op die oudste lijkt (automatisch van carol). carol claimt haar
   * eigen automatische gezicht op foto N: een 51e referentie. De oudste telt
   * niet meer mee, en het gezicht op Q verliest carol en zijn kenmerken.
   */
  it("een nieuwe referentie duwt de oudste uit de 50; een gezicht dat alleen daarop leek, verliest zijn lid", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await consent(t, "carol");
    const photos: Id<"photos">[] = [];
    for (let i = 0; i < 52; i++) photos.push((await seedPhoto(t, w.users.bob, { albums: inClub(w) })).photoId);
    const [q, n] = [photos[50]!, photos[51]!];
    await t.run(async (ctx) => {
      for (const photoId of photos) {
        await ctx.db.insert("faceScans", {
          photoId,
          photoCreatedAt: FIXED_NOW,
          todo: false,
          failures: 0,
          orientation: 1,
          model: "yunet-2023mar+sface-2021dec",
          firstResultAt: FIXED_NOW - DAY,
        });
      }
      // De referenties, de oudste eerst.
      for (let i = 0; i < 50; i++) {
        const photoId = photos[i]!;
        const faceId = await ctx.db.insert("faces", {
          photoId,
          box: LEFT,
          score: 0.95,
          hasEmbedding: true,
          userId: w.users.carol,
          how: "member",
          ref: true,
        });
        await ctx.db.insert("faceEmbeddings", { faceId, embedding: i === 0 ? person(50) : person(51) });
        await ctx.db.insert("photoPeople", { photoId, userId: w.users.carol, on: true, by: "member", at: FIXED_NOW - DAY, box: LEFT });
      }
      for (const [photoId, look] of [
        [q, sameAs(50)],
        [n, sameAs(51)],
      ] as const) {
        const faceId = await ctx.db.insert("faces", {
          photoId,
          box: LEFT,
          score: 0.95,
          hasEmbedding: true,
          userId: w.users.carol,
          how: "auto",
        });
        await ctx.db.insert("faceEmbeddings", { faceId, embedding: look });
      }
    });
    // De opzet is zelf een vast punt (toets van de opzet).
    await expectSameAsFull(t);
    expect(await whoAt(t, "bob", q, LEFT)).toBe(w.users.carol);
    const faceId = await faceAt(t, "carol", n, LEFT);
    await as.carol(t).mutation(facesApi.assign, { photoId: n, userId: w.users.carol, faceId });
    await settle(t, new FakeService());
    expect(await whoAt(t, "bob", n, LEFT)).toBe(w.users.carol);
    expect(await whoAt(t, "bob", q, LEFT)).toBeNull();
    expect((await rowAt(t, q, LEFT)).embedding).toBe(false);
    await expectSameAsFull(t);
  });

  /** Besluit 16c: een referentie van de oprichter telt alleen in zijn groep, ook als het gezicht elders lijkt. */
  it("een referentie van de oprichter van de club: een gelijkend gezicht in de club wordt van het lid, in Ander niet", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await seedMember(t, { groupId: w.groups.other, userId: w.users.carol });
    await consent(t, "carol");
    const a1 = await seedPhoto(t, w.users.bob, { albums: inClub(w) });
    const a2 = await seedPhoto(t, w.users.bob, { albums: inClub(w) });
    const b1 = await seedPhoto(t, w.users.dave, { albums: inOther(w) });
    service.set(a1.photoId, [face(LEFT, person(60))]);
    service.set(a2.photoId, [face(LEFT, sameAs(60))]);
    service.set(b1.photoId, [face(LEFT, sameAs(60))]);
    await settle(t, service);
    const faceId = await faceAt(t, "bob", a1.photoId, LEFT);
    await as.bob(t).mutation(facesApi.assign, { photoId: a1.photoId, userId: w.users.carol, faceId });
    await settle(t, service);
    expect(await whoAt(t, "bob", a2.photoId, LEFT)).toBe(w.users.carol);
    expect(await whoAt(t, "dave", b1.photoId, LEFT)).toBeNull();
    expect((await rowAt(t, b1.photoId, LEFT)).open).toBe(true);
    await expectSameAsFull(t);
  });

  it("een gezicht dat op het lid lijkt, op een foto in een groep waar het lid niet in zit: blijft open", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    const elsewhere = await seedPhoto(t, w.users.dave, { albums: inOther(w) });
    service.set(elsewhere.photoId, [face(LEFT, sameAs(61))]);
    await settle(t, service);
    await withReference(t, w, service, "alice", 61);
    expect(await whoAt(t, "dave", elsewhere.photoId, LEFT)).toBeNull();
    expect((await rowAt(t, elsewhere.photoId, LEFT)).open).toBe(true);
    await expectSameAsFull(t);
  });

  it("een lid dat op een foto 'staat er niet op' zei, krijgt daar ook met een nieuwe referentie geen gezicht", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await consent(t, "alice");
    const p = await seedPhoto(t, w.users.bob, { albums: inClub(w) });
    service.set(p.photoId, [face(LEFT, sameAs(62)), face(RIGHT, person(63))]);
    await settle(t, service);
    await as.alice(t).mutation(facesApi.unassign, { photoId: p.photoId, userId: w.users.alice });
    await withReference(t, w, service, "alice", 62);
    expect(await whoAt(t, "bob", p.photoId, LEFT)).toBeNull();
    await expectSameAsFull(t);
  });

  /**
   * Een kleinere wereld met de opbouw van invariant 2 (400 foto's, 20 leden,
   * 5 referenties per lid). Vijf soorten toewijzingen achter elkaar, zonder
   * dat er tussendoor iets loopt; daarna gelijk aan de volledige herbeoordeling.
   */
  it("vijf toewijzingen van verschillende soort kort na elkaar, in een wereld met 20 leden", async () => {
    const t = newT();
    const world = await wp56World(t, { n: 400, scale: 0.1 });
    // De opzet is zelf een vast punt (toets van `wp56World`).
    await expectSameAsFull(t);
    const [x0Photo, x0Face] = [...world.xFaces.entries()][0]!;
    const xCluster = [...world.xClusters.keys()].find((c) => !world.xClusters.get(c)!.includes(x0Photo as Id<"photos">))!;
    const lid0 = world.members[3]!;
    const lid1 = world.members[4]!;
    await as.alice(t).mutation(facesApi.assign, {
      photoId: x0Photo as Id<"photos">,
      userId: world.x,
      faceId: x0Face,
    });
    await as.bob(t).mutation(facesApi.assignCluster, { groupId: world.groups.A, clusterId: xCluster, userId: world.x });
    await as.carol(t).mutation(facesApi.unassign, { photoId: world.refPhotos.get(world.big)![0]!, userId: world.big });
    const lid0Auto = world.autoPhotos.get(lid0)![0]!;
    const lid0Face = await t.run(async (ctx) =>
      (await typed(ctx.db)
        .query("faces")
        .withIndex("by_photo", (q) => q.eq("photoId", lid0Auto))
        .collect()).find((f) => f.userId === lid0)!._id,
    );
    await withUser(t, "user_lid0").mutation(facesApi.assign, { photoId: lid0Auto, userId: lid0, faceId: lid0Face });
    await as.bob(t).mutation(facesApi.assignCluster, { groupId: world.groups.A, clusterId: "s-0", userId: lid1 });
    await drain(t);
    for (const [faceId, owner] of await xOwners(t, world)) expect(owner, `gezicht ${faceId} van alice`).toBe(world.x);
    await expectSameAsFull(t);
  }, 300_000);
});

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

  it("het lid met de meeste foto's (carol): een referentie erbij (de oudste valt uit de 50) en een referentie weg", async () => {
    const t = newLimitedT();
    const world = await wp56World(t);
    const own = world.autoPhotos.get(world.big)![0]!;
    const faceId = await t.run(async (ctx) =>
      (await typed(ctx.db)
        .query("faces")
        .withIndex("by_photo", (q) => q.eq("photoId", own))
        .collect()).find((f) => f.userId === world.big)!._id,
    );
    await plannedAfter(t, "assign (carol, 51e referentie)", PLANNED.big, () =>
      as.carol(t).mutation(facesApi.assign, { photoId: own, userId: world.big, faceId }),
    );
    expect(await autoCount(t, world, world.big)).toBe(799);
    await plannedAfter(t, "unassign (carol, een referentie weg)", PLANNED.big, () =>
      as.carol(t).mutation(facesApi.unassign, { photoId: world.refPhotos.get(world.big)![5]!, userId: world.big }),
    );
    expect(await autoCount(t, world, world.big)).toBe(799);
  }, 1_800_000);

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

  it("tien leden raken kort na elkaar elk een referentie kwijt: elk begrensd", async () => {
    const t = newLimitedT();
    const world = await wp56World(t);
    const lids = world.members.slice(3, 13);
    await plannedAfter(t, "tien keer unassign (tien leden)", PLANNED.tenDifferent, async () => {
      for (const [k, userId] of lids.entries()) {
        await withUser(t, `user_lid${k}`).mutation(facesApi.unassign, { photoId: world.refPhotos.get(userId)![0]!, userId });
      }
    });
    for (const userId of lids) expect(await autoCount(t, world, userId)).toBe(world.autoPhotos.get(userId)!.length);
  }, 1_800_000);
});

// =====================================================================================
// Invariant 3: de mutations uit de app lezen weinig en tonen hun uitkomst meteen
// =====================================================================================

describe("invariant 3: assign, unassign, assignCluster en markNotMember (twee keer prod)", () => {
  it("elk leest hooguit het getal van §A4, en wat de app daarna leest klopt meteen", async () => {
    const t = newLimitedT();
    const world = await wp56World(t);
    const [xPhoto, xFace] = [...world.xFaces.entries()][0]! as [Id<"photos">, Id<"faces">];

    // assign met een gezicht: alice staat meteen op dat gezicht.
    const a = await metered(() => as.alice(t).mutation(facesApi.assign, { photoId: xPhoto, userId: world.x, faceId: xFace }));
    expect.soft(a.reads.documents, "assign: documenten").toBeLessThanOrEqual(MUTATION.assign);
    expect.soft(a.reads.bytes, "assign: bytes").toBeLessThanOrEqual(MUTATION.bytes);
    const view = await as.bob(t).query(facesApi.onPhoto, { photoId: xPhoto });
    expect(view.faces.find((f) => f._id === xFace)?.userId).toBe(world.x);
    expect(view.faces.filter((f) => f.userId === world.x)).toHaveLength(1);

    // unassign: carol staat meteen niet meer op de foto, en het gezicht is vrij.
    const refPhoto = world.refPhotos.get(world.big)![0]!;
    const u = await metered(() => as.carol(t).mutation(facesApi.unassign, { photoId: refPhoto, userId: world.big }));
    expect.soft(u.reads.documents, "unassign: documenten").toBeLessThanOrEqual(MUTATION.unassign);
    expect.soft(u.reads.bytes, "unassign: bytes").toBeLessThanOrEqual(MUTATION.bytes);
    const after = await as.bob(t).query(facesApi.onPhoto, { photoId: refPhoto });
    expect(after.people.map((p) => p._id)).not.toContain(world.big);
    expect(after.faces.map((f) => f.userId)).not.toContain(world.big);

    // assign zonder gezicht ("staat erop"), op een foto met drie gezichten.
    const plain = world.photos[7]!.photoId;
    const s = await metered(() => as.bob(t).mutation(facesApi.assign, { photoId: plain, userId: world.members[5]! }));
    expect.soft(s.reads.documents, "assign zonder gezicht: documenten").toBeLessThanOrEqual(MUTATION.assign);
    expect.soft(s.reads.bytes, "assign zonder gezicht: bytes").toBeLessThanOrEqual(MUTATION.bytes);
    expect((await as.bob(t).query(facesApi.onPhoto, { photoId: plain })).people.map((p) => p._id)).toContain(
      world.members[5]!,
    );

    // assignCluster: alice staat meteen op de 12 foto's.
    const clusterId = [...world.xClusters.keys()][3]!;
    const c = await metered(() =>
      as.bob(t).mutation(facesApi.assignCluster, { groupId: world.groups.A, clusterId, userId: world.x }),
    );
    expect(c.result).toEqual({ assigned: 12 });
    expect.soft(c.reads.documents, "assignCluster (12 foto's): documenten").toBeLessThanOrEqual(MUTATION.assignCluster);
    expect.soft(c.reads.bytes, "assignCluster: bytes").toBeLessThanOrEqual(MUTATION.bytes);
    for (const p of world.xClusters.get(clusterId)!) {
      const v = await as.bob(t).query(facesApi.onPhoto, { photoId: p });
      expect(v.faces.find((f) => f._id === world.xFaces.get(p))?.userId, p).toBe(world.x);
    }

    // markNotMember: het groepje is meteen weg.
    const m = await metered(() => as.bob(t).mutation(facesApi.markNotMember, { groupId: world.groups.A, clusterId: "s-0" }));
    expect(m.result).toEqual({ marked: 12 });
    expect.soft(m.reads.documents, "markNotMember (12 foto's): documenten").toBeLessThanOrEqual(MUTATION.markNotMember);
    expect.soft(m.reads.bytes, "markNotMember: bytes").toBeLessThanOrEqual(MUTATION.bytes);
    const rows = await t.run(async (ctx) =>
      (await ctx.db.query("clusterSummaries").collect()).filter((r) => r.cluster === "s-0" || r.cluster === clusterId),
    );
    expect(rows).toEqual([]);
  }, 600_000);

  it("unassign: een ander lid kan het vrijgekomen gezicht meteen claimen (besluit 18)", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await consent(t, "alice");
    await withReference(t, w, service, "carol", 7);
    const p = await seedPhoto(t, w.users.bob, { albums: inClub(w) });
    service.set(p.photoId, [face(LEFT, sameAs(7))]);
    await settle(t, service);
    expect(await whoAt(t, "bob", p.photoId, LEFT)).toBe(w.users.carol);
    await as.carol(t).mutation(facesApi.unassign, { photoId: p.photoId, userId: w.users.carol });
    const faceId = await faceAt(t, "alice", p.photoId, LEFT);
    await as.alice(t).mutation(facesApi.assign, { photoId: p.photoId, userId: w.users.alice, faceId });
    expect(await whoAt(t, "bob", p.photoId, LEFT)).toBe(w.users.alice);
    await settle(t, service);
    expect(await whoAt(t, "bob", p.photoId, LEFT)).toBe(w.users.alice);
    await expectSameAsFull(t);
  });
});

// =====================================================================================
// Invariant 4: een resultaat van de service gaat nooit verloren
// =====================================================================================

describe("invariant 4: een resultaat van de service gaat nooit verloren", () => {
  it("de transactie van een resultaat faalt: de volgende run krijgt de foto opnieuw, en dan wordt het resultaat bewaard", async () => {
    // De grens voor documenten kan per transactie veranderen (convex-test leest
    // hem bij elke nieuwe transactie): zo faalt precies die ene transactie.
    const limits = { documentsRead: 32_000 };
    const t = convexTest({ schema, modules, transactionLimits: limits });
    const w = await seedWorld(t);
    await consent(t, "carol");
    const p = await seedPhoto(t, w.users.bob, { albums: inClub(w) });
    const service = new FakeService().set(p.photoId, [face(LEFT, person(70)), face(RIGHT, person(71))]);
    await drain(t);
    const runId = await startRunOk(t);
    const claimed = await claimOk(t, runId);
    expect(claimed.map((c) => c.photoId)).toEqual([p.photoId]);
    limits.documentsRead = 2;
    let status = 0;
    try {
      const res = await result(t, { runId, photoId: p.photoId, model: MODEL, faces: service.faces.get(p.photoId) });
      status = res.status;
    } catch {
      status = 500;
    }
    limits.documentsRead = 32_000;
    expect(status, "het resultaat is niet aangenomen").toBeGreaterThanOrEqual(500);
    expect(await finish(t, runId).then((r) => r.status)).toBe(200);
    const next = await service.run(t);
    expect(next.stored).toEqual([p.photoId]);
    const view = await as.bob(t).query(facesApi.onPhoto, { photoId: p.photoId });
    expect(view.scanned).toBe(true);
    expect(view.faces).toHaveLength(2);
  });
});

// =====================================================================================
// Invariant 5: "Foto's van …" gepagineerd; photosOf voor app 2.0.4; clusters weg
// =====================================================================================

/** carol staat (met de hand, "staat erop") op `n` foto's in de club, elk met een eigen datum. */
async function carolOn(t: T, n: number, opts: { other?: number } = {}) {
  const w = await seedWorld(t);
  await seedMember(t, { groupId: w.groups.other, userId: w.users.carol });
  await consent(t, "carol");
  const club: Id<"photos">[] = [];
  const other: Id<"photos">[] = [];
  for (let i = 0; i < n + (opts.other ?? 0); i++) {
    const inAnder = i >= n;
    const { photoId } = await seedPhoto(t, w.users.alice, {
      albums: inAnder ? inOther(w) : inClub(w),
      takenAt: Date.UTC(2020, 0, 1) + i * DAY,
    });
    (inAnder ? other : club).push(photoId);
  }
  await t.run(async (ctx) => {
    for (const photoId of [...club, ...other]) {
      await ctx.db.insert("photoPeople", { photoId, userId: w.users.carol, on: true, by: "member", at: FIXED_NOW });
    }
  });
  // Nieuwste eerst (takenAt).
  return { w, club: [...club].reverse(), other: [...other].reverse() };
}

async function allPages(
  t: T,
  who: Who,
  userId: Id<"users">,
  numItems: number,
  groupId?: Id<"groups">,
): Promise<{ items: PhotoOfItem[]; pages: number }> {
  const items: PhotoOfItem[] = [];
  let cursor: string | null = null;
  for (let pages = 1; pages <= 200; pages++) {
    const res: PhotoPage = await as[who](t).query(wp56.photosOfPage, {
      userId,
      ...(groupId ? { groupId } : {}),
      paginationOpts: { numItems, cursor },
    });
    expect(res.page.length, "hooguit numItems per pagina").toBeLessThanOrEqual(numItems);
    items.push(...res.page);
    if (res.isDone) return { items, pages };
    cursor = res.continueCursor;
  }
  throw new Error("photosOfPage: de paginering eindigt niet");
}

describe("invariant 5: photosOfPage", () => {
  it("de argumenten: { userId, groupId?, paginationOpts }", () => {
    type ArgsJson = { value?: Record<string, { optional: boolean }> };
    const fn = (facesModule as unknown as Record<string, { exportArgs?: () => string; isQuery?: boolean; isPublic?: boolean }>)
      .photosOfPage;
    expect(fn, "faces.photosOfPage bestaat").toBeDefined();
    expect(fn!.isQuery && fn!.isPublic).toBe(true);
    const args = JSON.parse(fn!.exportArgs!()) as ArgsJson;
    expect(Object.keys(args.value ?? {}).sort()).toEqual(["groupId", "paginationOpts", "userId"]);
    expect(args.value!.groupId!.optional).toBe(true);
  });

  it("de pagina's achter elkaar zijn precies de lijst van photosOf: dezelfde foto's, vorm en volgorde, elk één keer", async () => {
    const t = newT();
    const { w, club, other } = await carolOn(t, 7, { other: 2 });
    // bob zit niet in Ander (besluit 20: alleen de club); carol zelf in beide.
    const full = await as.bob(t).query(facesApi.photosOf, { userId: w.users.carol });
    expect(full.map((x) => x.photo._id)).toEqual(club);
    const { items, pages } = await allPages(t, "bob", w.users.carol, 3);
    expect(items).toEqual(full);
    expect(pages).toBeGreaterThanOrEqual(3);
    // Zoals photosOf zonder groep (besluit 20): bob ziet Ander niet; carol wel.
    const carolsOwn = await as.carol(t).query(facesApi.photosOf, { userId: w.users.carol });
    expect(carolsOwn.map((x) => x.photo._id)).toEqual([...other, ...club]);
    expect((await allPages(t, "carol", w.users.carol, 4)).items).toEqual(carolsOwn);
  });

  it("met een groep: dezelfde filter als photosOf (WP51 §A2)", async () => {
    const t = newT();
    const { w, other } = await carolOn(t, 5, { other: 4 });
    await seedMember(t, { groupId: w.groups.other, userId: w.users.alice });
    const want = await as.alice(t).query(facesApi.photosOf, { userId: w.users.carol, groupId: w.groups.other });
    expect(want.map((x) => x.photo._id)).toEqual(other);
    expect((await allPages(t, "alice", w.users.carol, 3, w.groups.other)).items).toEqual(want);
  });

  it("niets te zien (een groep waar de vrager geen lid van is, een vrager zonder gedeelde groep): een lege, afgeronde pagina, zoals photosOf []", async () => {
    const t = newT();
    const { w } = await carolOn(t, 3);
    const empty = (who: Who, userId: Id<"users">, groupId?: Id<"groups">) =>
      as[who](t).query(wp56.photosOfPage, { userId, ...(groupId ? { groupId } : {}), paginationOpts: { numItems: 10, cursor: null } });
    for (const [who, userId, groupId] of [
      ["bob", w.users.carol, w.groups.other],
      ["wm", w.users.carol, undefined],
      ["dave", w.users.carol, w.groups.club],
    ] as [Who, Id<"users">, Id<"groups"> | undefined][]) {
      const res = await empty(who, userId, groupId);
      expect(res.page, `${who}`).toEqual([]);
      expect(res.isDone, `${who}`).toBe(true);
      expect(
        await as[who](t).query(facesApi.photosOf, { userId, ...(groupId ? { groupId } : {}) }),
        `${who}: photosOf`,
      ).toEqual([]);
    }
  });

  it(`hooguit ${PAGE.max} per pagina, ook als de app om meer vraagt`, async () => {
    const t = newT();
    const { w, club } = await carolOn(t, 130);
    const res = await as.bob(t).query(wp56.photosOfPage, {
      userId: w.users.carol,
      paginationOpts: { numItems: 500, cursor: null },
    });
    expect(res.page.length).toBe(PAGE.max);
    expect(res.isDone).toBe(false);
    expect(res.page.map((x) => x.photo._id)).toEqual(club.slice(0, PAGE.max));
  }, 120_000);

  it(`app 2.0.4: photosOf zonder paginering geeft de nieuwste ${PAGE.legacy}, gelijk aan de eerste pagina`, async () => {
    const t = newT();
    const { w, club } = await carolOn(t, 130);
    const legacy = await as.bob(t).query(facesApi.photosOf, { userId: w.users.carol });
    expect(legacy.map((x) => x.photo._id)).toEqual(club.slice(0, PAGE.legacy));
    const first = await as.bob(t).query(wp56.photosOfPage, {
      userId: w.users.carol,
      paginationOpts: { numItems: PAGE.legacy, cursor: null },
    });
    expect(legacy).toEqual(first.page);
  }, 120_000);

  it("een lid op 850 foto's in een wereld van twee keer prod: elke pagina binnen de grenzen; alle foto's één keer, nieuwste eerst", async () => {
    const t = newLimitedT();
    const world = await wp56World(t);
    const carol = world.big;
    const seen: string[] = [];
    let cursor: string | null = null;
    let maxDocs = 0;
    for (let i = 0; i < 20; i++) {
      const { result, reads } = await metered(() =>
        as.bob(t).query(wp56.photosOfPage, { userId: carol, paginationOpts: { numItems: PAGE.max, cursor } }),
      );
      maxDocs = Math.max(maxDocs, reads.documents);
      seen.push(...result.page.map((x) => x.photo._id as string));
      if (result.isDone) break;
      cursor = result.continueCursor;
    }
    expect(maxDocs, "documenten per pagina").toBeLessThanOrEqual(PAGE.documents);
    expect(new Set(seen).size, "elke foto één keer").toBe(seen.length);
    const expected = new Set([...world.refPhotos.get(carol)!, ...world.autoPhotos.get(carol)!].map(String));
    expect(new Set(seen)).toEqual(expected);
    // Oud: photosOf geeft de nieuwste 100, binnen de grenzen.
    const legacy = await metered(() => as.bob(t).query(facesApi.photosOf, { userId: carol }));
    expect(legacy.result).toHaveLength(PAGE.legacy);
    expect(legacy.reads.documents).toBeLessThanOrEqual(PAGE.documents);
    expect(legacy.result.map((x) => x.photo._id as string)).toEqual(seen.slice(0, PAGE.legacy));
  }, 600_000);
});

describe("invariant 5: faces.clusters is weg", () => {
  it("geen functie clusters meer in convex/faces.ts (de app gebruikt clusterSummaries)", () => {
    expect((facesModule as unknown as Record<string, unknown>).clusters).toBeUndefined();
  });
});

// =====================================================================================
// Invariant 6: de reads blijven klein
// =====================================================================================

describe("invariant 6: onPhoto, clusterMembers en clusterSummaries bij twee keer prod", () => {
  it("elk binnen het getal van §A4", async () => {
    const t = newLimitedT();
    const world = await wp56World(t);
    // Foto 7: een referentie van een lid, een open gezicht van alice en een onbekende.
    const photoId = world.photos[7]!.photoId;
    const o = await metered(() => as.bob(t).query(facesApi.onPhoto, { photoId }));
    expect(o.result.faces.length).toBeGreaterThanOrEqual(2);
    expect.soft(o.reads.documents, "onPhoto: documenten").toBeLessThanOrEqual(READ.onPhoto);
    const clusterId = [...world.xClusters.keys()][3]!;
    const c = await metered(() => as.bob(t).query(wp56.clusterMembers, { groupId: world.groups.A, clusterId }));
    expect(c.result.photoCount).toBe(12);
    expect(c.result.members).toHaveLength(20);
    expect.soft(c.reads.documents, "clusterMembers (12 foto's, 20 leden): documenten").toBeLessThanOrEqual(READ.clusterMembers);
    const s = await metered(() =>
      as.bob(t).query(facesApi.clusterSummaries, {
        groupId: world.groups.A,
        paginationOpts: { numItems: 20, cursor: null },
      }),
    );
    expect(s.result.page).toHaveLength(20);
    expect.soft(s.reads.documents, "clusterSummaries (20): documenten").toBeLessThanOrEqual(READ.clusterSummaries);
  }, 600_000);
});


// =====================================================================================
// Fix-cyclus 1 (audit WP56): S1, N1 en N3. Spec §A10.
// =====================================================================================

/** Een wereld waarvan de grens van één transactie per transactie kan veranderen (zoals invariant 4). */
function adjustableT(): { t: T; limits: { documentsRead: number } } {
  const limits = { documentsRead: 32_000 };
  return { t: convexTest({ schema, modules, transactionLimits: limits }), limits };
}

type SysJob = { name: string; state: string };
async function sysJobs(t: T): Promise<SysJob[]> {
  return await t.run(async (ctx) =>
    (await ctx.db.system.query("_scheduled_functions").collect()).map((j) => ({ name: j.name, state: j.state.kind as string })),
  );
}
const pendingNamed = (jobs: SysJob[], name: string) =>
  jobs.filter((j) => j.name.endsWith(name) && (j.state === "pending" || j.state === "inProgress")).length;

/** Eén golf geplande functies: wat nu aan de beurt is (niet wat zij weer plannen). */
async function wave(t: T): Promise<void> {
  vi.advanceTimersByTime(1000);
  await t.finishInProgressScheduledFunctions();
}

/** Golven tot `until` waar is (vóór de golf gekeken); faalt als dat niet gebeurt. */
async function wavesUntil(t: T, until: () => Promise<boolean>, what: string): Promise<void> {
  for (let i = 0; i < 300; i++) {
    if (await until()) return;
    await wave(t);
  }
  throw new Error(`na 300 golven nog niet: ${what}`);
}

/**
 * De volgende aanroep van `faces.<name>` faalt (zoals een transactie die op
 * een grens loopt). convex-test roept de handler van de geregistreerde
 * functie aan (`_handler`), op dezelfde module als hier geïmporteerd. Geeft
 * een functie die het herstelt.
 */
function failOnce(name: string): () => void {
  type Registered = { _handler: (...a: unknown[]) => unknown };
  const fn = (facesModule as unknown as Record<string, Registered | undefined>)[name];
  expect(fn?._handler, `faces.${name} bestaat`).toBeTypeOf("function");
  const orig = fn!._handler;
  let done = false;
  fn!._handler = function (this: unknown, ...args: unknown[]) {
    if (!done) {
      done = true;
      throw new Error(`WP56-test: faces.${name} faalt`);
    }
    return orig.apply(this, args);
  };
  return () => {
    fn!._handler = orig;
  };
}

/** Eén golf waarin de volgende aanroep van `faces.<name>` faalt. */
async function waveFailing(t: T, name: string): Promise<void> {
  const restore = failOnce(name);
  try {
    await wave(t);
  } finally {
    restore();
  }
}

describe("S1: meer dan 256 treffers per zoekvraag", () => {
  /**
   * carol heeft drie referenties (persoon 50) en staat automatisch op 300
   * foto's met een gezicht dat 0,8 op persoon 50 en 0,6 op persoon 51 lijkt.
   * Ze claimt één daarvan: een nieuwe referentie R. Elke zoekvraag met R zit
   * vol met haar eigen gezichten (cosinus 1). Daarbuiten, lager in de lijst:
   * - 270 open gezichten van persoon 51 (cosinus 0,6): ook de zoekvraag naar
   *   open gezichten zit vol;
   * - f1, open, 0,42 op R: valt buiten de top 256 van beide zoekvragen;
   * - f2, automatisch van alice (0,44 op haar referenties), 0,54 op R.
   * Alleen het doorzoeken buiten de vector-index vindt f1 en f2. Daarna zijn
   * ze van carol, net als na de volledige herbeoordeling.
   */
  it("een open gezicht en een automatisch gezicht van een ander lid, allebei buiten de top 256, worden gevonden", async () => {
    const t = newT();
    const OWN = 300;
    const OPEN = 270;
    const n = 10 + OWN + OPEN;
    const world = await scaleWorld(t, { n, groups: () => ["A"], on: ["A"] });
    const { w } = world;
    const P = (i: number) => world.photos[i]!.photoId;
    const ids = await t.run(async (ctx) => {
      for (const userId of [w.users.carol, w.users.alice]) {
        await ctx.db.insert("faceConsents", { userId, since: FIXED_NOW - 5 * DAY });
      }
      for (let i = 0; i < n; i++) {
        await ctx.db.insert("faceScans", {
          photoId: P(i),
          photoCreatedAt: FIXED_NOW,
          todo: false,
          failures: 0,
          orientation: 1,
          model: "yunet-2023mar+sface-2021dec",
          firstResultAt: FIXED_NOW - DAY,
        });
      }
      const add = async (i: number, data: Record<string, unknown>, embedding: number[], open = false) => {
        const faceId = await ctx.db.insert("faces", {
          photoId: P(i),
          box: LEFT,
          score: 0.95,
          hasEmbedding: true,
          ...data,
        } as never);
        await ctx.db.insert("faceEmbeddings", { faceId, embedding, ...(open ? { open: true } : {}) });
        return faceId;
      };
      for (const [userId, look, from] of [
        [w.users.carol, person(50), 0],
        [w.users.alice, person(70), 3],
      ] as const) {
        for (let i = from; i < from + 3; i++) {
          await add(i, { userId, how: "member", ref: true }, look);
          await ctx.db.insert("photoPeople", { photoId: P(i), userId, on: true, by: "member", at: FIXED_NOW - DAY, box: LEFT });
        }
      }
      const f1 = await add(6, { cluster: "c1", expiresAt: FIXED_NOW + 20 * DAY, open: true }, mix([[51, 0.7], [90, Math.sqrt(0.51)]]), true);
      const f2 = await add(7, { userId: w.users.alice, how: "auto" }, mix([[51, 0.9], [70, Math.sqrt(0.19)]]));
      let mine: Id<"faces"> | null = null;
      for (let i = 10; i < 10 + OWN; i++) {
        const id = await add(i, { userId: w.users.carol, how: "auto" }, mix([[50, 0.8], [51, 0.6]]));
        if (i === 10) mine = id;
      }
      for (let i = 10 + OWN; i < n; i++) {
        await add(i, { cluster: "c51", expiresAt: FIXED_NOW + 20 * DAY, open: true }, look(51, i), true);
      }
      return { f1, f2, mine: mine! };
    });
    await t.mutation(internal.faces.rebuildClusterSummaries, { groupId: world.groups.A });
    await drain(t);
    // De opzet is zelf een vast punt.
    await expectSameAsFull(t);
    await as.carol(t).mutation(facesApi.assign, { photoId: P(10), userId: w.users.carol, faceId: ids.mine });
    await drain(t);
    const owners = await t.run(async (ctx) => [
      (await ctx.db.get(ids.f1))?.userId ?? null,
      (await ctx.db.get(ids.f2))?.userId ?? null,
    ]);
    expect(owners, "f1 (open) en f2 (van alice) zijn van carol").toEqual([w.users.carol, w.users.carol]);
    await expectSameAsFull(t);
  }, 300_000);
});

describe("N1: een beoordeling die halverwege faalt, gaat niet verloren", () => {
  /**
   * carol heeft één referentie en staat automatisch op 40 foto's. Ze haalt
   * zich van haar referentie af: daarna hoort ze op geen van de 40 te staan.
   * Met een lage grens per transactie loopt de beoordeling in meer stappen
   * (het budget kijkt naar de grens van de deployment). Een latere stap faalt.
   */
  it("een latere stap faalt: bij de volgende beoordeling van dat lid komen de foto's van dat verschil alsnog aan de beurt", async () => {
    const { t, limits } = adjustableT();
    const w = await seedWorld(t);
    const service = new FakeService();
    const ref = await withReference(t, w, service, "carol", 7);
    const photos: Id<"photos">[] = [];
    for (let i = 0; i < 40; i++) {
      const p = await seedPhoto(t, w.users.bob, { albums: inClub(w) });
      service.set(p.photoId, [face(LEFT, sameAs(7))]);
      photos.push(p.photoId);
    }
    await settle(t, service);
    for (const p of photos) expect(await whoAt(t, "bob", p, LEFT)).toBe(w.users.carol);
    limits.documentsRead = 400;
    await as.carol(t).mutation(facesApi.unassign, { photoId: ref, userId: w.users.carol });
    await wavesUntil(
      t,
      async () => pendingNamed(await sysJobs(t), "reassessSome") > 0,
      "een volgende stap van de beoordeling na carols vervallen referentie",
    );
    await waveFailing(t, "reassessSome");
    limits.documentsRead = 32_000;
    await drain(t);
    // Het falen liet werk liggen (anders toetst deze test niets).
    let left = 0;
    for (const p of photos) if ((await whoAt(t, "bob", p, LEFT)) === w.users.carol) left++;
    expect(left, "foto's waar carol na het falen nog op staat").toBeGreaterThan(0);
    // De volgende beoordeling van carol (de ingang van §A2.6).
    await t.mutation(internal.faces.reassessUser, { userId: w.users.carol, rescan: false });
    await drain(t);
    for (const p of photos) expect(await whoAt(t, "bob", p, LEFT), p).toBeNull();
    await expectSameAsFull(t);
  }, 300_000);

  it("de zoekactie faalt: bij de volgende beoordeling van dat lid komen de foto's alsnog aan de beurt", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await consent(t, "alice");
    const photos: Id<"photos">[] = [];
    for (let i = 0; i < 5; i++) {
      const p = await seedPhoto(t, w.users.bob, { albums: inClub(w) });
      service.set(p.photoId, [face(LEFT, sameAs(81))]);
      photos.push(p.photoId);
    }
    const own = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    service.set(own.photoId, [face(LEFT, person(81))]);
    await settle(t, service);
    const faceId = await faceAt(t, "alice", own.photoId, LEFT);
    await as.alice(t).mutation(facesApi.assign, { photoId: own.photoId, userId: w.users.alice, faceId });
    await wavesUntil(t, async () => pendingNamed(await sysJobs(t), "lookalikes") > 0, "de zoekactie na alice' referentie");
    await waveFailing(t, "lookalikes");
    await drain(t);
    for (const p of photos) expect(await whoAt(t, "bob", p, LEFT), "nog niet van alice na het falen").toBeNull();
    await t.mutation(internal.faces.reassessUser, { userId: w.users.alice, rescan: false });
    await drain(t);
    for (const p of photos) expect(await whoAt(t, "bob", p, LEFT)).toBe(w.users.alice);
    await expectSameAsFull(t);
  });
});

describe("N3: het vangnet voor gezichten die op opnieuw indelen wachten", () => {
  const HOUR_MS = 60 * 60 * 1000;

  /**
   * carol staat automatisch op foto P en zegt "dit ben ik niet". Het gezicht
   * houdt zijn kenmerken zonder lid tot het indelen loopt (§A3). Dat indelen
   * faalt hier.
   */
  async function stuck() {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await withReference(t, w, service, "carol", 7);
    const p = await seedPhoto(t, w.users.bob, { albums: inClub(w) });
    service.set(p.photoId, [face(LEFT, sameAs(7))]);
    await settle(t, service);
    expect(await whoAt(t, "bob", p.photoId, LEFT)).toBe(w.users.carol);
    await as.carol(t).mutation(facesApi.unassign, { photoId: p.photoId, userId: w.users.carol });
    await wavesUntil(t, async () => pendingNamed(await sysJobs(t), "classifyPhotos") > 0, "het indelen na unassign");
    await waveFailing(t, "classifyPhotos");
    await drain(t);
    const row = await rowAt(t, p.photoId, LEFT);
    expect(row.userId, "geen lid meer").toBeUndefined();
    expect(row.embedding, "de kenmerken zijn er nog (het indelen faalde)").toBe(true);
    return { t, w, photoId: p.photoId };
  }

  it("het uurlijkse vangnet (cron 'faces forget', faces:forgetExpired) deelt zo'n gezicht alsnog in: de kenmerken gaan weg", async () => {
    const { t, photoId } = await stuck();
    vi.advanceTimersByTime(HOUR_MS + 60_000);
    await t.mutation(internal.faces.forgetExpired, {});
    await drain(t);
    const row = await rowAt(t, photoId, LEFT);
    expect(row.recheck, "niet meer gemarkeerd").toBeUndefined();
    expect(row.embedding, "kenmerken weg: geen lid, geen groepje").toBe(false);
    await expectSameAsFull(t);
  });

  it("MON1 meldt het als zo'n gezicht er na twee uur nog is; daarvoor niet", async () => {
    const { t } = await stuck();
    const waiting = (lines: string[]) => lines.filter((l) => /opnieuw indelen/i.test(l));
    vi.advanceTimersByTime(HOUR_MS);
    expect(waiting((await faceMonitor(t)).lines), "na een uur nog geen regel").toEqual([]);
    vi.advanceTimersByTime(HOUR_MS + 60_000);
    const lines = waiting((await faceMonitor(t)).lines);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/\b1\b/);
    expect(lines[0]).toContain("faces:classifyPhotos");
    expect(lines[0]).not.toMatch(/groepjes|schakelaar/i);
    // Ook zonder FACES_SECRET, zoals de regel over wissen.
    delete process.env.FACES_SECRET;
    expect(waiting((await faceMonitor(t)).lines)).toHaveLength(1);
  });
});
