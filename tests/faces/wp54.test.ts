import { describe, expect, it, vi } from "vitest";
import type { FunctionReference } from "convex/server";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import * as facesModule from "../../convex/faces";
import { seedMember } from "../_helpers/membership";
import {
  allTables,
  as,
  clustersOf,
  consent,
  DAY,
  docsOf,
  expectCode,
  face,
  faceAt,
  facesApi,
  FakeService,
  FIXED_NOW,
  groupsFaces,
  inClub,
  inOther,
  LEFT,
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
  type T,
  type Who,
  type World,
} from "./_faces";

// WP54 — per lid hoeveel foto's van een groepje hij al heeft.
// Spec: docs/work-packages/WP54-groepje-leden.md §Invarianten 1–5 en §A1–A3.
//   Invariant 1: `clusterMembers` geeft `{ photoCount, members: [{ userId, already }] }`.
//   Invariant 2: pariteit: `photoCount - already` = wat `assignCluster` voor dat lid geeft.
//   Invariant 3: alleen de oprichter; schakelaar uit: leeg.
//   Invariant 4: `members` = de leden met toestemming (zelfde set als `consentingMembers`).
//   Invariant 5: licht: leest alleen het deel van één groepje, nooit kenmerken.
//
// `assignCluster` is het orakel voor `already` (A1.2): de tests rekenen niet
// zelf uit wat hij overslaat, ze laten hem lopen.

useFacesEnv();

type Members = { photoCount: number; members: { userId: Id<"users">; already: number }[] };
type Args = { groupId: Id<"groups">; clusterId: string };

const wp54 = (
  api as unknown as {
    faces: { clusterMembers: FunctionReference<"query", "public", Args, Members> };
  }
).faces;

async function membersOf(t: T, who: Who, groupId: Id<"groups">, clusterId: string): Promise<Members> {
  return await as[who](t).query(wp54.clusterMembers, { groupId, clusterId });
}

/** Per lid zijn `already`, op userId. */
function alreadyBy(res: Members): Map<string, number> {
  return new Map(res.members.map((m) => [m.userId as string, m.already]));
}

/** Het groepje (volgens `clusters`, het orakel) waar het gezicht op `photoId` in zit. */
async function clusterOn(t: T, who: Who, groupId: Id<"groups">, photoId: Id<"photos">): Promise<string> {
  const found = (await clustersOf(t, who, groupId)).find((c) => c.faces.some((f) => f.photoId === photoId));
  expect(found, `geen groepje met een gezicht op ${photoId}`).toBeDefined();
  return found!.clusterId;
}

/** Het aantal verschillende foto's van een groepje in de groep, volgens `clusters`. */
async function photosInCluster(t: T, who: Who, groupId: Id<"groups">, clusterId: string): Promise<number> {
  const c = (await clustersOf(t, who, groupId)).find((x) => x.clusterId === clusterId);
  return c ? new Set(c.faces.map((f) => f.photoId)).size : 0;
}

/**
 * De wereld voor de pariteit. Toestemming: alice, bob (oprichter), carol;
 * frank niet. Een onbekende (persoon 90) staat links op P0–P5 in de club, en
 * op P6 dat alleen in Ander staat. Rechts op elke foto iemand anders (20+i).
 *
 * - P0: carol staat zelf op het rechtergezicht (op een ander gezicht).
 * - P1: carol zei zelf "ik sta er niet op" (haar eigen beslissing).
 * - P2: bob wees alice aan op het rechtergezicht (op een ander gezicht).
 * - P3: bob zei voor alice "staat er niet op" (een beslissing van de oprichter;
 *       `assignCluster` overschrijft die, dus telt niet als `already`).
 * - P4, P5: niets.
 *
 * Verwacht: photoCount 6; carol 2, alice 1, bob 0.
 */
