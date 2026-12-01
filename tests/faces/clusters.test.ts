import { describe, expect, it } from "vitest";
import { api } from "../../convex/_generated/api";
import {
  as,
  clustersOf,
  consent,
  expectCode,
  face,
  faceAt,
  facesApi,
  FakeService,
  inClub,
  inOther,
  LEFT,
  MIDDLE,
  newT,
  onPhoto,
  person,
  photosOf,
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
  type World,
} from "./_faces";

// WP43 besluit 9 en 10, §A4 (Groepjes), §A8.
//   Bij de eerste verwerking komt een gezicht zonder lid in het open groepje
//   met het meest gelijkende gezicht, anders in een nieuw groepje.
//   De oprichter ziet en raakt alleen zijn deel: gezichten op foto's in een
//   album van zijn groep. Anderen: NOT_MEMBER (geen lid) of NOT_ALLOWED (lid).
//   Toewijzen per groepje = beslissingen van de oprichter per foto, met het
//   gezicht (dus referenties); een beslissing van het lid zelf gaat voor.
//   "Geen lid": kenmerken meteen weg, het kader blijft, nooit meer in een
//   groepje.

useFacesEnv();

// WP56 invariant 5: `faces.clusters` is weg; dezelfde toegang via `clusterSummaries` (WP53 invariant 4).
const PAGE = { numItems: 10, cursor: null };

/** Twee foto's met onbekende 90, één met onbekende 91, allemaal in de club. */
async function strangers(t: T, w: World, service = new FakeService()) {
  const a = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
  const b = await seedPhoto(t, w.users.bob, { albums: inClub(w) });
  const c = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
  service
    .set(a.photoId, [face(LEFT, person(90))])
    .set(b.photoId, [face(RIGHT, sameAs(90))])
    .set(c.photoId, [face(MIDDLE, person(91))]);
  await settle(t, service);
  return { a: a.photoId, b: b.photoId, c: c.photoId, service };
}

describe("indelen in groepjes", () => {
  it("dezelfde onbekende op twee foto's: één groepje; een andere onbekende: een eigen groepje", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const { a, b, c } = await strangers(t, w);
    const clusters = await clustersOf(t, "bob", w.groups.club);
    expect(shapeOf(clusters)).toEqual([[a, b].sort(), [c]]);
    // Grootste eerst.
    expect(clusters[0]!.faces).toHaveLength(2);
    for (const cl of clusters) {
      expect(typeof cl.clusterId).toBe("string");
      // WP51 §A3: met de stand en de formaten van de foto.
      for (const f of cl.faces)
        expect(Object.keys(f).sort()).toEqual(["_id", "box", "exifOrientation", "hasFormats", "photoId"]);
    }
  });

  it("een gezicht dat een lid kreeg, staat niet in een groepje", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await withReference(t, w, service, "carol", 7);
    const p = await seedPhoto(t, w.users.bob, { albums: inClub(w) });
    service.set(p.photoId, [face(LEFT, sameAs(7)), face(RIGHT, person(90))]);
    await settle(t, service);
    expect(shapeOf(await clustersOf(t, "bob", w.groups.club))).toEqual([[p.photoId]]);
    const ids = (await clustersOf(t, "bob", w.groups.club)).flatMap((c) => c.faces.map((f) => f._id));
    expect(ids).toEqual([await faceAt(t, "bob", p.photoId, RIGHT)]);
  });
});

describe("alleen de oprichter, alleen zijn deel", () => {
  it("lid zonder oprichter te zijn (ook een admin): NOT_ALLOWED; geen lid of webmaster: NOT_MEMBER", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await strangers(t, w);
    await expectCode(as.alice(t).query(facesApi.clusterSummaries, { groupId: w.groups.club, paginationOpts: PAGE }), "NOT_ALLOWED");
    await expectCode(as.frank(t).query(facesApi.clusterSummaries, { groupId: w.groups.club, paginationOpts: PAGE }), "NOT_ALLOWED");
    await expectCode(as.erin(t).query(facesApi.clusterSummaries, { groupId: w.groups.club, paginationOpts: PAGE }), "NOT_MEMBER");
    await expectCode(as.dave(t).query(facesApi.clusterSummaries, { groupId: w.groups.club, paginationOpts: PAGE }), "NOT_MEMBER");
    await expectCode(as.wm(t).query(facesApi.clusterSummaries, { groupId: w.groups.club, paginationOpts: PAGE }), "NOT_MEMBER");
  });

  it("de oprichter van een andere groep ziet de gezichten van de club niet", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await strangers(t, w);
    expect(await clustersOf(t, "dave", w.groups.other)).toEqual([]);
  });

  it("een foto in geen album: in niemands groepjes", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    const p = await seedPhoto(t, w.users.bob);
    service.set(p.photoId, [face(LEFT, person(90))]);
    await settle(t, service);
    expect(await clustersOf(t, "bob", w.groups.club)).toEqual([]);
  });

  it("een groepje over twee groepen: elke oprichter ziet en raakt alleen zijn deel", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    const inC = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    const inO = await seedPhoto(t, w.users.dave, { albums: inOther(w) });
    service.set(inC.photoId, [face(LEFT, person(90))]).set(inO.photoId, [face(LEFT, sameAs(90))]);
    await settle(t, service);
    const bobs = await clustersOf(t, "bob", w.groups.club);
    const daves = await clustersOf(t, "dave", w.groups.other);
    expect(shapeOf(bobs)).toEqual([[inC.photoId]]);
    expect(shapeOf(daves)).toEqual([[inO.photoId]]);
    // bob markeert zijn deel; dave houdt het zijne, met kenmerken.
    const res = await as.bob(t).mutation(facesApi.markNotMember, {
      groupId: w.groups.club,
      clusterId: bobs[0]!.clusterId,
    });
    expect(res).toEqual({ marked: 1 });
    expect(await storedVectors(t, [person(90)])).toEqual([]);
    expect((await storedVectors(t, [sameAs(90)])).length).toBeGreaterThan(0);
    expect(shapeOf(await clustersOf(t, "dave", w.groups.other))).toEqual([[inO.photoId]]);
  });
});

