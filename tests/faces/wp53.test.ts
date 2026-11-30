import { describe, expect, it, vi } from "vitest";
import { getFunctionName, type FunctionReference } from "convex/server";
import crons from "../../convex/crons";
import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import schema from "../../convex/schema";
import * as facesModule from "../../convex/faces";
import { seedMember } from "../_helpers/membership";
import { deleteAccount } from "../_helpers/deleteAccount";
import {
  as,
  clustersOf,
  consent,
  DAY,
  docsOf,
  drainSoon,
  drain,
  expectCode,
  face,
  faceAt,
  facesApi,
  FakeService,
  FIXED_NOW,
  forget,
  groupsFaces,
  HOUR,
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
  whoAt,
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
      clusterCount: FunctionReference<"query", "public", { groupId: Id<"groups"> }, { count: number; more: boolean }>;
    };
  }
).faces;
const checkRef = (
  internal as unknown as {
    faces: { checkClusterSummaries: FunctionReference<"mutation", "internal", Record<string, never>> };
  }
).faces.checkClusterSummaries;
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
    expect(await as[who](t).query(wp53.clusterCount, { groupId })).toEqual({
      count: Math.min(want.size, 99),
      more: want.size > 99,
    });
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
    expect(await as.bob(t).query(wp53.clusterCount, { groupId: w.groups.club })).toEqual({ count: 25, more: false });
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
    expect(await as.bob(t).query(wp53.clusterCount, { groupId: w.groups.club })).toEqual({ count: 0, more: false });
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

describe("invariant 7 (fix-cyclus 1): de controle buiten MON1, MON1 leest de uitkomst", () => {
  const drift = async (t: T) =>
    ((await t.query(internal.migration.integrityReport, {})) as string[]).filter(
      (l) => /groepjes/i.test(l) && /samenvatting/i.test(l) && !/liep niet/i.test(l),
    );
  const notRun = async (t: T) =>
    ((await t.query(internal.migration.integrityReport, {})) as string[]).filter(
      (l) => /groepjes/i.test(l) && /controle/i.test(l) && /liep niet/i.test(l),
    );
  const runCheck = async (t: T) => {
    await t.mutation(checkRef, {});
    await drain(t);
  };

  it("de cron 'faces summary check' draait dagelijks om 04:00 UTC", () => {
    const job = (crons as unknown as { crons: Record<string, { name: string; schedule: R }> }).crons["faces summary check"];
    expect(job, "cron 'faces summary check'").toBeDefined();
    expect(job!.schedule).toEqual({ type: "daily", hourUTC: 4, minuteUTC: 0 });
    expect(job!.name).toBe(getFunctionName(checkRef));
  });

  it("geen regel als alles klopt", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await strangers(t, w);
    await runCheck(t);
    expect(await drift(t)).toEqual([]);
    expect(await notRun(t)).toEqual([]);
  });

  it("MON1 herberekent zelf niets: een afwijkende rij geeft pas een regel na de controle", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await strangers(t, w);
    await runCheck(t);
    await t.run(async (ctx) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const db = ctx.db as any;
      const [row] = (await db.query("clusterSummaries").collect()) as R[];
      await db.patch(row!._id, { photoCount: (row!.photoCount as number) + 5 });
    });
    expect(await drift(t)).toEqual([]);
    await runCheck(t);
    const found = await drift(t);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatch(new RegExp(`${w.groups.club}|${w.groups.other}`));
    expect(found[0]).toContain("faces:rebuildClusterSummaries");
    expect(found[0]).not.toMatch(/gezicht/i);
  });

  it("een ontbrekende rij geeft ook een regel na de controle", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await strangers(t, w);
    await t.run(async (ctx) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const db = ctx.db as any;
      const [row] = (await db.query("clusterSummaries").collect()) as R[];
      await db.delete(row!._id);
    });
    await runCheck(t);
    expect((await drift(t)).length).toBeGreaterThan(0);
  });

  it("een controle die niet liep: een regel; na de controle weg; na 49 uur zonder controle terug", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await strangers(t, w);
    expect(await notRun(t)).toHaveLength(1);
    await runCheck(t);
    expect(await notRun(t)).toEqual([]);
    vi.setSystemTime(Date.now() + 49 * HOUR);
    expect(await notRun(t)).toHaveLength(1);
  });

  it("zonder samenvattingen geen regel 'liep niet'", async () => {
    const t = newT();
    await seedWorld(t);
    expect(await notRun(t)).toEqual([]);
  });

  it("het venster tussen verlopen en de wisronde: geen afwijking; de read toont het gezicht nog, na de wisronde niet", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await strangers(t, w);
    const before = await allSummaries(t, "bob", w.groups.club);
    expect(before.length).toBeGreaterThan(0);
    // 30 dagen en tien minuten: verlopen, maar de wisronde (:40) liep nog niet.
    vi.setSystemTime(FIXED_NOW + 30 * DAY + 10 * 60_000);
    await runCheck(t);
    expect(await drift(t)).toEqual([]);
    expect(await allSummaries(t, "bob", w.groups.club)).toEqual(before);
    await forget(t);
    await drain(t);
    expect(await allSummaries(t, "bob", w.groups.club)).toEqual([]);
    await runCheck(t);
    expect(await drift(t)).toEqual([]);
  });
});