async function parityWorld(t: T) {
  const w = await seedWorld(t);
  const service = new FakeService();
  for (const who of ["alice", "bob", "carol", "erin"] as const) await consent(t, who);
  const photos: Id<"photos">[] = [];
  for (let i = 0; i < 6; i++) {
    const p = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    service.set(p.photoId, [face(LEFT, i === 0 ? person(90) : sameAs(90)), face(RIGHT, person(20 + i))]);
    photos.push(p.photoId);
  }
  const ander = await seedPhoto(t, w.users.dave, { albums: inOther(w) });
  service.set(ander.photoId, [face(LEFT, sameAs(90))]);
  await settle(t, service);

  const right = async (i: number, who: Who = "bob") => await faceAt(t, who, photos[i]!, RIGHT);
  await as.carol(t).mutation(facesApi.assign, { photoId: photos[0]!, userId: w.users.carol, faceId: await right(0, "carol") });
  await as.carol(t).mutation(facesApi.unassign, { photoId: photos[1]!, userId: w.users.carol });
  await as.bob(t).mutation(facesApi.assign, { photoId: photos[2]!, userId: w.users.alice, faceId: await right(2) });
  await as.bob(t).mutation(facesApi.unassign, { photoId: photos[3]!, userId: w.users.alice });
  await settle(t, service);

  // De opzet zelf (alleen bestaande functies): klopt dit niet, dan is de wereld
  // anders dan bedoeld, en zegt een rode test hieronder niets over WP54.
  expect(await whoAt(t, "bob", photos[0]!, RIGHT)).toBe(w.users.carol);
  expect(await whoAt(t, "bob", photos[2]!, RIGHT)).toBe(w.users.alice);
  const clusterId = await clusterOn(t, "bob", w.groups.club, photos[0]!);
  expect(await photosInCluster(t, "bob", w.groups.club, clusterId)).toBe(6);
  return { w, service, photos, ander: ander.photoId, clusterId };
}

// --- invariant 1 en 2 -------------------------------------------------------------------

describe("invariant 1: de vorm en wat telt", () => {
  it("photoCount = de foto's van het groepje in de groep; already per lid; alleen userId en een getal", async () => {
    const t = newT();
    const { w, clusterId } = await parityWorld(t);
    const res = await membersOf(t, "bob", w.groups.club, clusterId);
    expect(Object.keys(res).sort()).toEqual(["members", "photoCount"]);
    for (const m of res.members) expect(Object.keys(m).sort()).toEqual(["already", "userId"]);
    expect(numberArrays(res)).toEqual([]);
    expect(res.photoCount).toBe(6);
    const already = alreadyBy(res);
    expect(already.get(w.users.carol)).toBe(2); // op een ander gezicht (P0) en zelf "niet" (P1)
    expect(already.get(w.users.alice)).toBe(1); // op een ander gezicht (P2); "niet" van de oprichter (P3) telt niet
    expect(already.get(w.users.bob)).toBe(0);
    for (const m of res.members) {
      expect(m.already).toBeGreaterThanOrEqual(0);
      expect(m.already).toBeLessThanOrEqual(res.photoCount);
    }
  });

  it("het deel in een andere groep telt daar: de oprichter van Ander ziet alleen P6", async () => {
    const t = newT();
    const { w, ander, clusterId } = await parityWorld(t);
    // Of P6 in hetzelfde groepje valt, bepaalt het indelen; de telling volgt `clusters` per groep.
    const inAnder = (await clustersOf(t, "dave", w.groups.other)).find((c) => c.faces.some((f) => f.photoId === ander));
    expect(inAnder).toBeDefined();
    const res = await membersOf(t, "dave", w.groups.other, inAnder!.clusterId);
    expect(res.photoCount).toBe(1);
    if (inAnder!.clusterId === clusterId) {
      // Hetzelfde groepje: de club ziet P6 niet (het staat alleen in Ander).
      expect((await membersOf(t, "bob", w.groups.club, clusterId)).photoCount).toBe(6);
    }
  });

  it("een foto in beide groepen telt in beide", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await consent(t, "carol");
    const shared = await seedPhoto(t, w.users.alice, { albums: [...inClub(w), ...inOther(w)] });
    const clubOnly = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    service.set(shared.photoId, [face(LEFT, person(90))]);
    service.set(clubOnly.photoId, [face(LEFT, sameAs(90))]);
    await settle(t, service);
    const clusterId = await clusterOn(t, "bob", w.groups.club, shared.photoId);
    expect((await membersOf(t, "bob", w.groups.club, clusterId)).photoCount).toBe(
      await photosInCluster(t, "bob", w.groups.club, clusterId),
    );
    const inAnder = await clusterOn(t, "dave", w.groups.other, shared.photoId);
    expect((await membersOf(t, "dave", w.groups.other, inAnder)).photoCount).toBe(
      await photosInCluster(t, "dave", w.groups.other, inAnder),
    );
  });

  it("een onbekend groepje: photoCount 0 en elk lid 0, geen fout", async () => {
    const t = newT();
    const { w } = await parityWorld(t);
    const res = await membersOf(t, "bob", w.groups.club, "bestaat-niet");
    expect(res.photoCount).toBe(0);
    expect(res.members.map((m) => m.already)).toEqual(res.members.map(() => 0));
    expect(res.members.length).toBe(3);
  });

  it("verlopen gezichten tellen niet, ook vóór de wisronde (zoals assignCluster)", async () => {
    const t = newT();
    const { w, clusterId } = await parityWorld(t);
    vi.setSystemTime(FIXED_NOW + 31 * DAY);
    const res = await membersOf(t, "bob", w.groups.club, clusterId);
    expect(res.photoCount).toBe(0);
    for (const m of res.members) expect(m.already).toBe(0);
    const { assigned } = await as.bob(t).mutation(facesApi.assignCluster, {
      groupId: w.groups.club,
      clusterId,
      userId: w.users.bob,
    });
    expect(assigned).toBe(0);
  });
});

