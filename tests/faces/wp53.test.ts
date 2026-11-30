import { describe, expect, it, vi } from "vitest";
import type { FunctionReference } from "convex/server";
import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import schema from "../../convex/schema";
import { seedMember } from "../_helpers/membership";
import { deleteAccount } from "../_helpers/deleteAccount";
import {
  as,
  clustersOf,
  consent,
  DAY,
  docsOf,
  drain,
  expectCode,
  face,
  faceAt,
  facesApi,
  FakeService,
  FIXED_NOW,
  forget,
  groupsFaces,
  inClub,
  inOther,
  LEFT,
  MIDDLE,
  newT,
  numberArrays,
  person,
  RIGHT,
  sameAs,
  seedPhoto,
  seedWorld,
  settle,
  useFacesEnv,
  type R,
  type T,
  type Who,
  type World,
} from "./_faces";

// WP53 — samenvatting van de groepjes, gepagineerd.
// Spec: docs/work-packages/WP53-groepjes-samenvatting.md §A1–A6.
//   Invariant 1: per (groep, groepje) het aantal foto's en hooguit 3 voorbeelden.
//   Invariant 2: de samenvatting klopt na elke soort wijziging met wat `clusters`
//                geeft (`clusters` is hier het orakel, A1.1).
//   Invariant 3: een gepagineerde read, grootste eerst; en een telling (A1.4).
//   Invariant 4: toegang zoals `clusters`.
//   Invariant 5: assignCluster en markNotMember blijven werken.
//   Invariant 6: een opbouw voor data zonder samenvattingen.
//   Invariant 7: een afwijking geeft een regel in MON1.

useFacesEnv();

type Sample = { _id: string; photoId: string; box: R; exifOrientation: number; hasFormats: boolean };
type Summary = { clusterId: string; photoCount: number; samples: Sample[] };
type Page = { page: Summary[]; isDone: boolean; continueCursor: string };

const wp53 = (
  api as unknown as {
    faces: {
      clusterSummaries: FunctionReference<
        "query",
        "public",
        { groupId: Id<"groups">; paginationOpts: { numItems: number; cursor: string | null } },
        Page
      >;
      clusterCount: FunctionReference<"query", "public", { groupId: Id<"groups"> }, number>;
    };
  }
).faces;
const rebuildRef = (
  internal as unknown as {
    faces: { rebuildClusterSummaries: FunctionReference<"mutation", "internal", { groupId?: Id<"groups"> }> };
  }
).faces.rebuildClusterSummaries;

const FOUNDER: Record<"club" | "other", Who> = { club: "bob", other: "dave" };

/** Alle pagina's, met kleine pagina's (2), zodat de paginering meedoet. */
async function allSummaries(t: T, who: Who, groupId: Id<"groups">): Promise<Summary[]> {
  const out: Summary[] = [];
  let cursor: string | null = null;
  for (let i = 0; i < 200; i++) {
    const res: Page = await as[who](t).query(wp53.clusterSummaries, { groupId, paginationOpts: { numItems: 2, cursor } });
    expect(res.page.length).toBeLessThanOrEqual(2);
    out.push(...res.page);
    if (res.isDone) return out;
    cursor = res.continueCursor;
  }
  throw new Error("paginering eindigt niet");
}

/** Wat de samenvatting volgens `clusters` hoort te zijn. */
async function expected(t: T, who: Who, groupId: Id<"groups">): Promise<Map<string, Summary>> {
  const map = new Map<string, Summary>();
  for (const c of await clustersOf(t, who, groupId)) {
    map.set(c.clusterId, {
      clusterId: c.clusterId,
      photoCount: new Set(c.faces.map((f) => f.photoId)).size,
      samples: c.faces.slice(0, 3).map((f) => ({
        _id: f._id,
        photoId: f.photoId,
        box: f.box,
        exifOrientation: f.exifOrientation,
        hasFormats: f.hasFormats,
      })),
    });
  }
  return map;
}

/** Invariant 2: samenvatting ↔ clusters, voor beide groepen; en de volgorde. */
async function check(t: T, w: World): Promise<void> {
  for (const key of ["club", "other"] as const) {
    const who = FOUNDER[key];
    const groupId = w.groups[key];
    const want = await expected(t, who, groupId);
    const got = await allSummaries(t, who, groupId);
    expect(got.map((s) => s.clusterId).sort(), `${key}: welke groepjes`).toEqual([...want.keys()].sort());
    for (const s of got) expect(s, `${key}: groepje ${s.clusterId}`).toEqual(want.get(s.clusterId));
    for (let i = 1; i < got.length; i++) {
      expect(got[i - 1]!.photoCount, `${key}: grootste eerst`).toBeGreaterThanOrEqual(got[i]!.photoCount);
    }
    expect(await as[who](t).query(wp53.clusterCount, { groupId })).toBe(want.size);
  }
}

