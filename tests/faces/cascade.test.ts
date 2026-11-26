import { describe, expect, it } from "vitest";
import { api } from "../../convex/_generated/api";
import { deleteAccount } from "../_helpers/deleteAccount";
import {
  as,
  claimOk,
  consent,
  drain,
  face,
  facesApi,
  FakeService,
  inClub,
  LEFT,
  MODEL,
  newT,
  onPhoto,
  peopleOn,
  person,
  photosOf,
  refsTo,
  resultOk,
  RIGHT,
  sameAs,
  seedPhoto,
  seedWorld,
  settle,
  startRunOk,
  storedVectors,
  useFacesEnv,
  whoAt,
  withReference,
  wp43Tables,
} from "./_faces";

// WP43 §A10 — cascades (nieuwe rijen in de cascade-matrix).
//   P12, invariant 16: foto weg (elke route via internalRemovePhoto) → zijn
//   gezichten, verwerking en beslissingen weg; daarna wijst niets naar de foto.
//   P8, invariant 16: draaien of spiegelen → opnieuw verwerken.
//   U19, invariant 17: account weg → toestemming, beslissingen over hem,
//   koppeling en kenmerken van zijn gezichten weg.

useFacesEnv();

describe("P12: een foto verwijderen", () => {
  it("photos.remove: daarna wijst niets meer naar de foto", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await withReference(t, w, service, "carol", 7);
    const { photoId } = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    service.set(photoId, [face(LEFT, sameAs(7)), face(RIGHT, person(8))]);
    await settle(t, service);
    await as.bob(t).mutation(facesApi.unassign, { photoId, userId: w.users.carol });
    await as.alice(t).mutation(api.photos.remove, { photoId });
    await drain(t);
    expect(await refsTo(t, photoId)).toEqual([]);
    expect(await storedVectors(t, [person(8)])).toEqual([]);
  });

  it("een foto die weg is terwijl hij op naam van een run staat", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const { photoId } = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    const runId = await startRunOk(t);
    await claimOk(t, runId);
    await as.alice(t).mutation(api.photos.remove, { photoId });
    await drain(t);
    expect(await refsTo(t, photoId)).toEqual([]);
    expect(await resultOk(t, { runId, photoId, model: MODEL, faces: [face(LEFT, person(1))] })).toBe("skipped");
    expect(await refsTo(t, photoId)).toEqual([]);
  });

  it("de foto van een referentie weg: de referentie vervalt, ook voor eerdere foto's", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    const ref = await withReference(t, w, service, "carol", 7);
    const { photoId } = await seedPhoto(t, w.users.bob, { albums: inClub(w) });
    service.set(photoId, [face(LEFT, sameAs(7))]);
    await settle(t, service);
    expect(await whoAt(t, "bob", photoId, LEFT)).toBe(w.users.carol);
    await as.carol(t).mutation(api.photos.remove, { photoId: ref });
    await settle(t, service);
    expect(await whoAt(t, "bob", photoId, LEFT)).toBeNull();
  });

  it("account weg van de eigenaar: zijn foto's gaan mee, met hun gezichten", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    const { photoId } = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    service.set(photoId, [face(LEFT, person(8))]);
    await settle(t, service);
    await deleteAccount(t, as.alice(t));
    expect(await refsTo(t, photoId)).toEqual([]);
  });
});

describe("P8: draaien of spiegelen", () => {
  it("de foto wordt opnieuw aangeboden, met de nieuwe stand", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    const { photoId } = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    await settle(t, service);
    await as.alice(t).mutation(api.photos.rotate, { photoId, rotation: 0, flipY: true });
    const report = await service.run(t);
    expect(report.claimed).toEqual([{ photoId, orientation: 2 }]);
  });

  it("de oude gezichten blijven zichtbaar tot het nieuwe resultaat er is", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    const { photoId } = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    service.set(photoId, [face(LEFT, person(8))]);
    await settle(t, service);
    await as.alice(t).mutation(api.photos.rotate, { photoId, rotation: 90, flipY: false });
    const view = await onPhoto(t, "alice", photoId);
    expect(view.faces.map((f) => f.box)).toEqual([LEFT]);
  });
});

describe("U19: account weg", () => {
  it("van een lid met toestemming: nergens in WP43 nog een verwijzing of kenmerk van hem", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await withReference(t, w, service, "carol", 7);
    const auto = await seedPhoto(t, w.users.bob, { albums: inClub(w) });
    service.set(auto.photoId, [face(LEFT, sameAs(7))]);
    const byFounder = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    await settle(t, service);
    await as.bob(t).mutation(facesApi.assign, { photoId: byFounder.photoId, userId: w.users.carol });
    await deleteAccount(t, as.carol(t));
    await settle(t, service);
    expect(await refsTo(t, w.users.carol)).toEqual([]);
    expect(await storedVectors(t, [person(7), sameAs(7)])).toEqual([]);
    // Zijn gezicht op andermans foto blijft als plek, zonder lid.
    expect(await whoAt(t, "bob", auto.photoId, LEFT)).toBeNull();
    expect(await peopleOn(t, "bob", byFounder.photoId)).toEqual([]);
  });

  it("van een oprichter: zijn beslissingen over anderen blijven", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await consent(t, "carol");
    const { photoId } = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    await settle(t, new FakeService());
    await as.bob(t).mutation(facesApi.assign, { photoId, userId: w.users.carol });
    await deleteAccount(t, as.bob(t));
    expect(await refsTo(t, w.users.bob, wp43Tables())).toEqual([]);
    expect(await photosOf(t, "alice", w.users.carol)).toEqual([photoId]);
  });

  it("van een lid zonder toestemming: er was niets, en er blijft niets", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await seedPhoto(t, w.users.frank, { albums: inClub(w) });
    await settle(t, new FakeService());
    await deleteAccount(t, as.frank(t));
    expect(await refsTo(t, w.users.frank)).toEqual([]);
  });
});
