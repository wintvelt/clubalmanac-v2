import { describe, expect, it } from "vitest";
import {
  as,
  claimOk,
  consent,
  finish,
  MODEL,
  resultOk,
  startRunOk,
  expectCode,
  face,
  facesApi,
  FakeService,
  faceAt,
  inClub,
  LEFT,
  newT,
  onPhoto,
  peopleOn,
  person,
  photosOf,
  refsTo,
  RIGHT,
  sameAs,
  seedPhoto,
  seedWorld,
  settle,
  storedVectors,
  useFacesEnv,
  whoAt,
  withReference,
  wp43Tables,
} from "./_faces";

// WP43 besluit 5, 6; invariant 13, 15; §A8 en §A10 (FC1).
//   Toestemming staat standaard uit. Alleen het lid zelf zet hem aan of uit.
//   Zonder toestemming wordt een lid niet herkend en kan niemand foto's aan
//   hem toewijzen. Uit: meteen weg, zijn kenmerken en al zijn toewijzingen,
//   ook die met de hand. Weer aan: hij begint zonder referenties.

useFacesEnv();

describe("toestemming: standaard uit, alleen het lid zelf", () => {
  it("standaard uit", async () => {
    const t = newT();
    await seedWorld(t);
    expect(await as.alice(t).query(facesApi.myConsent, {})).toBe(false);
  });

  it("het lid zet hem aan en weer uit", async () => {
    const t = newT();
    await seedWorld(t);
    await consent(t, "alice", true);
    expect(await as.alice(t).query(facesApi.myConsent, {})).toBe(true);
    expect(await as.bob(t).query(facesApi.myConsent, {})).toBe(false);
    await consent(t, "alice", false);
    expect(await as.alice(t).query(facesApi.myConsent, {})).toBe(false);
  });

  it("twee keer aan of twee keer uit doet niets extra", async () => {
    const t = newT();
    await seedWorld(t);
    await consent(t, "alice", true);
    await consent(t, "alice", true);
    expect(await as.alice(t).query(facesApi.myConsent, {})).toBe(true);
    await consent(t, "alice", false);
    await consent(t, "alice", false);
    expect(await as.alice(t).query(facesApi.myConsent, {})).toBe(false);
  });

  it("er is geen argument om het voor een ander lid te doen", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await expect(
      as.bob(t).mutation(facesApi.setConsent, { on: true, userId: w.users.alice } as unknown as { on: boolean }),
    ).rejects.toThrow();
    expect(await as.alice(t).query(facesApi.myConsent, {})).toBe(false);
  });

  it("uitgelogd: geen toestemming te zetten", async () => {
    const t = newT();
    await seedWorld(t);
    await expect(t.mutation(facesApi.setConsent, { on: true })).rejects.toThrow();
  });
});

describe("invariant 13: zonder toestemming geen toewijzing", () => {
  it("het lid zelf zonder toestemming: NO_CONSENT", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const { photoId } = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    await expectCode(as.alice(t).mutation(facesApi.assign, { photoId, userId: w.users.alice }), "NO_CONSENT");
    expect(await photosOf(t, "alice", w.users.alice)).toEqual([]);
  });

  it("de oprichter, aan een lid zonder toestemming: NOT_MEMBER", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const { photoId } = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    await expectCode(as.bob(t).mutation(facesApi.assign, { photoId, userId: w.users.carol }), "NOT_MEMBER");
    expect(await peopleOn(t, "bob", photoId)).toEqual([]);
  });

  it("zonder toestemming herkent de service niemand, ook niet een gezicht dat eerder van hem was", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await withReference(t, w, service, "carol", 7);
    await consent(t, "carol", false);
    const { photoId } = await seedPhoto(t, w.users.bob, { albums: inClub(w) });
    service.set(photoId, [face(LEFT, sameAs(7))]);
    await settle(t, service);
    expect(await whoAt(t, "bob", photoId, LEFT)).toBeNull();
    expect(await photosOf(t, "bob", w.users.carol)).toEqual([]);
  });
});

