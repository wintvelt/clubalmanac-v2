import { describe, expect, it } from "vitest";
import { ConvexError } from "convex/values";
import { api } from "../../convex/_generated/api";
import {
  as,
  caught,
  consent,
  expectCode,
  face,
  facesApi,
  FakeService,
  inClub,
  inOther,
  LEFT,
  newT,
  numberArrays,
  onPhoto,
  peopleOn,
  person,
  photosOf,
  RIGHT,
  sameAs,
  seedPhoto,
  seedWorld,
  settle,
  useFacesEnv,
  whoAt,
  withReference,
  type T,
  type World,
} from "./_faces";
import { seedMember } from "../_helpers/membership";
import { registerUser, withUser } from "../_helpers/auth";

// WP43 §A8 (lezen), §A16; invariant 12 en 14.
//   Een filter op een naam geeft alleen foto's waar de vrager nu toegang toe
//   heeft. Een naam of een gezicht verraadt niets over een groep waar de
//   vrager geen lid van is: alleen leden met toestemming die de vrager zelf is
//   of met wie hij nu een groep deelt (A-invariant 9).
//   Kenmerken verlaten de backend nooit naar de app.

useFacesEnv();

/**
 * carol (club) en een foto P die in de club én in Ander staat, met carol erop
 * (door haarzelf). erin zit alleen in Ander.
 */
async function sharedPhoto(t: T, w: World) {
  const service = new FakeService();
  await consent(t, "carol");
  const { photoId } = await seedPhoto(t, w.users.alice, { albums: [...inClub(w), ...inOther(w)] });
  service.set(photoId, [face(LEFT, person(7)), face(RIGHT, person(8))]);
  await settle(t, service);
  const view = await onPhoto(t, "carol", photoId);
  const faceId = view.faces.find((f) => f.box.x === LEFT.x)!._id;
  await as.carol(t).mutation(facesApi.assign, { photoId, userId: w.users.carol, faceId });
  await settle(t, service);
  return { photoId, service };
}

describe("invariant 14: niets over een groep waar de vrager geen lid van is", () => {
  it("wie geen groep met het lid deelt, ziet het lid niet, ook niet op een foto die hij wel mag zien", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const { photoId } = await sharedPhoto(t, w);
    // erin mag de foto zien (via Ander), maar deelt geen groep met carol.
    expect(await photosOf(t, "erin", w.users.carol)).toEqual([]);
    expect(await peopleOn(t, "erin", photoId)).toEqual([]);
    expect(await whoAt(t, "erin", photoId, LEFT)).toBeNull();
    // Een groepsgenoot ziet het wel.
    expect(await photosOf(t, "bob", w.users.carol)).toEqual([photoId]);
    expect(await whoAt(t, "bob", photoId, LEFT)).toBe(w.users.carol);
  });

  it("alleen foto's waar de vrager nu toegang toe heeft", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await withReference(t, w, service, "carol", 7);
    await seedMember(t, { groupId: w.groups.other, userId: w.users.carol });
    const inOtherOnly = await seedPhoto(t, w.users.dave, { albums: inOther(w) });
    service.set(inOtherOnly.photoId, [face(LEFT, sameAs(7))]);
    await settle(t, service);
    // carol en bob delen de club; de foto staat alleen in Ander.
    expect(await photosOf(t, "carol", w.users.carol)).toContain(inOtherOnly.photoId);
    expect(await photosOf(t, "bob", w.users.carol)).not.toContain(inOtherOnly.photoId);
    expect(await photosOf(t, "dave", w.users.carol)).toEqual([inOtherOnly.photoId]);
  });

  it("toegang kwijt: uit de groep gaan haalt de foto's uit de lijst", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const { photoId } = await sharedPhoto(t, w);
    expect(await photosOf(t, "bob", w.users.carol)).toEqual([photoId]);
    await t.run(async (ctx) => {
      const all = await ctx.db.query("memberships").collect();
      const m = all.find((x) => x.userId === w.users.carol && x.groupId === w.groups.club);
      await ctx.db.delete(m!._id);
    });
    // bob deelt geen groep meer met carol.
    expect(await photosOf(t, "bob", w.users.carol)).toEqual([]);
    expect(await peopleOn(t, "bob", photoId)).toEqual([]);
  });

  it("onbekend lid, lid zonder toestemming, lid zonder gedeelde groep: allemaal []", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await sharedPhoto(t, w);
    const ghost = await t.run(async (ctx) => {
      const id = await ctx.db.insert("users", {
        subject: "user_ghost",
        email: "ghost@x.com",
        photoCount: 0,
        photoLimit: 10,
        createdAt: 0,
      });
      await ctx.db.delete(id);
      return id;
    });
    expect(await photosOf(t, "bob", ghost)).toEqual([]);
    expect(await photosOf(t, "bob", w.users.frank)).toEqual([]); // geen toestemming
    expect(await photosOf(t, "erin", w.users.carol)).toEqual([]); // geen gedeelde groep
    expect(await photosOf(t, "wm", w.users.carol)).toEqual([]); // webmaster, nergens lid
  });

  it("onPhoto: geen toegang, gewiste foto en onbekende foto geven dezelfde NOT_MEMBER", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const { photoId } = await sharedPhoto(t, w);
    const gone = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    await as.alice(t).mutation(api.photos.remove, { photoId: gone.photoId });
    await registerUser(t, "user_x", "x@x.com", "X");
    const a = await caught(withUser(t, "user_x").query(facesApi.onPhoto, { photoId }));
    const b = await caught(as.alice(t).query(facesApi.onPhoto, { photoId: gone.photoId }));
    const c = await caught(as.wm(t).query(facesApi.onPhoto, { photoId }));
    for (const e of [a, b, c]) {
      expect(e).toBeInstanceOf(ConvexError);
      expect((e as ConvexError<{ code: string }>).data).toEqual({ code: "NOT_MEMBER" });
    }
  });

  it("uitgelogd: geen gegevens", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const { photoId } = await sharedPhoto(t, w);
    await expect(t.query(facesApi.onPhoto, { photoId })).rejects.toThrow();
    const list = await t.query(facesApi.photosOf, { userId: w.users.carol }).catch(() => []);
    expect(list).toEqual([]);
  });
});