describe("invariant 2: pariteit met assignCluster", () => {
  for (const who of ["alice", "bob", "carol"] as const) {
    it(`${who}: assignCluster geeft precies photoCount - already`, async () => {
      const t = newT();
      const { w, clusterId } = await parityWorld(t);
      const before = await membersOf(t, "bob", w.groups.club, clusterId);
      const already = alreadyBy(before).get(w.users[who]);
      expect(already, `${who} in members`).toBeDefined();
      const { assigned } = await as.bob(t).mutation(facesApi.assignCluster, {
        groupId: w.groups.club,
        clusterId,
        userId: w.users[who],
      });
      expect(assigned).toBe(before.photoCount - already!);
      // Meteen daarna: de toegewezen foto's zijn uit het groepje; de overgeslagen blijven.
      const after = await membersOf(t, "bob", w.groups.club, clusterId);
      expect(after.photoCount).toBe(before.photoCount - assigned);
      expect(alreadyBy(after).get(w.users[who])).toBe(after.photoCount);
    });
  }

  it("de aanleiding: een lid dat al op alle foto's staat, heeft already = photoCount, en assignCluster geeft 0", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await consent(t, "carol");
    const photos: Id<"photos">[] = [];
    for (let i = 0; i < 3; i++) {
      const p = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
      service.set(p.photoId, [face(LEFT, i === 0 ? person(90) : sameAs(90)), face(RIGHT, person(30 + i))]);
      photos.push(p.photoId);
    }
    await settle(t, service);
    for (const photoId of photos) {
      await as.bob(t).mutation(facesApi.assign, {
        photoId,
        userId: w.users.carol,
        faceId: await faceAt(t, "bob", photoId, RIGHT),
      });
    }
    await settle(t, service);
    const clusterId = await clusterOn(t, "bob", w.groups.club, photos[0]!);
    expect(await photosInCluster(t, "bob", w.groups.club, clusterId)).toBe(3);
    const res = await membersOf(t, "bob", w.groups.club, clusterId);
    expect(res.photoCount).toBe(3);
    expect(alreadyBy(res).get(w.users.carol)).toBe(3);
    const { assigned } = await as.bob(t).mutation(facesApi.assignCluster, {
      groupId: w.groups.club,
      clusterId,
      userId: w.users.carol,
    });
    expect(assigned).toBe(0);
  });
});

