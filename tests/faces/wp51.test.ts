import { describe, expect, it } from "vitest";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { seedMember } from "../_helpers/membership";
import * as facesModule from "../../convex/faces";
import {
  as,
  clustersOf,
  consent,
  face,
  facesApi,
  FakeService,
  groupsFaces,
  inClub,
  inOther,
  LEFT,
  newT,
  numberArrays,
  person,
  seedPhoto,
  seedWorld,
  settle,
  useFacesEnv,
  type R,
  type T,
  type Who,
  type World,
} from "./_faces";

// WP51 — gezichten-reads voor de schermen van WP50.
// Spec: docs/work-packages/WP51-gezichten-reads.md §A1–A4.
//   Invariant 1: photosOf met een optionele groep; zonder groep het gedrag van nu.
//   Invariant 2: per foto de foto-vorm van het raster plus de eigenaar, nieuwste eerst.
//   Invariant 3: clusters per gezicht met de stand (leeg is 1) en hasFormats.
//   Invariant 4: een groep van een ander, een groep met de schakelaar uit en een
//                groep die weg is geven hetzelfde: [].
//   Invariant 5: geen kenmerken of interne velden; vaste vormen.
//   Invariant 6: de vorm van photosOf verandert (ids → objecten), met een
//                optioneel argument.

useFacesEnv();

const PHOTO_KEYS = ["_id", "ownerId", "width", "height", "takenAt", "locationLabel", "exifOrientation", "createdAt", "hasFormats", "video"];
const OWNER_KEYS = ["_id", "name", "profileOrientation", "profileHasFormats", "profileVersion"];

async function list(t: T, who: Who, userId: Id<"users">, groupId?: Id<"groups">) {
  return await as[who](t).query(facesApi.photosOf, groupId ? { userId, groupId } : { userId });
}
const ids = (items: { photo: R }[]) => items.map((x) => x.photo._id as string);

/**
 * carol (club en Ander, met toestemming) staat met de hand op drie foto's:
 * A alleen in de club, B alleen in Ander, C in beide. alice zit ook in Ander.
 */
async function carolOnThree(t: T, w: World) {
  await seedMember(t, { groupId: w.groups.other, userId: w.users.carol });
  await seedMember(t, { groupId: w.groups.other, userId: w.users.alice });
  await consent(t, "carol");
  const a = await seedPhoto(t, w.users.alice, { albums: inClub(w), takenAt: Date.UTC(2020, 0, 1) });
  const b = await seedPhoto(t, w.users.alice, { albums: inOther(w), takenAt: Date.UTC(2021, 0, 1) });
  const c = await seedPhoto(t, w.users.alice, { albums: [...inClub(w), ...inOther(w)], takenAt: Date.UTC(2022, 0, 1) });
  for (const p of [a, b, c]) await as.carol(t).mutation(facesApi.assign, { photoId: p.photoId, userId: w.users.carol });
  return { a: a.photoId, b: b.photoId, c: c.photoId };
}

describe("invariant 1 en 4: photosOf met een groep", () => {
  it("zonder groep: alle foto's die de vrager mag zien, nieuwste eerst", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const { a, b, c } = await carolOnThree(t, w);
    expect(ids(await list(t, "alice", w.users.carol))).toEqual([c, b, a]);
    expect(ids(await list(t, "bob", w.users.carol))).toEqual([c, a]);
  });

  it("met een groep: alleen foto's in een album van die groep", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const { a, b, c } = await carolOnThree(t, w);
    expect(ids(await list(t, "alice", w.users.carol, w.groups.club))).toEqual([c, a]);
    expect(ids(await list(t, "alice", w.users.carol, w.groups.other))).toEqual([c, b]);
  });

  it("een groep van een ander, een groep met de schakelaar uit en een groep die weg is: allemaal []", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await carolOnThree(t, w);
    // bob is geen lid van Ander.
    const foreign = await list(t, "bob", w.users.carol, w.groups.other);
    // Een groep die niet meer bestaat.
    const gone = await t.run(async (ctx) => {
      const id = await ctx.db.insert("groups", { name: "Weg", createdBy: w.users.bob, createdAt: Date.now() });
      await ctx.db.delete(id);
      return id;
    });
    const missing = await list(t, "bob", w.users.carol, gone);
    // Ander met de schakelaar uit, voor alice die er wel lid van is.
    await as.dave(t).mutation(groupsFaces.setFaceRecognition, { groupId: w.groups.other, on: false });
    const off = await list(t, "alice", w.users.carol, w.groups.other);
    expect(foreign).toEqual([]);
    expect(missing).toEqual([]);
    expect(off).toEqual([]);
  });

  it("de schakelaar uit in Ander: zonder groep alleen nog de foto's via de club", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const { a, c } = await carolOnThree(t, w);
    await as.dave(t).mutation(groupsFaces.setFaceRecognition, { groupId: w.groups.other, on: false });
    expect(ids(await list(t, "alice", w.users.carol))).toEqual([c, a]);
  });

  it("een lid zonder toestemming of zonder gedeelde groep: [] ook met een groep", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await carolOnThree(t, w);
    expect(await list(t, "alice", w.users.frank, w.groups.club)).toEqual([]);
    await consent(t, "carol", false);
    expect(await list(t, "alice", w.users.carol, w.groups.club)).toEqual([]);
  });
});