describe("fix-cyclus 1: clusterCount als { count, more }", () => {
  async function nClusters(t: T, w: World, n: number) {
    const service = new FakeService();
    for (let i = 0; i < n; i++) {
      const p = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
      service.set(p.photoId, [face(LEFT, person(i))]);
    }
    await settle(t, service);
  }
  it.each([
    [99, { count: 99, more: false }],
    [100, { count: 99, more: true }],
    [105, { count: 99, more: true }],
  ])("%i groepjes: %o", async (n, want) => {
    const t = newT();
    const w = await seedWorld(t);
    await nClusters(t, w, n);
    expect(await as.bob(t).query(wp53.clusterCount, { groupId: w.groups.club })).toEqual(want);
  }, 120_000);
});

describe("fix-cyclus 1: testgaten uit de audit", () => {
  it("X11: nieuwe formaten (attachFormats) maken hasFormats meteen waar in de voorbeelden", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const { photos } = await strangers(t, w);
    await t.run(async (ctx) => {
      const photo = await ctx.db.get(photos[0]!);
      await ctx.storage.delete(photo!.formats!.groot);
    });
    await t.mutation(rebuildRef, { groupId: w.groups.club });
    await drain(t);
    const [klein, groot] = await t.run(async (ctx) => [
      await ctx.storage.store(new Blob([new Uint8Array([0xff, 0xd8, 0xff, 7])])),
      await ctx.storage.store(new Blob([new Uint8Array([0xff, 0xd8, 0xff, 8])])),
    ]);
    await t.mutation(internal.photos.attachFormats, { photoId: photos[0]!, klein: klein!, groot: groot! });
    await check(t, w);
    const samples = (await allSummaries(t, "bob", w.groups.club)).flatMap((x) => x.samples);
    expect(samples.find((x) => x.photoId === photos[0])?.hasFormats).toBe(true);
  });

  it("X14: een groep met de schakelaar uit heeft geen rijen meer", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const { service } = await strangers(t, w);
    await as.bob(t).mutation(groupsFaces.setFaceRecognition, { groupId: w.groups.club, on: false });
    await settle(t, service);
    expect((await docsOf(t, ["clusterSummaries"])).some((d) => d.doc.groupId === w.groups.club)).toBe(false);
    // Ook de opbouw maakt ze niet.
    await t.mutation(rebuildRef, {});
    await drain(t);
    expect((await docsOf(t, ["clusterSummaries"])).some((d) => d.doc.groupId === w.groups.club)).toBe(false);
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

// --- fix-cyclus 2 -------------------------------------------------------------------

type Job = { name: string; args: unknown[]; scheduledTime: number; state: { kind: string } };
async function jobs(t: T): Promise<Job[]> {
  return (await t.run(async (ctx) => await ctx.db.system.query("_scheduled_functions").collect())) as unknown as Job[];
}

describe("fix-cyclus 2: de controle binnen een groep in stappen", () => {
  const drift = async (t: T) =>
    ((await t.query(internal.migration.integrityReport, {})) as string[]).filter(
      (l) => /groepjes/i.test(l) && /samenvatting/i.test(l) && !/liep niet/i.test(l),
    );
  const batch = () => (facesModule as unknown as { CHECK_BATCH?: number }).CHECK_BATCH;

  /** Meer groepjes in de club dan CHECK_BATCH; Ander uit. */
  async function manyClusters(t: T, w: World): Promise<number> {
    const n = (batch() ?? 100) + 5;
    await as.dave(t).mutation(groupsFaces.setFaceRecognition, { groupId: w.groups.other, on: false });
    const service = new FakeService();
    for (let i = 0; i < n; i++) {
      const p = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
      service.set(p.photoId, [face(LEFT, person(i))]);
    }
    await settle(t, service);
    return n;
  }

  async function corrupt(t: T, pick: (rows: R[]) => R): Promise<void> {
    await t.run(async (ctx) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const db = ctx.db as any;
      const row = pick((await db.query("clusterSummaries").collect()) as R[]);
      await db.patch(row._id, { photoCount: (row.photoCount as number) + 7 });
    });
  }

  it("CHECK_BATCH is geëxporteerd en hooguit 100", () => {
    expect(typeof batch()).toBe("number");
    expect(batch()!).toBeGreaterThan(0);
    expect(batch()!).toBeLessThanOrEqual(100);
  });

  it("een groep met meer groepjes dan CHECK_BATCH wordt over meerdere aanroepen gecontroleerd", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await manyClusters(t, w);
    const before = new Set((await jobs(t)).map((j) => JSON.stringify(j)));
    await t.mutation(checkRef, {});
    await drain(t);
    const steps = (await jobs(t)).filter(
      (j) => !before.has(JSON.stringify(j)) && j.name.endsWith("checkClusterSummaries"),
    );
    expect(steps.length, "geplande stappen van de controle").toBeGreaterThanOrEqual(2);
    expect(await drift(t)).toEqual([]);
  }, 120_000);

  it.each([
    ["de laatste op sleutel", (rows: R[]) => [...rows].sort((a, b) => (a.cluster < b.cluster ? 1 : -1))[0]!],
    ["de eerste op sleutel", (rows: R[]) => [...rows].sort((a, b) => (a.cluster < b.cluster ? -1 : 1))[0]!],
    ["de laatst gemaakte", (rows: R[]) => [...rows].sort((a, b) => b._creationTime - a._creationTime)[0]!],
    ["de eerst gemaakte", (rows: R[]) => [...rows].sort((a, b) => a._creationTime - b._creationTime)[0]!],
  ])("een afwijking in %s groepje wordt gevonden", async (_label, pick) => {
    const t = newT();
    const w = await seedWorld(t);
    await manyClusters(t, w);
    await corrupt(t, pick);
    await t.mutation(checkRef, {});
    await drain(t);
    const lines = await drift(t);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain(w.groups.club);
  }, 120_000);

  it("een verschil dat binnen 5 minuten verdwijnt (een geplande herberekening), telt niet", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await strangers(t, w);
    await corrupt(t, (rows) => rows.find((r) => r.groupId === w.groups.club)!);
    await t.mutation(checkRef, {});
    await drainSoon(t); // de eerste vergelijking; de tweede staat 5 minuten later
    await t.mutation(rebuildRef, { groupId: w.groups.club });
    await drainSoon(t);
    vi.advanceTimersByTime(6 * 60_000);
    await drain(t);
    expect(await drift(t)).toEqual([]);
  });

  it("een verschil dat blijft, telt na de tweede vergelijking", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await strangers(t, w);
    await corrupt(t, (rows) => rows.find((r) => r.groupId === w.groups.club)!);
    await t.mutation(checkRef, {});
    await drain(t);
    const lines = await drift(t);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain(w.groups.club);
  });
});