// --- invariant 3 ------------------------------------------------------------------------

describe("invariant 3: toegang zoals clusterSummaries", () => {
  it("lid of admin NOT_ALLOWED; geen lid of webmaster NOT_MEMBER", async () => {
    const t = newT();
    const { w, clusterId } = await parityWorld(t);
    const args = { groupId: w.groups.club, clusterId };
    await expectCode(as.alice(t).query(wp54.clusterMembers, args), "NOT_ALLOWED");
    await expectCode(as.frank(t).query(wp54.clusterMembers, args), "NOT_ALLOWED");
    await expectCode(as.erin(t).query(wp54.clusterMembers, args), "NOT_MEMBER");
    await expectCode(as.dave(t).query(wp54.clusterMembers, args), "NOT_MEMBER");
    await expectCode(as.wm(t).query(wp54.clusterMembers, args), "NOT_MEMBER");
  });

  it("de schakelaar uit: photoCount 0 en geen leden", async () => {
    const t = newT();
    const { w, clusterId } = await parityWorld(t);
    await as.bob(t).mutation(groupsFaces.setFaceRecognition, { groupId: w.groups.club, on: false });
    expect(await membersOf(t, "bob", w.groups.club, clusterId)).toEqual({ photoCount: 0, members: [] });
  });
});

// --- invariant 4 ------------------------------------------------------------------------

describe("invariant 4: members zijn de leden met toestemming", () => {
  it("dezelfde set als consentingMembers, elk lid één keer", async () => {
    const t = newT();
    const { w, clusterId } = await parityWorld(t);
    const res = await membersOf(t, "bob", w.groups.club, clusterId);
    const ids = res.members.map((m) => m.userId as string);
    expect(new Set(ids).size).toBe(ids.length);
    const consenting = await as.bob(t).query(facesApi.consentingMembers, { groupId: w.groups.club });
    expect([...ids].sort()).toEqual(consenting.map((p) => p._id as string).sort());
    expect([...ids].sort()).toEqual([w.users.alice, w.users.bob, w.users.carol].map(String).sort());
  });

  it("geen niet-lid, ook niet als hij op een foto van het groepje staat", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await consent(t, "erin");
    await consent(t, "carol");
    const shared = await seedPhoto(t, w.users.alice, { albums: [...inClub(w), ...inOther(w)] });
    service.set(shared.photoId, [face(LEFT, person(90)), face(RIGHT, person(40))]);
    const clubOnly = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    service.set(clubOnly.photoId, [face(LEFT, sameAs(90))]);
    await settle(t, service);
    await as.erin(t).mutation(facesApi.assign, {
      photoId: shared.photoId,
      userId: w.users.erin,
      faceId: await faceAt(t, "erin", shared.photoId, RIGHT),
    });
    await settle(t, service);
    const clusterId = await clusterOn(t, "bob", w.groups.club, shared.photoId);
    const res = await membersOf(t, "bob", w.groups.club, clusterId);
    expect(res.members.map((m) => m.userId)).not.toContain(w.users.erin);
    expect(res.members.map((m) => m.userId)).not.toContain(w.users.dave);
  });

  it("toestemming die nog gewist wordt (wiping): niet in members, ook vóór het wissen klaar is", async () => {
    const t = newT();
    const { w, clusterId } = await parityWorld(t);
    // Audit S1: de rij bestaat nog, maar met `wiping`. Dat is geen toestemming
    // (zoals consentingMembers); dat er een rij is, is niet genoeg.
    const row = (await docsOf(t, ["faceConsents"])).find((d) => d.doc.userId === w.users.carol);
    expect(row, "carol heeft een toestemmingsrij").toBeDefined();
    await t.run(async (ctx) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await (ctx.db as any).patch(row!.doc._id, { wiping: true, wipingSince: Date.now() });
    });
    const ids = (await membersOf(t, "bob", w.groups.club, clusterId)).members.map((m) => m.userId);
    expect(ids).not.toContain(w.users.carol);
    expect([...ids].sort()).toEqual([w.users.alice, w.users.bob].map(String).sort());
  });

  it("toestemming uit of uit de groep: niet meer in members", async () => {
    const t = newT();
    const { w, service, clusterId } = await parityWorld(t);
    await consent(t, "carol", false);
    await settle(t, service);
    let ids = (await membersOf(t, "bob", w.groups.club, clusterId)).members.map((m) => m.userId);
    expect(ids).not.toContain(w.users.carol);
    expect(ids).not.toContain(w.users.frank); // nooit toestemming gegeven
    await as.bob(t).mutation(api.groups.removeMember, { groupId: w.groups.club, userId: w.users.alice });
    await settle(t, service);
    ids = (await membersOf(t, "bob", w.groups.club, clusterId)).members.map((m) => m.userId);
    expect(ids).not.toContain(w.users.alice);
    expect(ids).toEqual([w.users.bob]);
  });

  it("een lid dat later lid wordt en toestemming geeft, staat erin", async () => {
    const t = newT();
    const { w, clusterId } = await parityWorld(t);
    await seedMember(t, { groupId: w.groups.club, userId: w.users.erin });
    const ids = (await membersOf(t, "bob", w.groups.club, clusterId)).members.map((m) => m.userId);
    expect(ids).toContain(w.users.erin);
  });
});

