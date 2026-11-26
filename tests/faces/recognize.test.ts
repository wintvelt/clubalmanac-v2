import { describe, expect, it } from "vitest";
import { api } from "../../convex/_generated/api";
import { seedMember } from "../_helpers/membership";
import {
  consent,
  facesInternal,
  face,
  faceAt,
  facesApi,
  as,
  FakeService,
  inClub,
  inOther,
  LEFT,
  MIDDLE,
  newT,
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
} from "./_faces";

// WP43 §A4: automatisch toewijzen, in Convex.
//   Besluit 5: alleen leden met toestemming worden herkend, niet-leden nooit.
//   A4.1, A-invariant 8: referenties zijn gezichten die met de hand zijn
//   aangewezen; een automatisch gevonden gezicht wordt nooit een referentie.
//   A4.2, A-invariant 7: per foto een lid hooguit één keer, het beste gezicht.
//   A4.3 (A-keuze 6): alle leden met toestemming doen mee.
//   A4.4: een nieuwe referentie geldt ook voor eerdere foto's.
//   De kenmerken in deze tests: zelfde persoon cosinus ≈ 0,995, anders 0.

useFacesEnv();

describe("automatisch toewijzen", () => {
  it("een nieuwe foto met het gezicht van een lid met een referentie: het lid staat erop", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    const ref = await withReference(t, w, service, "carol", 7);
    const { photoId } = await seedPhoto(t, w.users.bob, { albums: inClub(w) });
    service.set(photoId, [face(LEFT, sameAs(7)), face(RIGHT, person(40))]);
    await settle(t, service);
    expect(await whoAt(t, "bob", photoId, LEFT)).toBe(w.users.carol);
    expect(await whoAt(t, "bob", photoId, RIGHT)).toBeNull();
    expect((await photosOf(t, "alice", w.users.carol)).sort()).toEqual([ref, photoId].sort());
  });

  it("een gezicht dat op niemand lijkt, krijgt niemand", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await withReference(t, w, service, "carol", 7);
    const { photoId } = await seedPhoto(t, w.users.bob, { albums: inClub(w) });
    service.set(photoId, [face(LEFT, person(50))]);
    await settle(t, service);
    expect(await peopleOn(t, "bob", photoId)).toEqual([]);
  });

  it("zonder referentie geen herkenning, ook niet met toestemming", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await consent(t, "carol");
    const a = await seedPhoto(t, w.users.bob, { albums: inClub(w) });
    const b = await seedPhoto(t, w.users.bob, { albums: inClub(w) });
    service.set(a.photoId, [face(LEFT, person(7))]).set(b.photoId, [face(LEFT, sameAs(7))]);
    await settle(t, service);
    expect(await photosOf(t, "bob", w.users.carol)).toEqual([]);
  });

  it("twee leden op één foto: allebei", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await withReference(t, w, service, "carol", 7);
    await withReference(t, w, service, "alice", 8);
    const { photoId } = await seedPhoto(t, w.users.bob, { albums: inClub(w) });
    service.set(photoId, [face(LEFT, sameAs(7)), face(RIGHT, sameAs(8))]);
    await settle(t, service);
    expect(await whoAt(t, "bob", photoId, LEFT)).toBe(w.users.carol);
    expect(await whoAt(t, "bob", photoId, RIGHT)).toBe(w.users.alice);
    expect(await peopleOn(t, "bob", photoId)).toEqual([w.users.alice, w.users.carol].sort());
  });

  it("A-invariant 7: twee gezichten die op hetzelfde lid lijken, het lid één keer, op het beste gezicht", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await withReference(t, w, service, "carol", 7);
    const { photoId } = await seedPhoto(t, w.users.bob, { albums: inClub(w) });
    // LEFT lijkt het meest (≈ 1), MIDDLE iets minder (≈ 0,995).
    service.set(photoId, [face(MIDDLE, sameAs(7)), face(LEFT, person(7))]);
    await settle(t, service);
    expect(await whoAt(t, "bob", photoId, LEFT)).toBe(w.users.carol);
    expect(await whoAt(t, "bob", photoId, MIDDLE)).toBeNull();
    expect(await photosOf(t, "bob", w.users.carol)).toHaveLength(2); // de referentie en deze
  });

});