describe("fix-cyclus 2 (A6b): assignCluster en markNotMember in stukken", () => {
  const MEMBERS = ["alice", "bob", "carol", "frank"] as const;

  /** 60 foto's in de club met dezelfde onbekende (90); vier leden met toestemming en een referentie. */
  async function bigCluster(t: T, w: World) {
    const service = new FakeService();
    for (const [i, who] of MEMBERS.entries()) {
      await consent(t, who);
      const p = await seedPhoto(t, w.users[who], { albums: inClub(w) });
      service.set(p.photoId, [face(LEFT, person(10 + i))]);
      await settle(t, service);
      const faceId = await faceAt(t, who, p.photoId, LEFT);
      await as[who](t).mutation(facesApi.assign, { photoId: p.photoId, userId: w.users[who], faceId });
    }
    await settle(t, service);
    const photos: Id<"photos">[] = [];
    for (let i = 0; i < 60; i++) {
      const p = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
      service.set(p.photoId, [face(LEFT, i === 0 ? person(90) : sameAs(90))]);
      photos.push(p.photoId);
    }
    await settle(t, service);
    const cluster = (await allSummaries(t, "bob", w.groups.club)).find((c) => c.photoCount === 60)!;
    expect(cluster, "het groepje van 60").toBeDefined();
    return { service, photos, clusterId: cluster.clusterId };
  }

  it("assignCluster: het groepje verdwijnt meteen, en het lid staat meteen op de foto's", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const { photos, clusterId } = await bigCluster(t, w);
    const countBefore = await as.bob(t).query(wp53.clusterCount, { groupId: w.groups.club });
    const res = await as.bob(t).mutation(facesApi.assignCluster, {
      groupId: w.groups.club,
      clusterId,
      userId: w.users.carol,
    });
    expect(res).toEqual({ assigned: 60 });
    // Zonder iets te laten lopen:
    expect((await allSummaries(t, "bob", w.groups.club)).some((c) => c.clusterId === clusterId)).toBe(false);
    expect((await as.bob(t).query(wp53.clusterCount, { groupId: w.groups.club })).count).toBe(countBefore.count - 1);
    const carolPhotos = new Set(await (async () => (await as.bob(t).query(facesApi.photosOf, { userId: w.users.carol })).map((x) => x.photo._id as string))());
    for (const p of photos) expect(carolPhotos.has(p), p).toBe(true);
  }, 120_000);

  it("assignCluster: het herindelen loopt als keten van stappen (hooguit 10 foto's per stap); het eindresultaat klopt", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const { service, photos, clusterId } = await bigCluster(t, w);
    const key = (j: Job) => j.name + JSON.stringify(j.args) + j.scheduledTime;
    const before = new Set((await jobs(t)).map(key));
    await as.bob(t).mutation(facesApi.assignCluster, { groupId: w.groups.club, clusterId, userId: w.users.carol });
    // A6b en fix-cyclus 3 (B, de keten wint): direct na de mutation staat er
    // één stap van het herindelen gepland. De vorm van de argumenten is aan B
    // (een lijst, een cursor of een markering); de test volgt de stappen
    // terwijl ze lopen, aan de naam van de functie.
    const first = (await jobs(t)).filter((j) => !before.has(key(j)) && j.state.kind === "pending");
    const chainNames = new Set(first.map((j) => j.name).filter((n) => !n.endsWith("reassessUser")));
    expect(chainNames.size, "de geplande stap(pen) direct na de mutation").toBeGreaterThan(0);
    const chainPending = async () =>
      (await jobs(t)).filter((j) => !before.has(key(j)) && j.state.kind === "pending" && chainNames.has(j.name)).length;
    expect(await chainPending(), "één stap tegelijk").toBeLessThanOrEqual(1);
    for (let i = 0; i < 100 && (await chainPending()) > 0; i++) {
      vi.advanceTimersByTime(1000);
      await t.finishInProgressScheduledFunctions();
      expect(await chainPending(), "elke stap plant hooguit de volgende").toBeLessThanOrEqual(1);
    }
    expect(await chainPending(), "de keten is klaar").toBe(0);
    const steps = (await jobs(t)).filter((j) => !before.has(key(j)) && chainNames.has(j.name));
    // 60 foto's, hooguit 10 per stap: minstens 6 stappen.
    expect(steps.length, "stappen van de keten").toBeGreaterThanOrEqual(6);
    await settle(t, service);
    await check(t, w);
    for (const p of photos) expect(await whoAt(t, "alice", p, LEFT)).toBe(w.users.carol);
    // De referenties van de oprichter tellen in de club (besluit 16c): een nieuwe foto is carol.
    const fresh = await seedPhoto(t, w.users.bob, { albums: inClub(w) });
    service.set(fresh.photoId, [face(LEFT, sameAs(90))]);
    await settle(t, service);
    expect(await whoAt(t, "alice", fresh.photoId, LEFT)).toBe(w.users.carol);
  }, 120_000);

  it("een tweede assignCluster tijdens het geplande werk doet niets dubbel", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const { service, photos, clusterId } = await bigCluster(t, w);
    await as.bob(t).mutation(facesApi.assignCluster, { groupId: w.groups.club, clusterId, userId: w.users.carol });
    const second = await as.bob(t).mutation(facesApi.assignCluster, {
      groupId: w.groups.club,
      clusterId,
      userId: w.users.carol,
    });
    expect(second).toEqual({ assigned: 0 });
    await settle(t, service);
    const decisions = (await docsOf(t, ["photoPeople"])).filter(
      (d) => d.doc.userId === w.users.carol && photos.includes(d.doc.photoId as Id<"photos">),
    );
    expect(decisions).toHaveLength(60);
    await check(t, w);
  }, 120_000);

  it("markNotMember: het groepje en de kenmerken meteen weg; na het geplande werk gelijk aan clusters", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const { service, clusterId } = await bigCluster(t, w);
    expect(await as.bob(t).mutation(facesApi.markNotMember, { groupId: w.groups.club, clusterId })).toEqual({
      marked: 60,
    });
    expect((await allSummaries(t, "bob", w.groups.club)).some((c) => c.clusterId === clusterId)).toBe(false);
    const open = (await docsOf(t, ["faces"])).filter((d) => d.doc.cluster === clusterId && d.doc.hasEmbedding === true);
    expect(open).toEqual([]);
    expect(await as.bob(t).mutation(facesApi.markNotMember, { groupId: w.groups.club, clusterId })).toEqual({
      marked: 0,
    });
    await settle(t, service);
    await check(t, w);
  }, 120_000);
});