// --- invariant 5 ------------------------------------------------------------------------
//
// convex-test telt geen reads per functie naar buiten. Daarom loopt de echte
// handler hier met een recorder om `ctx.db` (zoals in
// tests/http/uploadReservationReads.test.ts): per query de tabel, de index, of
// er een `.filter` op zat, en hoeveel documenten hij gaf; per `get` één
// document. Een query zonder index of met `.filter` leest in Convex meer dan
// hij geeft; die zijn hier daarom niet toegestaan, zodat "gegeven" gelijk is
// aan "gelezen".

type Read = { table: string; index: string | null; filtered: boolean; docs: number };
type AnyDb = Record<string | symbol, unknown>;

const TERMINALS = new Set(["collect", "take", "first", "unique", "paginate"]);

function countOf(key: string, out: unknown): number {
  if (key === "paginate") return ((out as { page: unknown[] }).page ?? []).length;
  if (Array.isArray(out)) return out.length;
  return out === null || out === undefined ? 0 : 1;
}

function recordingDb(db: AnyDb, reads: Read[], tables: string[]): AnyDb {
  const wrap = (builder: object, state: Omit<Read, "docs">): object =>
    new Proxy(builder, {
      get(target, prop, receiver) {
        const real = Reflect.get(target, prop, receiver);
        if (prop === Symbol.asyncIterator) {
          return () => {
            const it = (real as () => AsyncIterator<unknown>).call(target);
            const read: Read = { ...state, docs: 0 };
            reads.push(read);
            return {
              next: async () => {
                const step = await it.next();
                if (!step.done) read.docs += 1;
                return step;
              },
            };
          };
        }
        if (typeof real !== "function") return real;
        return (...args: unknown[]) => {
          const key = String(prop);
          const call = () => (real as (...a: unknown[]) => unknown).apply(target, args);
          if (key === "withIndex") return wrap(call() as object, { ...state, index: String(args[0]) });
          if (key === "filter") return wrap(call() as object, { ...state, filtered: true });
          if (TERMINALS.has(key)) {
            return (call() as Promise<unknown>).then((out) => {
              reads.push({ ...state, docs: countOf(key, out) });
              return out;
            });
          }
          const out = call();
          return out && typeof out === "object" && !(out instanceof Promise) ? wrap(out, state) : out;
        };
      },
    });

  return new Proxy(db, {
    get(target, prop, receiver) {
      const real = Reflect.get(target, prop, receiver);
      if (prop === "query") {
        return (table: string) =>
          wrap((real as (t: string) => object).call(target, table), { table, index: null, filtered: false });
      }
      if (prop === "get") {
        return async (...args: unknown[]) => {
          const out = await (real as (...a: unknown[]) => Promise<unknown>).apply(target, args);
          const table =
            args.length >= 2
              ? String(args[0])
              : (tables.find((tb) => (db.normalizeId as (t: string, id: unknown) => unknown).call(db, tb, args[0])) ??
                "?");
          reads.push({ table, index: "_id", filtered: false, docs: out === null ? 0 : 1 });
          return out;
        };
      }
      return typeof real === "function" ? (real as (...a: unknown[]) => unknown).bind(target) : real;
    },
  });
}

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;

