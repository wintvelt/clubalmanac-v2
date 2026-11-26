import { describe, expect, it } from "vitest";
import type { Id } from "../../convex/_generated/dataModel";
import { seedMember } from "../_helpers/membership";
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
  newT,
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

// WP43 besluit 16 (red-team), §A4.1, §A13.
//   16a: met al minstens 3 referenties telt een nieuw aangewezen gezicht alleen
//        als referentie als het op een daarvan lijkt; de toewijzing aan die foto
//        blijft. Een gezicht met "geen lid" wordt nooit een referentie.
//   16b: een gezicht dat lid C zelf aanwees, kan een ander lid niet overnemen
//        (MEMBER_DECIDED); een automatisch aan C gegeven gezicht wel, maar dat
//        wordt dan geen referentie.
//   16c: een referentie van de oprichter van G telt alleen in G; een
//        referentie van het lid zelf in al zijn groepen. Ook bij assignCluster.

useFacesEnv();

/** Persoon i op een andere foto, net anders: cosinus 0,97 met `person(i)`, ±0,94 onderling. */
function variant(i: number, k: number): number[] {
  const v = person(i).map((x) => x * 0.97);
  v[(i + 16 + k) % 128] = Math.sqrt(1 - 0.97 * 0.97);
  return v;
}

/** `who` wijst zichzelf aan op een nieuwe foto van zichzelf in `albums`. */
async function selfRef(
  t: T,
  w: World,
  service: FakeService,
  who: Who & ("carol" | "alice"),
  v: number[],
  albums = inClub(w),
): Promise<Id<"photos">> {
  const p = await seedPhoto(t, w.users[who], { albums });
  service.set(p.photoId, [face(LEFT, v)]);
  await settle(t, service);
  const faceId = await faceAt(t, who, p.photoId, LEFT);
  await as[who](t).mutation(facesApi.assign, { photoId: p.photoId, userId: w.users[who], faceId });
  await settle(t, service);
  return p.photoId;
}

/** Een nieuwe foto in de club met dit gezicht; wie staat erop volgens bob. */
async function recognized(t: T, w: World, service: FakeService, v: number[], albums = inClub(w), viewer: Who = "bob") {
  const p = await seedPhoto(t, w.users.bob, { albums });
  service.set(p.photoId, [face(LEFT, v)]);
  await settle(t, service);
  return await whoAt(t, viewer, p.photoId, LEFT);
}

describe("16a: een nieuwe referentie die niet lijkt", () => {
  it("met 3 referenties: een vreemd gezicht blijft op die foto van het lid, maar wordt geen referentie", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await consent(t, "carol");
    for (let k = 0; k < 3; k++) await selfRef(t, w, service, "carol", variant(7, k));
    const odd = await selfRef(t, w, service, "carol", person(50));
    expect(await whoAt(t, "bob", odd, LEFT)).toBe(w.users.carol);
    expect(await recognized(t, w, service, sameAs(50))).toBeNull();
    // Een gezicht dat wel lijkt, telt nog gewoon.
    expect(await recognized(t, w, service, sameAs(7))).toBe(w.users.carol);
  });

  it("met 3 referenties: een nieuw gezicht dat wel lijkt, telt als referentie", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await consent(t, "carol");
    for (let k = 0; k < 3; k++) await selfRef(t, w, service, "carol", variant(7, k));
    // Lijkt op variant(7,0) (cosinus ±0,94), en voegt een eigen richting toe.
    const extra = variant(7, 5);
    await selfRef(t, w, service, "carol", extra);
    expect(await recognized(t, w, service, extra)).toBe(w.users.carol);
  });

  it("met minder dan 3 referenties telt een nieuwe nog altijd mee", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await consent(t, "carol");
    await selfRef(t, w, service, "carol", variant(7, 0));
    await selfRef(t, w, service, "carol", person(50));
    expect(await recognized(t, w, service, sameAs(50))).toBe(w.users.carol);
  });

  it("geldt ook voor een referentie van de oprichter", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await consent(t, "carol");
    for (let k = 0; k < 3; k++) await selfRef(t, w, service, "carol", variant(7, k));
    const p = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    service.set(p.photoId, [face(LEFT, person(51))]);
    await settle(t, service);
    const faceId = await faceAt(t, "bob", p.photoId, LEFT);
    await as.bob(t).mutation(facesApi.assign, { photoId: p.photoId, userId: w.users.carol, faceId });
    await settle(t, service);
    expect(await whoAt(t, "bob", p.photoId, LEFT)).toBe(w.users.carol);
    expect(await recognized(t, w, service, sameAs(51))).toBeNull();
  });

  it("'dit ben ik' op een gezicht met 'geen lid': op die foto wel, als referentie nooit", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await consent(t, "carol");
    const p = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    service.set(p.photoId, [face(LEFT, person(52))]);
    await settle(t, service);
    const clusterId = (await clustersOf(t, "bob", w.groups.club))[0]!.clusterId;
    await as.bob(t).mutation(facesApi.markNotMember, { groupId: w.groups.club, clusterId });
    const faceId = await faceAt(t, "carol", p.photoId, LEFT);
    await as.carol(t).mutation(facesApi.assign, { photoId: p.photoId, userId: w.users.carol, faceId });
    await settle(t, service);
    expect(await whoAt(t, "bob", p.photoId, LEFT)).toBe(w.users.carol);
    expect(await recognized(t, w, service, sameAs(52))).toBeNull();
  });
});