describe("de vorm (WP23)", () => {
  it("onPhoto: precies scanned, faces (_id, box, userId) en people (_id, name)", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const { photoId } = await sharedPhoto(t, w);
    const view = await onPhoto(t, "bob", photoId);
    expect(Object.keys(view).sort()).toEqual(["faces", "people", "scanned"]);
    for (const f of view.faces) {
      expect(Object.keys(f).sort()).toEqual(["_id", "box", "userId"]);
      expect(Object.keys(f.box).sort()).toEqual(["h", "w", "x", "y"]);
    }
    expect(view.people).toEqual([{ _id: w.users.carol, name: "Carol" }]);
  });

  it("een foto die nog niet verwerkt is: scanned false, geen gezichten; een beslissing met de hand staat er wel", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await consent(t, "carol");
    const { photoId } = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    expect(await onPhoto(t, "bob", photoId)).toEqual({ scanned: false, faces: [], people: [] });
    await as.carol(t).mutation(facesApi.assign, { photoId, userId: w.users.carol });
    expect(await onPhoto(t, "bob", photoId)).toEqual({
      scanned: false,
      faces: [],
      people: [{ _id: w.users.carol, name: "Carol" }],
    });
  });

  it("invariant 12: geen kenmerken in een publiek antwoord", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const { photoId } = await sharedPhoto(t, w);
    const answers = [
      await onPhoto(t, "bob", photoId),
      await photosOf(t, "bob", w.users.carol),
      await as.bob(t).query(facesApi.consentingMembers, { groupId: w.groups.club }),
      await as.alice(t).query(api.photos.getById, { photoId }),
      await as.alice(t).query(api.photos.getWithOwner, { photoId }),
    ];
    for (const a of answers) expect(numberArrays(a)).toEqual([]);
  });

  it("photosOf: nieuwste eerst, op takenAt, anders createdAt", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await consent(t, "carol");
    const old = await seedPhoto(t, w.users.alice, { albums: inClub(w), takenAt: Date.UTC(2010, 0, 1) });
    const mid = await seedPhoto(t, w.users.alice, { albums: inClub(w), createdAt: Date.UTC(2015, 0, 1) });
    const recent = await seedPhoto(t, w.users.alice, { albums: inClub(w), takenAt: Date.UTC(2020, 0, 1) });
    for (const p of [mid, old, recent]) {
      await as.carol(t).mutation(facesApi.assign, { photoId: p.photoId, userId: w.users.carol });
    }
    expect(await photosOf(t, "bob", w.users.carol)).toEqual([recent.photoId, mid.photoId, old.photoId]);
  });
});

describe("consentingMembers", () => {
  it("de leden van de groep met toestemming, als _id en name", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await consent(t, "carol");
    await consent(t, "alice");
    await consent(t, "erin"); // andere groep
    const list = await as.bob(t).query(facesApi.consentingMembers, { groupId: w.groups.club });
    expect(list.map((m) => m._id).sort()).toEqual([w.users.alice, w.users.carol].sort());
    for (const m of list) expect(Object.keys(m).every((k) => k === "_id" || k === "name")).toBe(true);
  });

  it("geen lid van de groep: NOT_MEMBER", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await expectCode(as.erin(t).query(facesApi.consentingMembers, { groupId: w.groups.club }), "NOT_MEMBER");
    await expectCode(as.wm(t).query(facesApi.consentingMembers, { groupId: w.groups.club }), "NOT_MEMBER");
  });

  it("toestemming uit: meteen uit de lijst", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await consent(t, "carol");
    await consent(t, "carol", false);
    expect(await as.bob(t).query(facesApi.consentingMembers, { groupId: w.groups.club })).toEqual([]);
  });
});