/** Onbekenden in de club: 90 op 4 foto's, 91 op 2, 92 op 1; en 93 op een foto in beide groepen. */
async function strangers(t: T, w: World, service = new FakeService()) {
  await seedMember(t, { groupId: w.groups.other, userId: w.users.alice });
  const photos: Id<"photos">[] = [];
  const add = async (vecs: number[][], albums = inClub(w)) => {
    const p = await seedPhoto(t, w.users.alice, { albums });
    const boxes = [LEFT, RIGHT, MIDDLE];
    service.set(p.photoId, vecs.map((v, i) => face(boxes[i]!, v)));
    photos.push(p.photoId);
    return p.photoId;
  };
  for (let i = 0; i < 4; i++) await add([i === 0 ? person(90) : sameAs(90)]);
  await add([person(91)]);
  await add([sameAs(91), person(92)]);
  const shared = await add([person(93)], [...inClub(w), ...inOther(w)]);
  await settle(t, service);
  return { photos, shared, service };
}

describe("invariant 1 en 3: vorm, volgorde, telling", () => {
  it("na de eerste verwerking: per groepje het aantal foto's en hooguit 3 voorbeelden", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await strangers(t, w);
    await check(t, w);
    const got = await allSummaries(t, "bob", w.groups.club);
    expect(got[0]!.photoCount).toBe(4);
    expect(got[0]!.samples).toHaveLength(3);
    for (const s of got) {
      expect(Object.keys(s).sort()).toEqual(["clusterId", "photoCount", "samples"]);
      for (const x of s.samples) {
        expect(Object.keys(x).sort()).toEqual(["_id", "box", "exifOrientation", "hasFormats", "photoId"]);
      }
    }
    expect(numberArrays(got)).toEqual([]);
  });

  it("een pagina heeft hooguit numItems groepjes; 25 groepjes in pagina's van 10", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    for (let i = 0; i < 25; i++) {
      const p = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
      service.set(p.photoId, [face(LEFT, person(100 + i))]);
    }
    await settle(t, service);
    const first = await as.bob(t).query(wp53.clusterSummaries, {
      groupId: w.groups.club,
      paginationOpts: { numItems: 10, cursor: null },
    });
    expect(first.page).toHaveLength(10);
    expect(first.isDone).toBe(false);
    expect(await as.bob(t).query(wp53.clusterCount, { groupId: w.groups.club })).toBe(25);
  });
});

describe("invariant 4: toegang zoals clusters", () => {
  it("lid of admin NOT_ALLOWED, geen lid of webmaster NOT_MEMBER, ook voor de telling", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await strangers(t, w);
    const args = { groupId: w.groups.club, paginationOpts: { numItems: 5, cursor: null } };
    await expectCode(as.alice(t).query(wp53.clusterSummaries, args), "NOT_ALLOWED");
    await expectCode(as.frank(t).query(wp53.clusterSummaries, args), "NOT_ALLOWED");
    await expectCode(as.erin(t).query(wp53.clusterSummaries, args), "NOT_MEMBER");
    await expectCode(as.wm(t).query(wp53.clusterSummaries, args), "NOT_MEMBER");
    await expectCode(as.alice(t).query(wp53.clusterCount, { groupId: w.groups.club }), "NOT_ALLOWED");
    await expectCode(as.erin(t).query(wp53.clusterCount, { groupId: w.groups.club }), "NOT_MEMBER");
  });

  it("de schakelaar uit: een lege pagina en 0", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await strangers(t, w);
    await as.bob(t).mutation(groupsFaces.setFaceRecognition, { groupId: w.groups.club, on: false });
    const res = await as.bob(t).query(wp53.clusterSummaries, {
      groupId: w.groups.club,
      paginationOpts: { numItems: 5, cursor: null },
    });
    expect(res.page).toEqual([]);
    expect(res.isDone).toBe(true);
    expect(await as.bob(t).query(wp53.clusterCount, { groupId: w.groups.club })).toBe(0);
  });
});