describe("invariant 13 en FC1: toestemming uit wist meteen alles", () => {
  async function carolEverywhere() {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    // Referentie door carol zelf.
    const ref = await withReference(t, w, service, "carol", 7);
    // Automatisch gevonden.
    const auto = await seedPhoto(t, w.users.bob, { albums: inClub(w) });
    service.set(auto.photoId, [face(LEFT, sameAs(7)), face(RIGHT, person(9))]);
    // Met de hand door de oprichter, zonder gezicht.
    const byFounder = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    await settle(t, service);
    await as.bob(t).mutation(facesApi.assign, { photoId: byFounder.photoId, userId: w.users.carol });
    // Met de hand door carol zelf: "staat er niet op".
    const notOn = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    await settle(t, service);
    await as.carol(t).mutation(facesApi.unassign, { photoId: notOn.photoId, userId: w.users.carol });
    await settle(t, service);
    expect((await photosOf(t, "bob", w.users.carol)).sort()).toEqual([ref, auto.photoId, byFounder.photoId].sort());
    return { t, w, service, ref, auto: auto.photoId, byFounder: byFounder.photoId, notOn: notOn.photoId };
  }

  it("meteen na de mutation: in geen enkele read nog te zien", async () => {
    const { t, w, ref, auto, byFounder } = await carolEverywhere();
    await consent(t, "carol", false);
    for (const who of ["alice", "bob", "carol"] as const) {
      expect(await photosOf(t, who, w.users.carol)).toEqual([]);
      for (const p of [ref, auto, byFounder]) {
        expect(await peopleOn(t, who, p)).not.toContain(w.users.carol);
        expect((await onPhoto(t, who, p)).faces.map((f) => f.userId)).not.toContain(w.users.carol);
      }
    }
  });

  it("daarna staat nergens in de tabellen van WP43 nog een verwijzing naar het lid, en geen kenmerk van hem", async () => {
    const { t, w, service } = await carolEverywhere();
    await consent(t, "carol", false);
    await settle(t, service);
    expect(await refsTo(t, w.users.carol, wp43Tables())).toEqual([]);
    expect(await storedVectors(t, [person(7), sameAs(7)])).toEqual([]);
  });

  it("de gezichten blijven als plek zonder lid", async () => {
    const { t, auto, service } = await carolEverywhere();
    await consent(t, "carol", false);
    await settle(t, service);
    const view = await onPhoto(t, "bob", auto);
    expect(view.faces.map((f) => f.box).sort((a, b) => a.x - b.x)).toEqual([LEFT, RIGHT]);
    expect(view.faces.every((f) => f.userId === null)).toBe(true);
  });

  it("andere leden houden hun toewijzingen", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    const aliceRef = await withReference(t, w, service, "alice", 3);
    await withReference(t, w, service, "carol", 7);
    await consent(t, "carol", false);
    await settle(t, service);
    expect(await photosOf(t, "bob", w.users.alice)).toEqual([aliceRef]);
  });

  it("weer aan: geen toewijzingen terug, en geen automatische herkenning zonder nieuwe referentie", async () => {
    const { t, w, service, ref, notOn } = await carolEverywhere();
    await consent(t, "carol", false);
    await settle(t, service);
    await consent(t, "carol", true);
    await settle(t, service);
    expect(await photosOf(t, "bob", w.users.carol)).toEqual([]);
    const fresh = await seedPhoto(t, w.users.bob, { albums: inClub(w) });
    service.set(fresh.photoId, [face(LEFT, sameAs(7))]);
    await settle(t, service);
    expect(await whoAt(t, "bob", fresh.photoId, LEFT)).toBeNull();
    // Haar oude "staat er niet op" is ook weg: ze kan zich er nu zelf op zetten.
    await as.carol(t).mutation(facesApi.assign, { photoId: notOn, userId: w.users.carol });
    expect(await photosOf(t, "carol", w.users.carol)).toEqual([notOn]);
    // En een nieuwe referentie werkt weer.
    const faceId = await faceAt(t, "carol", ref, LEFT);
    await as.carol(t).mutation(facesApi.assign, { photoId: ref, userId: w.users.carol, faceId });
    await settle(t, service);
    expect(await whoAt(t, "bob", fresh.photoId, LEFT)).toBe(w.users.carol);
  });

  it("een toestemming die tijdens een run wordt ingetrokken, telt voor het resultaat", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await withReference(t, w, service, "carol", 7);
    const p = await seedPhoto(t, w.users.bob, { albums: inClub(w) });
    service.set(p.photoId, [face(LEFT, sameAs(7))]);
    // Een run die de foto al heeft, en dan trekt carol in.
    const runId = await startRunOk(t);
    const items = await claimOk(t, runId, 50);
    expect(items.map((x) => x.photoId)).toContain(p.photoId);
    await consent(t, "carol", false);
    for (const item of items) {
      await resultOk(t, { runId, photoId: item.photoId, model: MODEL, faces: service.faces.get(item.photoId) ?? [] });
    }
    await finish(t, runId);
    await settle(t, service);
    expect(await whoAt(t, "bob", p.photoId, LEFT)).toBeNull();
    expect(await photosOf(t, "bob", w.users.carol)).toEqual([]);
  });
});