// --- fix-cyclus 3 -------------------------------------------------------------------

describe("fix-cyclus 3 (A6b): het venster tussen assignCluster en het geplande stuk", () => {
  const reassessRef = (
    internal as unknown as {
      faces: {
        reassessPhotos: FunctionReference<"mutation", "internal", { photoIds: Id<"photos">[]; rescan: boolean }>;
      };
    }
  ).faces.reassessPhotos;

  it("A: een beoordeling in het venster maakt het gezicht van de oprichter toch een referentie", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await consent(t, "carol");
    const service = new FakeService();
    const p = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    service.set(p.photoId, [face(LEFT, person(95))]);
    await settle(t, service);
    const clusterId = (await allSummaries(t, "bob", w.groups.club))[0]!.clusterId;
    await as.bob(t).mutation(facesApi.assignCluster, { groupId: w.groups.club, clusterId, userId: w.users.carol });
    // Vóór het geplande stuk: een andere beoordeling van dezelfde foto.
    await t.mutation(reassessRef, { photoIds: [p.photoId], rescan: false });
    await settle(t, service);
    expect(await whoAt(t, "alice", p.photoId, LEFT)).toBe(w.users.carol);
    const fresh = await seedPhoto(t, w.users.bob, { albums: inClub(w) });
    service.set(fresh.photoId, [face(LEFT, sameAs(95))]);
    await settle(t, service);
    expect(await whoAt(t, "alice", fresh.photoId, LEFT)).toBe(w.users.carol);
  });

  it("B: de stukken lopen als keten, en er komt hooguit één reassessUser voor het lid", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await consent(t, "carol");
    await consent(t, "alice");
    const service = new FakeService();
    const photos: Id<"photos">[] = [];
    for (let i = 0; i < 25; i++) {
      const p = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
      service.set(p.photoId, [face(LEFT, i === 0 ? person(96) : sameAs(96))]);
      photos.push(p.photoId);
    }
    await settle(t, service);
    const clusterId = (await allSummaries(t, "bob", w.groups.club)).find((c) => c.photoCount === 25)!.clusterId;
    const before = new Set((await jobs(t)).map((j) => j.name + JSON.stringify(j.args) + j.scheduledTime));
    const isNew = (j: Job) => !before.has(j.name + JSON.stringify(j.args) + j.scheduledTime);
    await as.bob(t).mutation(facesApi.assignCluster, { groupId: w.groups.club, clusterId, userId: w.users.carol });
    const pendingSteps = (await jobs(t)).filter(
      (j) => isNew(j) && j.state.kind === "pending" && photos.some((p) => JSON.stringify(j.args).includes(p)),
    );
    expect(pendingSteps.length, "geplande stukken direct na de mutation (keten: één)").toBeLessThanOrEqual(1);
    // Stuk voor stuk laten lopen, met tussendoor ander werk.
    for (let i = 0; i < 10; i++) {
      await drainSoon(t);
      await consent(t, "alice", i % 2 === 0 ? false : true).catch(() => undefined);
    }
    await settle(t, service);
    const userJobs = (await jobs(t)).filter(
      (j) => isNew(j) && j.name.endsWith("reassessUser") && JSON.stringify(j.args).includes(w.users.carol),
    );
    expect(userJobs.length, "reassessUser voor carol").toBeLessThanOrEqual(1);
    for (const p of photos) expect(await whoAt(t, "bob", p, LEFT)).toBe(w.users.carol);
    await check(t, w);
  }, 120_000);
});

