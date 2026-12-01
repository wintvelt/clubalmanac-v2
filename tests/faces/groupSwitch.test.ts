import { describe, expect, it, vi } from "vitest";
import type { FunctionReference } from "convex/server";
import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { seedMember } from "../_helpers/membership";
import {
  as,
  claimOk,
  clustersOf,
  consent,
  DAY,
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
  MODEL,
  newT,
  onPhoto,
  person,
  photosOf,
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
  type T,
  type Who,
  type World,
} from "./_faces";
import { runSwitchCheck } from "./_scale";

// WP43 besluit 20 (Wouter, 2026-11-29), §A4.3, §A8 "De schakelaar per groep",
// §A10 FG1, FG2 en "Bestaande data", §A11, A-keuze 20, 21.
//   Gezichtsherkenning staat per groep aan of uit (`groups.faceRecognition`,
//   leeg is uit); alleen de oprichter zet hem (`groups.setFaceRecognition`).
//   Een groep met de schakelaar uit telt nergens mee: niet voor de service,
//   de kring, de groepjes of de reads. Uitzetten wist de kenmerken van
//   automatische toewijzingen en groepjes van die groep, behalve wat in een
//   andere groep met de schakelaar aan nog geldt; beslissingen met de hand
//   slapen en tellen weer na aanzetten.

useFacesEnv();

// WP56 invariant 5: `faces.clusters` is weg; dezelfde toegang via `clusterSummaries` (WP53 invariant 4).
const PAGE = { numItems: 10, cursor: null };

const sweepRef = (
  internal as unknown as { faces: { sweepSwitchedOff: FunctionReference<"mutation", "internal", Record<string, never>> } }
).faces.sweepSwitchedOff;

async function setSwitch(t: T, who: Who, groupId: Id<"groups">, on: boolean) {
  await as[who](t).mutation(groupsFaces.setFaceRecognition, { groupId, on });
}

/** carol met een eigen referentie (persoon 7) op een foto in de club. */
async function carolRef(t: T, w: World, service: FakeService) {
  await consent(t, "carol");
  const p = await seedPhoto(t, w.users.carol, { albums: inClub(w) });
  service.set(p.photoId, [face(LEFT, person(7))]);
  await settle(t, service);
  const faceId = await faceAt(t, "carol", p.photoId, LEFT);
  await as.carol(t).mutation(facesApi.assign, { photoId: p.photoId, userId: w.users.carol, faceId });
  await settle(t, service);
  return p.photoId;
}

describe("het veld en de mutation", () => {
  it("standaard uit; de groepsreads geven false", async () => {
    const t = newT();
    const w = await seedWorld(t, { faces: false });
    expect(await as.bob(t).query(api.groups.getById, { groupId: w.groups.club })).toMatchObject({
      faceRecognition: false,
    });
    const mine = await as.bob(t).query(api.groups.listMine, {});
    expect(mine.map((g) => (g as { faceRecognition?: boolean }).faceRecognition)).toEqual([false]);
    expect(await as.bob(t).query(api.groups.getWithCover, { groupId: w.groups.club })).toMatchObject({
      faceRecognition: false,
    });
  });

  it("de oprichter zet hem aan en uit; de reads volgen", async () => {
    const t = newT();
    const w = await seedWorld(t, { faces: false });
    await setSwitch(t, "bob", w.groups.club, true);
    await setSwitch(t, "bob", w.groups.club, true);
    expect(await as.alice(t).query(api.groups.getById, { groupId: w.groups.club })).toMatchObject({
      faceRecognition: true,
    });
    const album = await as.alice(t).query(api.albums.getWithGroup, { albumId: w.albums.club });
    expect((album as unknown as { group: { faceRecognition: boolean } }).group.faceRecognition).toBe(true);
    await setSwitch(t, "bob", w.groups.club, false);
    expect(await as.alice(t).query(api.groups.getById, { groupId: w.groups.club })).toMatchObject({
      faceRecognition: false,
    });
  });

  it("alleen de oprichter: lid en admin NOT_ALLOWED, geen lid en webmaster NOT_MEMBER", async () => {
    const t = newT();
    const w = await seedWorld(t, { faces: false });
    const args = { groupId: w.groups.club, on: true };
    await expectCode(as.alice(t).mutation(groupsFaces.setFaceRecognition, args), "NOT_ALLOWED");
    await expectCode(as.frank(t).mutation(groupsFaces.setFaceRecognition, args), "NOT_ALLOWED");
    await expectCode(as.erin(t).mutation(groupsFaces.setFaceRecognition, args), "NOT_MEMBER");
    await expectCode(as.dave(t).mutation(groupsFaces.setFaceRecognition, args), "NOT_MEMBER");
    await expectCode(as.wm(t).mutation(groupsFaces.setFaceRecognition, args), "NOT_MEMBER");
    expect(await as.bob(t).query(api.groups.getById, { groupId: w.groups.club })).toMatchObject({
      faceRecognition: false,
    });
  });

  it("groups.update zet het veld niet", async () => {
    const t = newT();
    const w = await seedWorld(t, { faces: false });
    await as.bob(t)
      .mutation(api.groups.update, { groupId: w.groups.club, faceRecognition: true } as never)
      .catch(() => undefined);
    expect(await as.bob(t).query(api.groups.getById, { groupId: w.groups.club })).toMatchObject({
      faceRecognition: false,
    });
  });

  it("myConsent en setConsent werken ook zonder groep met de schakelaar aan", async () => {
    const t = newT();
    await seedWorld(t, { faces: false });
    await consent(t, "carol");
    expect(await as.carol(t).query(facesApi.myConsent, {})).toBe(true);
  });
});