describe("een groepje toewijzen", () => {
  it("zijn deel wordt van het lid; daarna herkent de service het lid", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await consent(t, "carol");
    const { a, b, service } = await strangers(t, w);
    const big = (await clustersOf(t, "bob", w.groups.club))[0]!;
    expect(
      await as.bob(t).mutation(facesApi.assignCluster, {
        groupId: w.groups.club,
        clusterId: big.clusterId,
        userId: w.users.carol,
      }),
    ).toEqual({ assigned: 2 });
    await settle(t, service);
    expect((await photosOf(t, "bob", w.users.carol)).sort()).toEqual([a, b].sort());
    expect(await whoAt(t, "alice", a, LEFT)).toBe(w.users.carol);
    // Het groepje is weg uit de lijst.
    expect(shapeOf(await clustersOf(t, "bob", w.groups.club)).flat()).not.toContain(a);
    // Referenties: een nieuwe foto van "90" is carol.
    const fresh = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    service.set(fresh.photoId, [face(LEFT, sameAs(90))]);
    await settle(t, service);
    expect(await whoAt(t, "bob", fresh.photoId, LEFT)).toBe(w.users.carol);
  });

  it("een foto waar het lid zelf al over besliste, slaat hij over", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await consent(t, "carol");
    const { a, b } = await strangers(t, w);
    await as.carol(t).mutation(facesApi.unassign, { photoId: a, userId: w.users.carol });
    const big = (await clustersOf(t, "bob", w.groups.club))[0]!;
    const res = await as.bob(t).mutation(facesApi.assignCluster, {
      groupId: w.groups.club,
      clusterId: big.clusterId,
      userId: w.users.carol,
    });
    expect(res).toEqual({ assigned: 1 });
    expect(await photosOf(t, "bob", w.users.carol)).toEqual([b]);
  });

  it("een foto waar het lid al op een ander gezicht staat, slaat hij over (A-invariant 7)", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await consent(t, "carol");
    const service = new FakeService();
    const p = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    const q = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    service.set(p.photoId, [face(LEFT, person(90)), face(RIGHT, person(60))]).set(q.photoId, [face(LEFT, sameAs(90))]);
    await settle(t, service);
    const right = await faceAt(t, "carol", p.photoId, RIGHT);
    await as.carol(t).mutation(facesApi.assign, { photoId: p.photoId, userId: w.users.carol, faceId: right });
    const cl = (await clustersOf(t, "bob", w.groups.club)).find((c) => c.faces.length === 2)!;
    const res = await as.bob(t).mutation(facesApi.assignCluster, {
      groupId: w.groups.club,
      clusterId: cl.clusterId,
      userId: w.users.carol,
    });
    expect(res).toEqual({ assigned: 1 });
    expect(await whoAt(t, "bob", p.photoId, RIGHT)).toBe(w.users.carol);
    expect(await whoAt(t, "bob", p.photoId, LEFT)).toBeNull();
    expect(await whoAt(t, "bob", q.photoId, LEFT)).toBe(w.users.carol);
  });

  it("weigeringen: geen oprichter, doel zonder toestemming of buiten de groep; niets veranderd", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await consent(t, "erin");
    const { a } = await strangers(t, w);
    const clusterId = (await clustersOf(t, "bob", w.groups.club))[0]!.clusterId;
    const args = (userId: (typeof w.users)[keyof typeof w.users]) => ({ groupId: w.groups.club, clusterId, userId });
    await expectCode(as.alice(t).mutation(facesApi.assignCluster, args(w.users.alice)), "NOT_ALLOWED");
    await expectCode(as.dave(t).mutation(facesApi.assignCluster, args(w.users.carol)), "NOT_MEMBER");
    await expectCode(as.bob(t).mutation(facesApi.assignCluster, args(w.users.frank)), "NOT_MEMBER");
    await expectCode(as.bob(t).mutation(facesApi.assignCluster, args(w.users.erin)), "NOT_MEMBER");
    await expectCode(
      as.alice(t).mutation(facesApi.markNotMember, { groupId: w.groups.club, clusterId }),
      "NOT_ALLOWED",
    );
    expect(await whoAt(t, "bob", a, LEFT)).toBeNull();
    expect((await clustersOf(t, "bob", w.groups.club))[0]!.clusterId).toBe(clusterId);
  });

  it("een onbekend groepje of een groepje van een andere groep: 0, geen weigering", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await consent(t, "carol");
    const service = new FakeService();
    const o = await seedPhoto(t, w.users.dave, { albums: inOther(w) });
    service.set(o.photoId, [face(LEFT, person(95))]);
    await settle(t, service);
    const daves = (await clustersOf(t, "dave", w.groups.other))[0]!.clusterId;
    for (const clusterId of ["bestaat-niet", daves]) {
      expect(
        await as.bob(t).mutation(facesApi.assignCluster, { groupId: w.groups.club, clusterId, userId: w.users.carol }),
      ).toEqual({ assigned: 0 });
      expect(await as.bob(t).mutation(facesApi.markNotMember, { groupId: w.groups.club, clusterId })).toEqual({
        marked: 0,
      });
    }
    expect(shapeOf(await clustersOf(t, "dave", w.groups.other))).toEqual([[o.photoId]]);
  });
});