function handlerOf(name: string): Handler {
  const fn = (facesModule as unknown as Record<string, { _handler?: Handler } | undefined>)[name];
  expect(fn?._handler, `faces.${name} bestaat`).toBeTypeOf("function");
  return fn!._handler!;
}

/** Laat de echte handler lopen als `who`, met de recorder; geeft de reads. */
async function measure(t: T, who: Who, name: string, args: unknown): Promise<Read[]> {
  const handler = handlerOf(name);
  const tables = allTables();
  return await as[who](t).run(async (ctx) => {
    const reads: Read[] = [];
    const c = ctx as unknown as Record<string, unknown>;
    await handler({ ...c, db: recordingDb(c.db as AnyDb, reads, tables) }, args);
    return reads;
  });
}

const total = (reads: Read[]) => reads.reduce((n, r) => n + r.docs, 0);

function perTable(reads: Read[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of reads) out[r.table] = (out[r.table] ?? 0) + r.docs;
  return out;
}

/** 20 extra foto's in de club, elk met een eigen onbekende: de groep groeit, het groepje niet. */
async function growGroup(t: T, w: World, service: FakeService): Promise<void> {
  for (let i = 0; i < 20; i++) {
    const p = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    service.set(p.photoId, [face(LEFT, person(100 + i)), face(RIGHT, person(50 + (i % 5)))]);
  }
  await settle(t, service);
}

describe("invariant 5: licht", () => {
  // WP56 invariant 5: `faces.clusters` is weg; de recorder wordt nu getoetst
  // met `status` (intern), dat de hele tabellen leest.
  it("de recorder werkt: status (alle foto's en gezichten) leest meer als de groep groeit", async () => {
    const t = newT();
    const { w, service } = await parityWorld(t);
    const small = await measure(t, "bob", "status", {});
    await growGroup(t, w, service);
    const big = await measure(t, "bob", "status", {});
    expect(total(big)).toBeGreaterThan(total(small));
    expect(small.some((r) => r.table === "faces" && r.docs > 0)).toBe(true);
  });

  it("clusterMembers leest evenveel als de groep groeit en het groepje gelijk blijft", async () => {
    const t = newT();
    const { w, service, clusterId } = await parityWorld(t);
    const args = { groupId: w.groups.club, clusterId };
    const small = await measure(t, "bob", "clusterMembers", args);
    await growGroup(t, w, service);
    expect(await photosInCluster(t, "bob", w.groups.club, clusterId)).toBe(6);
    const big = await measure(t, "bob", "clusterMembers", args);
    expect(perTable(big)).toEqual(perTable(small));
    expect(total(big)).toBe(total(small));
  });

  it("nooit kenmerken, geen query zonder index of met .filter, faces alleen per groepje of per foto", async () => {
    const t = newT();
    const { w, clusterId } = await parityWorld(t);
    const reads = await measure(t, "bob", "clusterMembers", { groupId: w.groups.club, clusterId });
    expect(reads.filter((r) => r.table === "faceEmbeddings")).toEqual([]);
    expect(reads.filter((r) => r.table !== "?" && r.index === null)).toEqual([]);
    expect(reads.filter((r) => r.filtered)).toEqual([]);
    expect(reads.filter((r) => r.table === "?")).toEqual([]);
    const faceIndexes = new Set(reads.filter((r) => r.table === "faces" && r.index !== "_id").map((r) => r.index));
    for (const index of faceIndexes) expect(["by_cluster", "by_photo"]).toContain(index);
  });
});