describe("de service: alleen foto's in een groep met de schakelaar aan", () => {
  it("een foto alleen in een groep met de schakelaar uit wordt niet aangeboden; in een van beide aan wel", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await setSwitch(t, "dave", w.groups.other, false);
    await seedMember(t, { groupId: w.groups.other, userId: w.users.alice });
    await seedPhoto(t, w.users.alice, { albums: inOther(w) });
    const both = await seedPhoto(t, w.users.alice, { albums: [...inClub(w), ...inOther(w)] });
    const report = await new FakeService().run(t);
    expect(report.claimed.map((c) => c.photoId)).toEqual([both.photoId]);
  });

  it("een resultaat voor een foto waarvan de groep intussen uit ging, wordt niet bewaard", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const p = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    const runId = await startRunOk(t);
    expect((await claimOk(t, runId)).map((c) => c.photoId)).toEqual([p.photoId]);
    await setSwitch(t, "bob", w.groups.club, false);
    expect(await resultOk(t, { runId, photoId: p.photoId, model: MODEL, faces: [face(LEFT, person(90))] })).toBe(
      "skipped",
    );
    expect(await storedVectors(t, [person(90)])).toEqual([]);
  });

  it("aanzetten: de foto's van de groep komen voor de eerste verwerking", async () => {
    const t = newT();
    const w = await seedWorld(t, { faces: false });
    const p = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    const service = new FakeService();
    expect((await service.run(t)).claimed).toEqual([]);
    await setSwitch(t, "bob", w.groups.club, true);
    await drain(t);
    expect((await service.run(t)).claimed.map((c) => c.photoId)).toEqual([p.photoId]);
  });
});

describe("kring en groepjes: alleen groepen met de schakelaar aan", () => {
  it("geen herkenning op een foto in een groep met de schakelaar uit, ook als het lid er lid van is", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await seedMember(t, { groupId: w.groups.other, userId: w.users.carol });
    await carolRef(t, w, service);
    await setSwitch(t, "dave", w.groups.other, false);
    const p = await seedPhoto(t, w.users.dave, { albums: inOther(w) });
    service.set(p.photoId, [face(LEFT, sameAs(7))]);
    await settle(t, service);
    expect(await onPhoto(t, "dave", p.photoId)).toEqual({ scanned: false, faces: [], people: [] });
    expect(await photosOf(t, "dave", w.users.carol)).toEqual([]);
    // Aan: eerste verwerking, en carol wordt herkend.
    await setSwitch(t, "dave", w.groups.other, true);
    await settle(t, service);
    expect(await whoAt(t, "dave", p.photoId, LEFT)).toBe(w.users.carol);
  });

  it("groepjes van een groep met de schakelaar uit: []; met een foto ook in een groep aan, alleen daar", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await seedMember(t, { groupId: w.groups.other, userId: w.users.alice });
    const shared = await seedPhoto(t, w.users.alice, { albums: [...inClub(w), ...inOther(w)] });
    service.set(shared.photoId, [face(LEFT, person(90))]);
    await settle(t, service);
    await setSwitch(t, "dave", w.groups.other, false);
    expect(await clustersOf(t, "dave", w.groups.other)).toEqual([]);
    expect((await clustersOf(t, "bob", w.groups.club)).length).toBe(1);
  });
});