describe("invariant 2: na elke soort wijziging gelijk aan clusters", () => {
  it("toewijzen met de hand ('dit ben ik') en weer weghalen", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await consent(t, "carol");
    const { photos, service } = await strangers(t, w);
    const faceId = await faceAt(t, "carol", photos[0]!, LEFT);
    await as.carol(t).mutation(facesApi.assign, { photoId: photos[0]!, userId: w.users.carol, faceId });
    await settle(t, service);
    await check(t, w);
    await as.carol(t).mutation(facesApi.unassign, { photoId: photos[0]!, userId: w.users.carol });
    await settle(t, service);
    await check(t, w);
  });

  it("een groepje toewijzen (assignCluster) en automatisch toegewezen bij een nieuwe beoordeling", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await consent(t, "carol");
    const { service } = await strangers(t, w);
    const c91 = (await clustersOf(t, "bob", w.groups.club)).find((c) => c.faces.length === 2)!;
    expect(
      await as.bob(t).mutation(facesApi.assignCluster, {
        groupId: w.groups.club,
        clusterId: c91.clusterId,
        userId: w.users.carol,
      }),
    ).toMatchObject({ assigned: expect.any(Number) });
    await settle(t, service);
    await check(t, w);
  });

  it("'geen lid' (markNotMember)", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const { service } = await strangers(t, w);
    const big = (await clustersOf(t, "bob", w.groups.club))[0]!;
    await as.bob(t).mutation(facesApi.markNotMember, { groupId: w.groups.club, clusterId: big.clusterId });
    await settle(t, service);
    await check(t, w);
  });

  it("verlopen na 30 dagen", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await strangers(t, w);
    vi.setSystemTime(FIXED_NOW + 31 * DAY);
    await forget(t);
    await drain(t);
    await check(t, w);
    expect(await allSummaries(t, "bob", w.groups.club)).toEqual([]);
  });

  it("foto weg, en draaien (een nieuwe ronde vergeet)", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const { photos, service } = await strangers(t, w);
    await as.alice(t).mutation(api.photos.remove, { photoId: photos[1]! });
    await settle(t, service);
    await check(t, w);
    await as.alice(t).mutation(api.photos.rotate, { photoId: photos[0]!, rotation: 90, flipY: false });
    await check(t, w); // de stand in de voorbeelden meteen
    await settle(t, service);
    await check(t, w);
  });

  it("foto uit een album, foto in een album van een andere groep, album weg", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const { photos, service } = await strangers(t, w);
    await as.alice(t).mutation(api.albums.removePhoto, { albumId: w.albums.club, photoId: photos[2]! });
    await settle(t, service);
    await check(t, w);
    await as.alice(t).mutation(api.albums.addPhoto, { albumId: w.albums.other, photoId: photos[3]! });
    await settle(t, service);
    await check(t, w);
    await as.bob(t).mutation(api.albums.remove, { albumId: w.albums.club });
    await settle(t, service);
    await check(t, w);
  });

  it("lid uit de groep, toestemming uit, account weg", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await consent(t, "carol");
    const { photos, service } = await strangers(t, w);
    const faceId = await faceAt(t, "carol", photos[4]!, LEFT);
    await as.carol(t).mutation(facesApi.assign, { photoId: photos[4]!, userId: w.users.carol, faceId });
    await settle(t, service);
    await as.carol(t).mutation(api.groups.removeMember, { groupId: w.groups.club, userId: w.users.carol });
    await settle(t, service);
    await check(t, w);
    await consent(t, "carol", false);
    await settle(t, service);
    await check(t, w);
    await deleteAccount(t, as.carol(t));
    await settle(t, service);
    await check(t, w);
  });

  it("de schakelaar uit en weer aan", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const { service } = await strangers(t, w);
    await as.dave(t).mutation(groupsFaces.setFaceRecognition, { groupId: w.groups.other, on: false });
    await settle(t, service);
    await check(t, w);
    await as.dave(t).mutation(groupsFaces.setFaceRecognition, { groupId: w.groups.other, on: true });
    await settle(t, service);
    await check(t, w);
  });

  it("groep weg: geen rij meer voor die groep", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const { service } = await strangers(t, w);
    expect((await docsOf(t, ["clusterSummaries"])).some((d) => d.doc.groupId === w.groups.other)).toBe(true);
    await as.dave(t).mutation(api.groups.remove, { groupId: w.groups.other });
    await settle(t, service);
    expect((await docsOf(t, ["clusterSummaries"])).some((d) => d.doc.groupId === w.groups.other)).toBe(false);
    const want = await expected(t, "bob", w.groups.club);
    expect((await allSummaries(t, "bob", w.groups.club)).length).toBe(want.size);
  });

  it("formaten weg uit storage en weer hersteld: hasFormats in de voorbeelden", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const { photos } = await strangers(t, w);
    // Een formaat dat uit storage verdwijnt, is geen gebeurtenis in Convex; de
    // opbouw (en MON1) vangt het. Hier de opbouw voor die groep.
    await t.run(async (ctx) => {
      const photo = await ctx.db.get(photos[0]!);
      await ctx.storage.delete(photo!.formats!.groot);
    });
    await t.mutation(rebuildRef, { groupId: w.groups.club });
    await drain(t);
    await check(t, w);
  });
});