describe("besluit 13: de kring is de eigen groepen", () => {
  it("geen herkenning op een foto die alleen in een groep staat waar het lid geen lid van is", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await withReference(t, w, service, "carol", 7);
    // dave en erin (Ander) zien de foto; carol is geen lid van Ander.
    await seedMember(t, { groupId: w.groups.other, userId: w.users.frank });
    const { photoId } = await seedPhoto(t, w.users.dave, { albums: inOther(w) });
    service.set(photoId, [face(LEFT, sameAs(7))]);
    await settle(t, service);
    // frank deelt de club met carol en mag de foto zien (via Ander): toch niets.
    expect(await whoAt(t, "frank", photoId, LEFT)).toBeNull();
    expect(await photosOf(t, "frank", w.users.carol)).not.toContain(photoId);
    expect(JSON.stringify(await t.query(facesInternal.inspect, { userId: w.users.carol }))).not.toContain(photoId);
  });

  it("komt de foto in een album van haar groep, dan wel", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await withReference(t, w, service, "carol", 7);
    await seedMember(t, { groupId: w.groups.other, userId: w.users.alice });
    const { photoId } = await seedPhoto(t, w.users.alice, { albums: inOther(w) });
    service.set(photoId, [face(LEFT, sameAs(7))]);
    await settle(t, service);
    expect(await whoAt(t, "alice", photoId, LEFT)).toBeNull();
    await as.alice(t).mutation(api.albums.addPhoto, { albumId: w.albums.club, photoId });
    await settle(t, service);
    expect(await whoAt(t, "bob", photoId, LEFT)).toBe(w.users.carol);
  });

  it("wordt het lid lid van die groep, dan ook", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await withReference(t, w, service, "carol", 7);
    const { photoId } = await seedPhoto(t, w.users.dave, { albums: inOther(w) });
    service.set(photoId, [face(LEFT, sameAs(7))]);
    await settle(t, service);
    // Een uitnodiging aanvaarden is het gewone pad; hier via de mutation.
    const inviteId = await t.run(async (ctx) =>
      ctx.db.insert("invites", {
        email: "carol@x.com",
        invitedBy: w.users.dave,
        groupId: w.groups.other,
        role: "member",
        token: "t-carol",
        status: "pending",
        expiresAt: Date.now() + 7 * 24 * 3600 * 1000,
        createdAt: Date.now(),
      }),
    );
    await as.carol(t).mutation(api.invites.accept, { inviteId });
    await settle(t, service);
    expect(await whoAt(t, "dave", photoId, LEFT)).toBe(w.users.carol);
  });

  it("gaat het lid uit de groep, dan telt de automatische toewijzing niet meer", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await withReference(t, w, service, "carol", 7);
    await seedMember(t, { groupId: w.groups.other, userId: w.users.carol });
    const { photoId } = await seedPhoto(t, w.users.bob, { albums: inClub(w) });
    service.set(photoId, [face(LEFT, sameAs(7))]);
    await settle(t, service);
    expect(JSON.stringify(await t.query(facesInternal.inspect, { userId: w.users.carol }))).toContain(photoId);
    await as.carol(t).mutation(api.groups.removeMember, { groupId: w.groups.club, userId: w.users.carol });
    await settle(t, service);
    expect(JSON.stringify(await t.query(facesInternal.inspect, { userId: w.users.carol }))).not.toContain(photoId);
  });
});

describe("A-invariant 8: referenties", () => {
  it("een automatisch gevonden gezicht is geen referentie", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    // Steunde een automatisch gevonden gezicht als referentie, dan hield het
    // zichzelf in stand. Haalt carol haar enige referentie weg, dan moet ook
    // de automatische toewijzing gaan (A4.4: vervallen referentie).
    const ref = await withReference(t, w, service, "carol", 7);
    const auto = await seedPhoto(t, w.users.bob, { albums: inClub(w) });
    service.set(auto.photoId, [face(LEFT, sameAs(7))]);
    await settle(t, service);
    expect(await whoAt(t, "bob", auto.photoId, LEFT)).toBe(w.users.carol);
    // carol haalt de referentie weg (de foto was toch niet van haar).
    await as.carol(t).mutation(facesApi.unassign, { photoId: ref, userId: w.users.carol });
    await settle(t, service);
    // Zonder referentie geen herkenning meer, ook niet via het automatische gezicht.
    expect(await whoAt(t, "bob", auto.photoId, LEFT)).toBeNull();
    expect(await photosOf(t, "bob", w.users.carol)).toEqual([]);
  });

  it("A4.4: een nieuwe referentie geldt ook voor foto's die al verwerkt waren", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await consent(t, "carol");
    const earlier = await seedPhoto(t, w.users.bob, { albums: inClub(w) });
    const own = await seedPhoto(t, w.users.carol, { albums: inClub(w) });
    service.set(earlier.photoId, [face(LEFT, sameAs(7))]).set(own.photoId, [face(RIGHT, person(7))]);
    await settle(t, service);
    expect(await photosOf(t, "bob", w.users.carol)).toEqual([]);
    const faceId = await faceAt(t, "carol", own.photoId, RIGHT);
    await as.carol(t).mutation(facesApi.assign, { photoId: own.photoId, userId: w.users.carol, faceId });
    await settle(t, service);
    expect(await whoAt(t, "bob", earlier.photoId, LEFT)).toBe(w.users.carol);
  });

  it("een referentie van de oprichter werkt ook", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await consent(t, "carol");
    const own = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    const later = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    service.set(own.photoId, [face(LEFT, person(7))]).set(later.photoId, [face(MIDDLE, sameAs(7))]);
    await settle(t, service);
    const faceId = await faceAt(t, "bob", own.photoId, LEFT);
    await as.bob(t).mutation(facesApi.assign, { photoId: own.photoId, userId: w.users.carol, faceId });
    await settle(t, service);
    expect(await whoAt(t, "alice", later.photoId, MIDDLE)).toBe(w.users.carol);
  });
});

describe("besluit 5: niet-leden nooit", () => {
  it("een gezicht dat niemand aanwees, wordt nergens aan iemand gekoppeld, hoe vaak het ook voorkomt", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await withReference(t, w, service, "carol", 7);
    const photos = [];
    for (let i = 0; i < 4; i++) {
      const p = await seedPhoto(t, w.users.bob, { albums: inClub(w) });
      service.set(p.photoId, [face(LEFT, sameAs(90))]);
      photos.push(p.photoId);
    }
    await settle(t, service);
    for (const p of photos) expect(await peopleOn(t, "bob", p)).toEqual([]);
  });
});