describe("uitzetten (FG1)", () => {
  async function clubWithData(t: T, w: World, service: FakeService) {
    const ref = await carolRef(t, w, service);
    const auto = await seedPhoto(t, w.users.bob, { albums: inClub(w) });
    service.set(auto.photoId, [face(LEFT, sameAs(7)), face(RIGHT, person(90))]);
    const manual = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    await settle(t, service);
    await as.bob(t).mutation(facesApi.assign, { photoId: manual.photoId, userId: w.users.carol });
    expect(await whoAt(t, "bob", auto.photoId, LEFT)).toBe(w.users.carol);
    expect((await clustersOf(t, "bob", w.groups.club)).length).toBe(1);
    return { ref, auto: auto.photoId, manual: manual.photoId };
  }

  it("automatische toewijzingen en groepjes tellen niet meer, en hun kenmerken gaan weg", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    const { auto } = await clubWithData(t, w, service);
    await setSwitch(t, "bob", w.groups.club, false);
    expect(await photosOf(t, "bob", w.users.carol)).toEqual([]);
    expect(await onPhoto(t, "bob", auto)).toEqual({ scanned: false, faces: [], people: [] });
    expect(await clustersOf(t, "bob", w.groups.club)).toEqual([]);
    await drain(t);
    expect(await storedVectors(t, [sameAs(7), person(90)])).toEqual([]);
  });

  it("beslissingen met de hand blijven, en tellen weer na aanzetten; de automatische komt terug na een ronde", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    const { ref, auto, manual } = await clubWithData(t, w, service);
    await setSwitch(t, "bob", w.groups.club, false);
    await settle(t, service);
    // Referentie-kenmerken van carol (met de hand) blijven bewaard.
    expect((await storedVectors(t, [person(7)])).length).toBeGreaterThan(0);
    vi.setSystemTime(FIXED_NOW + 2 * DAY); // buiten de poort van besluit 15
    await setSwitch(t, "bob", w.groups.club, true);
    await settle(t, service);
    const list = await photosOf(t, "bob", w.users.carol);
    expect(list).toContain(ref);
    expect(list).toContain(manual);
    expect(list).toContain(auto);
    expect(await whoAt(t, "bob", auto, LEFT)).toBe(w.users.carol);
  });

  it("wat nog in een andere groep met de schakelaar aan geldt, blijft", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await seedMember(t, { groupId: w.groups.other, userId: w.users.carol });
    await seedMember(t, { groupId: w.groups.other, userId: w.users.bob });
    await carolRef(t, w, service);
    const shared = await seedPhoto(t, w.users.bob, { albums: [...inClub(w), ...inOther(w)] });
    service.set(shared.photoId, [face(LEFT, sameAs(7))]);
    await settle(t, service);
    await setSwitch(t, "bob", w.groups.club, false);
    await drain(t);
    expect((await storedVectors(t, [sameAs(7)])).length).toBeGreaterThan(0);
    expect(await whoAt(t, "dave", shared.photoId, LEFT)).toBe(w.users.carol);
  });

  it("een groep weg: hetzelfde", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await clubWithData(t, w, service);
    await as.bob(t).mutation(api.groups.remove, { groupId: w.groups.club });
    await settle(t, service);
    expect(await storedVectors(t, [sameAs(7), person(90)])).toEqual([]);
  });
});

