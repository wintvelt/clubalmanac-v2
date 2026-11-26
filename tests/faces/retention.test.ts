import { describe, expect, it, vi } from "vitest";
import { getFunctionName } from "convex/server";
import crons from "../../convex/crons";
import { api, internal } from "../../convex/_generated/api";
import {
  as,
  clustersOf,
  consent,
  DAY,
  face,
  faceAt,
  facesApi,
  facesInternal,
  FakeService,
  FIXED_NOW,
  forget,
  HOUR,
  inClub,
  LEFT,
  newT,
  onPhoto,
  person,
  RIGHT,
  sameAs,
  seedPhoto,
  seedWorld,
  settle,
  shapeOf,
  storedVectors,
  useFacesEnv,
  whoAt,
  withReference,
  type T,
} from "./_faces";

// WP43 besluit 9 en 11, §A4 (Groepjes 1-3), §A10 (FC2), §A11, §A13.
//   - Kenmerken van een gezicht zonder lid: hooguit 30 dagen na de eerste
//     verwerking van zijn foto. Daarna wist FC2 ze (cron elk uur); het kader
//     blijft, zonder groepje.
//   - Alleen de eerste verwerking zet een gezicht in een groepje; vergeleken
//     wordt alleen met open groepjes.
//   - Een nieuwe ronde (draaien, een nieuwe referentie of kring) vergeet een
//     gezicht zonder lid meteen: geen groepje, geen nieuwe termijn.
//   - Na de termijn kan een gezicht nog altijd een lid krijgen: met de hand, of
//     via een nieuwe referentie (de foto gaat dan opnieuw door de service).
//   - Verliest een gezicht zijn lid, dan gaan zijn kenmerken meteen weg.
//   - MON1 meldt kenmerken zonder lid ouder dan 31 dagen, ook zonder geheim.

useFacesEnv();

function at(ms: number) {
  vi.setSystemTime(FIXED_NOW + ms);
}

async function oneStranger(t: T) {
  const w = await seedWorld(t);
  const service = new FakeService();
  const p = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
  service.set(p.photoId, [face(LEFT, person(90)), face(RIGHT, person(30))]);
  await settle(t, service);
  return { w, service, photoId: p.photoId };
}

describe("besluit 9: hooguit 30 dagen", () => {
  it("na 29 dagen nog bewaard, na 30 dagen weg; het kader blijft, het groepje niet", async () => {
    const t = newT();
    const { w, photoId } = await oneStranger(t);
    at(29 * DAY);
    await forget(t);
    expect((await storedVectors(t, [person(90)])).length).toBeGreaterThan(0);
    expect(shapeOf(await clustersOf(t, "bob", w.groups.club)).flat()).toContain(photoId);
    at(30 * DAY + HOUR);
    await forget(t);
    expect(await storedVectors(t, [person(90), person(30)])).toEqual([]);
    expect(await clustersOf(t, "bob", w.groups.club)).toEqual([]);
    expect((await onPhoto(t, "alice", photoId)).faces.map((f) => f.box).sort((a, b) => a.x - b.x)).toEqual([
      LEFT,
      RIGHT,
    ]);
  });

  it("een gezicht met een lid raakt de wisronde niet", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await withReference(t, w, service, "carol", 7);
    at(60 * DAY);
    await forget(t);
    expect((await storedVectors(t, [person(7)])).length).toBeGreaterThan(0);
    const fresh = await seedPhoto(t, w.users.bob, { albums: inClub(w) });
    service.set(fresh.photoId, [face(LEFT, sameAs(7))]);
    await settle(t, service);
    expect(await whoAt(t, "bob", fresh.photoId, LEFT)).toBe(w.users.carol);
  });

  it("de cron 'faces forget' draait elk uur en roept forgetExpired aan", () => {
    const job = (crons as unknown as { crons: Record<string, { name: string; schedule: { type: string } }> }).crons[
      "faces forget"
    ];
    expect(job, "cron 'faces forget' niet geregistreerd").toBeDefined();
    expect(job!.schedule.type).toBe("hourly");
    expect(job!.name).toBe(getFunctionName(facesInternal.forgetExpired));
  });
});