describe("16b: andermans gezicht", () => {
  it("een gezicht dat carol zelf aanwees, kan alice niet overnemen (MEMBER_DECIDED); niets verandert", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await consent(t, "carol");
    await consent(t, "alice");
    const p = await selfRef(t, w, service, "carol", person(7));
    const faceId = await faceAt(t, "alice", p, LEFT);
    await expectCode(
      as.alice(t).mutation(facesApi.assign, { photoId: p, userId: w.users.alice, faceId }),
      "MEMBER_DECIDED",
    );
    expect(await whoAt(t, "bob", p, LEFT)).toBe(w.users.carol);
    // En alice wordt er niet mee herkend.
    expect(await recognized(t, w, service, sameAs(7))).toBe(w.users.carol);
  });

  it("carol zelf kan haar gezicht weer weghalen", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await consent(t, "carol");
    const p = await selfRef(t, w, service, "carol", person(7));
    await as.carol(t).mutation(facesApi.unassign, { photoId: p, userId: w.users.carol });
    expect(await whoAt(t, "bob", p, LEFT)).toBeNull();
  });

  it("een gezicht dat automatisch aan carol is gegeven, mag alice als het hare aanwijzen; het wordt geen referentie", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await consent(t, "carol");
    await consent(t, "alice");
    await selfRef(t, w, service, "carol", person(7));
    const p = await seedPhoto(t, w.users.bob, { albums: inClub(w) });
    service.set(p.photoId, [face(LEFT, sameAs(7)), face(RIGHT, person(60))]);
    await settle(t, service);
    expect(await whoAt(t, "bob", p.photoId, LEFT)).toBe(w.users.carol);
    const faceId = await faceAt(t, "alice", p.photoId, LEFT);
    await as.alice(t).mutation(facesApi.assign, { photoId: p.photoId, userId: w.users.alice, faceId });
    await settle(t, service);
    expect(await whoAt(t, "bob", p.photoId, LEFT)).toBe(w.users.alice);
    // Een nieuwe foto van "7" blijft carol, niet alice.
    expect(await recognized(t, w, service, sameAs(7))).toBe(w.users.carol);
  });
});

describe("16c: de kring van een referentie", () => {
  async function carolInBoth(t: T, w: World) {
    await seedMember(t, { groupId: w.groups.other, userId: w.users.carol });
    await consent(t, "carol");
  }

  it("een referentie van de oprichter van de club telt niet in Ander", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await carolInBoth(t, w);
    const p = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    service.set(p.photoId, [face(LEFT, person(7))]);
    await settle(t, service);
    const faceId = await faceAt(t, "bob", p.photoId, LEFT);
    await as.bob(t).mutation(facesApi.assign, { photoId: p.photoId, userId: w.users.carol, faceId });
    await settle(t, service);
    expect(await recognized(t, w, service, sameAs(7), inClub(w), "bob")).toBe(w.users.carol);
    expect(await recognized(t, w, service, sameAs(7), inOther(w), "dave")).toBeNull();
  });

  it("een referentie van carol zelf telt in al haar groepen", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await carolInBoth(t, w);
    await selfRef(t, w, service, "carol", person(7));
    expect(await recognized(t, w, service, sameAs(7), inOther(w), "dave")).toBe(w.users.carol);
  });

  it("ook bij assignCluster: alleen in de groep van de oprichter", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await carolInBoth(t, w);
    for (let i = 0; i < 2; i++) {
      const p = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
      service.set(p.photoId, [face(LEFT, i === 0 ? person(7) : sameAs(7))]);
    }
    await settle(t, service);
    const clusterId = (await clustersOf(t, "bob", w.groups.club))[0]!.clusterId;
    await as.bob(t).mutation(facesApi.assignCluster, { groupId: w.groups.club, clusterId, userId: w.users.carol });
    await settle(t, service);
    expect(await recognized(t, w, service, variant(7, 1), inClub(w), "bob")).toBe(w.users.carol);
    expect(await recognized(t, w, service, variant(7, 2), inOther(w), "dave")).toBeNull();
  });
});