describe("de functies in een groep met de schakelaar uit: niets te zien", () => {
  it("assign en unassign: NOT_MEMBER, zelf en als oprichter", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await consent(t, "carol");
    const p = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    await setSwitch(t, "bob", w.groups.club, false);
    await expectCode(as.carol(t).mutation(facesApi.assign, { photoId: p.photoId, userId: w.users.carol }), "NOT_MEMBER");
    await expectCode(as.bob(t).mutation(facesApi.assign, { photoId: p.photoId, userId: w.users.carol }), "NOT_MEMBER");
    await expectCode(as.bob(t).mutation(facesApi.unassign, { photoId: p.photoId, userId: w.users.carol }), "NOT_MEMBER");
  });

  it("assignCluster en markNotMember: 0", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await consent(t, "carol");
    const p = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    service.set(p.photoId, [face(LEFT, person(90))]);
    await settle(t, service);
    const clusterId = (await clustersOf(t, "bob", w.groups.club))[0]!.clusterId;
    await setSwitch(t, "bob", w.groups.club, false);
    expect(
      await as.bob(t).mutation(facesApi.assignCluster, { groupId: w.groups.club, clusterId, userId: w.users.carol }),
    ).toEqual({ assigned: 0 });
    expect(await as.bob(t).mutation(facesApi.markNotMember, { groupId: w.groups.club, clusterId })).toEqual({
      marked: 0,
    });
    await expectCode(as.alice(t).query(facesApi.clusterSummaries, { groupId: w.groups.club, paginationOpts: PAGE }), "NOT_ALLOWED");
  });

  it("A-keuze 21: een gedeelde foto (club aan, Ander uit) toont niets aan wie alleen in Ander zit", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await carolRef(t, w, service);
    await seedMember(t, { groupId: w.groups.other, userId: w.users.alice });
    const shared = await seedPhoto(t, w.users.alice, { albums: [...inClub(w), ...inOther(w)] });
    service.set(shared.photoId, [face(LEFT, sameAs(7))]);
    await settle(t, service);
    await setSwitch(t, "dave", w.groups.other, false);
    expect(await onPhoto(t, "erin", shared.photoId)).toEqual({ scanned: false, faces: [], people: [] });
    expect(await whoAt(t, "bob", shared.photoId, LEFT)).toBe(w.users.carol);
  });
});

describe("bestaande data (A10): schakelaar leeg na de deploy", () => {
  async function legacy(t: T, w: World, service: FakeService) {
    const ref = await carolRef(t, w, service);
    const auto = await seedPhoto(t, w.users.bob, { albums: inClub(w) });
    service.set(auto.photoId, [face(LEFT, sameAs(7)), face(RIGHT, person(90))]);
    await settle(t, service);
    // Zoals data van vóór besluit 20: het veld is leeg, zonder FG1.
    await t.run(async (ctx) => {
      await ctx.db.patch(w.groups.club, { faceRecognition: undefined } as never);
      await ctx.db.patch(w.groups.other, { faceRecognition: undefined } as never);
    });
    return { ref, auto: auto.photoId };
  }

  it("het vangnet (FG3, fix-cyclus 6) wist de kenmerken van automatische toewijzingen en groepjes; de beslissing met de hand blijft", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    const { ref } = await legacy(t, w, service);
    // De wisronde van elk uur doet het niet meer.
    await forget(t);
    expect((await storedVectors(t, [sameAs(7), person(90)])).length).toBeGreaterThan(0);
    await t.mutation(sweepRef, {});
    await drain(t);
    expect(await storedVectors(t, [sameAs(7), person(90)])).toEqual([]);
    await setSwitch(t, "bob", w.groups.club, true);
    await drain(t);
    expect(await photosOf(t, "bob", w.users.carol)).toContain(ref);
  });

  it("zonder wisronde: na twee uur een regel in MON1", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await legacy(t, w, service);
    // WP55 invariant 4: MON1 leest de uitkomst van de controle in stappen.
    const lines = async () => {
      await runSwitchCheck(t);
      return ((await t.query(internal.migration.integrityReport, {})) as string[]).filter(
        (l) => /gezichtskenmerken/i.test(l) && /schakelaar/i.test(l),
      );
    };
    vi.setSystemTime(Date.now() + HOUR);
    expect(await lines()).toEqual([]);
    vi.setSystemTime(Date.now() + 2 * HOUR);
    expect(await lines()).toHaveLength(1);
  });
});