describe("besluit 11: alleen de eerste verwerking, geen nieuwe termijn", () => {
  it("een nieuwe foto wordt alleen met open groepjes vergeleken", async () => {
    const t = newT();
    const { w, service, photoId } = await oneStranger(t);
    at(31 * DAY);
    await forget(t);
    const later = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    service.set(later.photoId, [face(LEFT, sameAs(90))]);
    await settle(t, service);
    expect(shapeOf(await clustersOf(t, "bob", w.groups.club))).toEqual([[later.photoId]]);
    expect(shapeOf(await clustersOf(t, "bob", w.groups.club)).flat()).not.toContain(photoId);
  });

  it("draaien binnen de 30 dagen: het gezicht valt uit zijn groepje en zijn kenmerken gaan weg (A-keuze 13)", async () => {
    const t = newT();
    const { w, service, photoId } = await oneStranger(t);
    at(3 * DAY);
    await as.alice(t).mutation(api.photos.rotate, { photoId, rotation: 90, flipY: false });
    await settle(t, service);
    expect(await clustersOf(t, "bob", w.groups.club)).toEqual([]);
    expect(await storedVectors(t, [person(90)])).toEqual([]);
  });

  it("na de termijn: met de hand toewijzen kan; de foto gaat opnieuw door de service, en de onbekende krijgt geen nieuwe termijn", async () => {
    const t = newT();
    const { w, service, photoId } = await oneStranger(t);
    await consent(t, "carol");
    at(31 * DAY);
    await forget(t);
    // Het gezicht rechts (persoon 30) is carol.
    const faceId = await faceAt(t, "carol", photoId, RIGHT);
    await as.carol(t).mutation(facesApi.assign, { photoId, userId: w.users.carol, faceId });
    const reports = await settle(t, service);
    expect(reports.flatMap((r) => r.claimed.map((c) => c.photoId))).toContain(photoId);
    expect(await whoAt(t, "bob", photoId, RIGHT)).toBe(w.users.carol);
    // Carols kenmerken zijn er (referentie); die van de onbekende niet.
    expect((await storedVectors(t, [person(30)])).length).toBeGreaterThan(0);
    expect(await storedVectors(t, [person(90)])).toEqual([]);
    expect(await clustersOf(t, "bob", w.groups.club)).toEqual([]);
    // Een nieuwe foto van carol wordt herkend.
    const fresh = await seedPhoto(t, w.users.bob, { albums: inClub(w) });
    service.set(fresh.photoId, [face(LEFT, sameAs(30))]);
    await settle(t, service);
    expect(await whoAt(t, "alice", fresh.photoId, LEFT)).toBe(w.users.carol);
  });

  it("na de termijn: een nieuwe referentie elders vindt het lid op de oude foto (nieuwe ronde), zonder nieuwe termijn voor de rest", async () => {
    const t = newT();
    const { w, service, photoId } = await oneStranger(t);
    at(31 * DAY);
    await forget(t);
    // carol krijgt een referentie op een andere foto: persoon 30.
    await consent(t, "carol");
    const own = await seedPhoto(t, w.users.carol, { albums: inClub(w) });
    service.set(own.photoId, [face(LEFT, sameAs(30))]);
    await settle(t, service);
    const faceId = await faceAt(t, "carol", own.photoId, LEFT);
    await as.carol(t).mutation(facesApi.assign, { photoId: own.photoId, userId: w.users.carol, faceId });
    await settle(t, service);
    expect(await whoAt(t, "bob", photoId, RIGHT)).toBe(w.users.carol);
    expect(await storedVectors(t, [person(90)])).toEqual([]);
    expect(shapeOf(await clustersOf(t, "bob", w.groups.club)).flat()).not.toContain(photoId);
    // Ook na nog eens 31 dagen is er niets van de onbekende.
    at(62 * DAY);
    await forget(t);
    expect(await storedVectors(t, [person(90)])).toEqual([]);
  });

  it("een gezicht dat zijn lid verliest, verliest meteen zijn kenmerken en komt niet in een groepje", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await withReference(t, w, service, "carol", 7);
    const p = await seedPhoto(t, w.users.bob, { albums: inClub(w) });
    service.set(p.photoId, [face(LEFT, sameAs(7))]);
    await settle(t, service);
    expect(await whoAt(t, "bob", p.photoId, LEFT)).toBe(w.users.carol);
    await as.carol(t).mutation(facesApi.unassign, { photoId: p.photoId, userId: w.users.carol });
    await settle(t, service);
    expect(await storedVectors(t, [sameAs(7)])).toEqual([]);
    expect(shapeOf(await clustersOf(t, "bob", w.groups.club)).flat()).not.toContain(p.photoId);
  });
});

describe("A11: kenmerken te lang bewaard", () => {
  async function lines(t: T): Promise<string[]> {
    const all = (await t.query(internal.migration.integrityReport, {})) as string[];
    return all.filter((l) => /gezichtskenmerken/i.test(l));
  }

  it("zonder wisronde: na 31 dagen een regel, ook zonder FACES_SECRET", async () => {
    const t = newT();
    await oneStranger(t);
    delete process.env.FACES_SECRET;
    at(30 * DAY + 23 * HOUR);
    expect(await lines(t)).toEqual([]);
    at(31 * DAY + HOUR);
    expect(await lines(t)).toHaveLength(1);
  });

  it("met de wisronde: geen regel", async () => {
    const t = newT();
    await oneStranger(t);
    at(31 * DAY + HOUR);
    await forget(t);
    expect(await lines(t)).toEqual([]);
  });
});