describe("invariant 5: per groepje toewijzen en 'geen lid' blijven werken", () => {
  it("assignCluster en markNotMember met een clusterId uit clusterSummaries", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await consent(t, "carol");
    const { service } = await strangers(t, w);
    const [first, second] = await allSummaries(t, "bob", w.groups.club);
    const a = await as.bob(t).mutation(facesApi.assignCluster, {
      groupId: w.groups.club,
      clusterId: first!.clusterId,
      userId: w.users.carol,
    });
    expect(a.assigned).toBe(first!.photoCount);
    const m = await as.bob(t).mutation(facesApi.markNotMember, { groupId: w.groups.club, clusterId: second!.clusterId });
    expect(m.marked).toBeGreaterThan(0);
    await settle(t, service);
    await check(t, w);
  });
});

describe("invariant 6: opbouw voor bestaande data", () => {
  it("zonder samenvattingen (zoals data van vóór WP53): de opbouw maakt ze, en een tweede keer verandert niets", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await strangers(t, w);
    await t.run(async (ctx) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const db = ctx.db as any;
      for (const row of await db.query("clusterSummaries").collect()) await db.delete(row._id);
    });
    await t.mutation(rebuildRef, {});
    await drain(t);
    await check(t, w);
    const before: R[] = (await docsOf(t, ["clusterSummaries"])).map((d) => ({ ...d.doc, updatedAt: 0 }));
    await t.mutation(rebuildRef, {});
    await drain(t);
    const after: R[] = (await docsOf(t, ["clusterSummaries"])).map((d) => ({ ...d.doc, updatedAt: 0 }));
    expect(after.map((d) => d.cluster).sort()).toEqual(before.map((d) => d.cluster).sort());
  });

  it("een rij die er niet hoort, haalt de opbouw weg", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await strangers(t, w);
    await t.run(async (ctx) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await (ctx.db as any).insert("clusterSummaries", {
        groupId: w.groups.club,
        cluster: "bestaat-niet",
        photoCount: 99,
        samples: [],
        updatedAt: Date.now(),
      });
    });
    await t.mutation(rebuildRef, { groupId: w.groups.club });
    await drain(t);
    await check(t, w);
  });
});

describe("invariant 7: een afwijking valt op in MON1", () => {
  const lines = async (t: T) =>
    ((await t.query(internal.migration.integrityReport, {})) as string[]).filter(
      (l) => /groepjes/i.test(l) && /samenvatting/i.test(l),
    );

  it("geen regel als alles klopt; een regel met de groep als een rij afwijkt", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await strangers(t, w);
    expect(await lines(t)).toEqual([]);
    await t.run(async (ctx) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const db = ctx.db as any;
      const [row] = (await db.query("clusterSummaries").collect()) as R[];
      await db.patch(row!._id, { photoCount: (row!.photoCount as number) + 5 });
    });
    const found = await lines(t);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatch(new RegExp(`${w.groups.club}|${w.groups.other}`));
  });

  it("een ontbrekende rij geeft ook een regel", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await strangers(t, w);
    await t.run(async (ctx) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const db = ctx.db as any;
      const [row] = (await db.query("clusterSummaries").collect()) as R[];
      await db.delete(row!._id);
    });
    expect((await lines(t)).length).toBeGreaterThan(0);
  });
});

describe("het schema", () => {
  type TableJson = {
    tableName: string;
    indexes: { indexDescriptor: string; fields: string[] }[];
    documentType: { value: Record<string, { fieldType: R }> };
  };
  it("clusterSummaries met groupId (FK) en de twee indexen", () => {
    const tables = (JSON.parse((schema as unknown as { export(): string }).export()) as { tables: TableJson[] }).tables;
    const t = tables.find((x) => x.tableName === "clusterSummaries");
    expect(t, "tabel clusterSummaries").toBeDefined();
    expect(t!.documentType.value.groupId!.fieldType).toEqual({ type: "id", tableName: "groups" });
    const idx = Object.fromEntries(t!.indexes.map((i) => [i.indexDescriptor, i.fields]));
    expect(idx.by_group_count).toEqual(["groupId", "photoCount"]);
    expect(idx.by_group_cluster).toEqual(["groupId", "cluster"]);
    expect(JSON.stringify(t!.documentType)).not.toMatch(/"type":"any"|"type":"record"/);
  });
});