describe("invariant 2 en 5: de foto-vorm van het raster", () => {
  it("per foto precies de foto-vorm en de eigenaar, zoals albums.listPhotos", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const { c } = await carolOnThree(t, w);
    const items = await list(t, "alice", w.users.carol, w.groups.club);
    const item = items.find((x) => x.photo._id === c)!;
    expect(Object.keys(item).sort()).toEqual(["owner", "photo"]);
    for (const k of Object.keys(item.photo)) expect(PHOTO_KEYS, `veld ${k}`).toContain(k);
    expect(item.photo.hasFormats).toBe(true);
    expect(item.photo.ownerId).toBe(w.users.alice);
    for (const k of Object.keys(item.owner!)) expect(OWNER_KEYS, `veld ${k}`).toContain(k);
    expect(item.owner!._id).toBe(w.users.alice);
    expect(item.owner!.name).toBe("Alice");
    // Zelfde foto-vorm als het album-raster.
    const album = await as.alice(t).query(api.albums.listPhotos, { albumId: w.albums.club });
    const tile = album.find((e) => e.photo?._id === c)!;
    expect(item.photo).toEqual(tile.photo);
    expect(item.owner).toEqual(tile.owner);
  });

  it("een filmpje in het raster: video met alleen de duur", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await consent(t, "carol");
    const v = await seedPhoto(t, w.users.alice, { albums: inClub(w), video: true });
    await as.carol(t).mutation(facesApi.assign, { photoId: v.photoId, userId: w.users.carol });
    const items = await list(t, "bob", w.users.carol, w.groups.club);
    expect(items).toHaveLength(1);
    expect(items[0]!.photo.video).toEqual({ durationMs: 4000 });
  });

  it("geen kenmerken, geen interne velden", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await carolOnThree(t, w);
    const items = await list(t, "alice", w.users.carol);
    const text = JSON.stringify(items);
    for (const k of ["storageId", "formats", "ref", "refScope", "neverRef", "cluster", "embedding", "score", "how"]) {
      expect(text, k).not.toContain(`"${k}"`);
    }
    expect(numberArrays(items)).toEqual([]);
  });
});

describe("invariant 3: clusters met stand en formaten", () => {
  it("per gezicht exifOrientation (leeg is 1) en hasFormats", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    const plain = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    const turned = await seedPhoto(t, w.users.alice, { albums: inClub(w), orientation: 6 });
    service.set(plain.photoId, [face(LEFT, person(90))]).set(turned.photoId, [face(LEFT, person(91))]);
    await settle(t, service);
    const faces = (await clustersOf(t, "bob", w.groups.club)).flatMap((c) => c.faces);
    const byPhoto = new Map(faces.map((f) => [f.photoId as string, f]));
    expect(byPhoto.get(plain.photoId)).toMatchObject({ exifOrientation: 1, hasFormats: true });
    expect(byPhoto.get(turned.photoId)).toMatchObject({ exifOrientation: 6, hasFormats: true });
  });

  it("formaten weg uit storage: hasFormats false", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    const p = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    service.set(p.photoId, [face(LEFT, person(90))]);
    await settle(t, service);
    await t.run(async (ctx) => {
      const photo = await ctx.db.get(p.photoId);
      await ctx.storage.delete(photo!.formats!.groot);
    });
    const [f] = (await clustersOf(t, "bob", w.groups.club)).flatMap((c) => c.faces);
    expect(f!.hasFormats).toBe(false);
  });

  it("geen kenmerken of interne velden per gezicht", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    const p = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    service.set(p.photoId, [face(LEFT, person(90))]);
    await settle(t, service);
    const clusters = await clustersOf(t, "bob", w.groups.club);
    expect(numberArrays(clusters)).toEqual([]);
    for (const f of clusters.flatMap((c) => c.faces)) {
      expect(Object.keys(f).sort()).toEqual(["_id", "box", "exifOrientation", "hasFormats", "photoId"]);
    }
  });
});

describe("invariant 6: de argumenten", () => {
  type ArgsJson = { value?: Record<string, { fieldType: { type: string; tableName?: string }; optional: boolean }> };
  it("photosOf neemt { userId, groupId? }", () => {
    const fn = (facesModule as unknown as Record<string, { exportArgs?: () => string }>).photosOf;
    const args = JSON.parse(fn!.exportArgs!()) as ArgsJson;
    expect(Object.keys(args.value ?? {}).sort()).toEqual(["groupId", "userId"]);
    expect(args.value!.groupId!.fieldType).toEqual({ type: "id", tableName: "groups" });
    expect(args.value!.groupId!.optional).toBe(true);
    expect(args.value!.userId!.optional).toBe(false);
  });
});