describe("besluit 10: geen lid", () => {
  it("kenmerken meteen weg, het kader blijft, het groepje is weg", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const { a, b, c } = await strangers(t, w);
    const big = (await clustersOf(t, "bob", w.groups.club)).find((x) => x.faces.length === 2)!;
    expect(await as.bob(t).mutation(facesApi.markNotMember, { groupId: w.groups.club, clusterId: big.clusterId })).toEqual(
      { marked: 2 },
    );
    expect(await storedVectors(t, [person(90), sameAs(90)])).toEqual([]);
    expect((await onPhoto(t, "alice", a)).faces.map((f) => f.box)).toEqual([LEFT]);
    expect((await onPhoto(t, "alice", b)).faces.map((f) => f.box)).toEqual([RIGHT]);
    expect(shapeOf(await clustersOf(t, "bob", w.groups.club))).toEqual([[c]]);
  });

  it("komt niet terug in een groepje na een nieuwe ronde, en een nieuwe foto van dezelfde persoon begint een nieuw groepje", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const { a, b, service } = await strangers(t, w);
    const big = (await clustersOf(t, "bob", w.groups.club)).find((x) => x.faces.length === 2)!;
    await as.bob(t).mutation(facesApi.markNotMember, { groupId: w.groups.club, clusterId: big.clusterId });
    await as.alice(t).mutation(api.photos.rotate, { photoId: a, rotation: 90, flipY: false });
    await settle(t, service);
    expect(shapeOf(await clustersOf(t, "bob", w.groups.club)).flat()).not.toContain(a);
    expect(await storedVectors(t, [person(90)])).toEqual([]);
    // Een nieuwe foto: geen open groepje met 90 meer, dus een eigen groepje.
    const fresh = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    service.set(fresh.photoId, [face(LEFT, sameAs(90))]);
    await settle(t, service);
    const after = shapeOf(await clustersOf(t, "bob", w.groups.club));
    expect(after).toContainEqual([fresh.photoId]);
    expect(after.flat()).not.toContain(b);
  });

  it("een lid met een referentie wordt nooit automatisch op een gemarkeerd gezicht gezet", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    const p = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    service.set(p.photoId, [face(LEFT, person(7))]);
    await settle(t, service);
    const clusterId = (await clustersOf(t, "bob", w.groups.club))[0]!.clusterId;
    await as.bob(t).mutation(facesApi.markNotMember, { groupId: w.groups.club, clusterId });
    // Later krijgt carol een referentie die op dat gezicht lijkt.
    await withReference(t, w, service, "carol", 7);
    await as.alice(t).mutation(api.photos.rotate, { photoId: p.photoId, rotation: 90, flipY: false });
    await settle(t, service);
    expect(await whoAt(t, "bob", p.photoId, LEFT)).toBeNull();
  });

  it("met de hand toewijzen kan wel, en haalt de markering weg", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await consent(t, "carol");
    const { c, service } = await strangers(t, w);
    const small = (await clustersOf(t, "bob", w.groups.club)).find((x) => x.faces.length === 1)!;
    await as.bob(t).mutation(facesApi.markNotMember, { groupId: w.groups.club, clusterId: small.clusterId });
    const faceId = await faceAt(t, "carol", c, MIDDLE);
    await as.carol(t).mutation(facesApi.assign, { photoId: c, userId: w.users.carol, faceId });
    await settle(t, service);
    expect(await whoAt(t, "bob", c, MIDDLE)).toBe(w.users.carol);
  });
});