describe("fix-cyclus 3: de tweede vergelijking met meer verdachten dan CHECK_BATCH", () => {
  it("alle groepjes wijken af: de controle loopt af en meldt de groep", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const n = ((facesModule as unknown as { CHECK_BATCH?: number }).CHECK_BATCH ?? 100) + 5;
    await as.dave(t).mutation(groupsFaces.setFaceRecognition, { groupId: w.groups.other, on: false });
    const service = new FakeService();
    for (let i = 0; i < n; i++) {
      const p = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
      service.set(p.photoId, [face(LEFT, person(i))]);
    }
    await settle(t, service);
    await t.run(async (ctx) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const db = ctx.db as any;
      for (const row of (await db.query("clusterSummaries").collect()) as R[]) {
        await db.patch(row._id, { photoCount: (row.photoCount as number) + 3 });
      }
    });
    const before = new Set((await jobs(t)).map((j) => JSON.stringify(j)));
    await t.mutation(checkRef, {});
    await drain(t);
    const lines = ((await t.query(internal.migration.integrityReport, {})) as string[]).filter(
      (l) => /groepjes/i.test(l) && /samenvatting/i.test(l) && !/liep niet/i.test(l),
    );
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain(w.groups.club);
    // De tweede vergelijking ging ook in stappen: na de eerste ronde minstens twee stappen erbij.
    const steps = (await jobs(t)).filter((j) => !before.has(JSON.stringify(j)) && j.name.endsWith("checkClusterSummaries"));
    expect(steps.length).toBeGreaterThanOrEqual(4);
  }, 120_000);
});
