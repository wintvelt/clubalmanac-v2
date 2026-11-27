import { describe, expect, it } from "vitest";
import type { FunctionReference } from "convex/server";
import { api, internal } from "../../convex/_generated/api";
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

// WP43 fix-cyclus 4 (hercheck red-team, heraudit deel b); §A4.1, besluit 18.
//   N1: een gezicht dat nu bij een ander lid hoort (automatisch of met de hand)
//       kan een lid niet claimen, ook niet herhaald; er komt nooit een
//       referentie van. Het lid zelf kan zijn eigen automatische gezicht wel
//       claimen. De oprichter haalt een automatische toewijzing weg, niet een
//       eigen beslissing van het lid.
//   N3: "geen lid" wordt nooit een referentie, ook via assign → unassign → assign.
//   N4: het oordeel "lijkt niet op de rest" telt alleen referenties die voor die
//       foto gelden.
//   N6: het oordeel hoort bij het gezicht op die plek; na een nieuwe ronde met
//       een ander gezicht daar wordt opnieuw vergeleken.
//   R3: faces.sample hooguit 10 foto's.

useFacesEnv();

function unit(v: number[]): number[] {
  const n = Math.sqrt(v.reduce((a, x) => a + x * x, 0));
  return v.map((x) => x / n);
}
/** a·e_i + b·e_j, genormaliseerd. */
function mix(i: number, a: number, j: number, b: number): number[] {
  const v = new Array<number>(128).fill(0);
  v[i] = a;
  v[j] = b;
  return unit(v);
}
function variant(i: number, k: number): number[] {
  const v = person(i).map((x) => x * 0.97);
  v[(i + 16 + k) % 128] = Math.sqrt(1 - 0.97 * 0.97);
  return v;
}

async function selfRef(t: T, w: World, service: FakeService, who: "carol" | "alice", v: number[], albums = inClub(w)) {
  const p = await seedPhoto(t, w.users[who], { albums });
  service.set(p.photoId, [face(LEFT, v)]);
  await settle(t, service);
  const faceId = await faceAt(t, who, p.photoId, LEFT);
  await as[who](t).mutation(facesApi.assign, { photoId: p.photoId, userId: w.users[who], faceId });
  await settle(t, service);
  return p.photoId;
}

async function founderRef(
  t: T,
  w: World,
  service: FakeService,
  founder: "bob" | "dave",
  userId: Id<"users">,
  v: number[],
  albums: { albumId: Id<"albums">; groupId: Id<"groups"> }[],
) {
  const p = await seedPhoto(t, w.users[founder], { albums });
  service.set(p.photoId, [face(LEFT, v)]);
  await settle(t, service);
  const faceId = await faceAt(t, founder, p.photoId, LEFT);
  await as[founder](t).mutation(facesApi.assign, { photoId: p.photoId, userId, faceId });
  await settle(t, service);
  return p.photoId;
}

async function recognized(t: T, w: World, service: FakeService, v: number[], albums = inClub(w), viewer: Who = "bob") {
  const p = await seedPhoto(t, w.users.bob, { albums });
  service.set(p.photoId, [face(LEFT, v)]);
  await settle(t, service);
  return await whoAt(t, viewer, p.photoId, LEFT);
}

/** carol met een referentie; een foto van bob waarop carol automatisch staat (links). */
async function autoCarol(t: T, w: World, service: FakeService, v = sameAs(7)) {
  await consent(t, "carol");
  await consent(t, "alice");
  await selfRef(t, w, service, "carol", person(7));
  const p = await seedPhoto(t, w.users.bob, { albums: inClub(w) });
  service.set(p.photoId, [face(LEFT, v), face(RIGHT, person(60))]);
  await settle(t, service);
  expect(await whoAt(t, "bob", p.photoId, LEFT)).toBe(w.users.carol);
  return p.photoId;
}

describe("N1, besluit 18: andermans gezicht", () => {
  it("herhaald claimen van carols automatische gezicht: steeds MEMBER_DECIDED, nooit een referentie", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    const p = await autoCarol(t, w, service);
    const faceId = await faceAt(t, "alice", p, LEFT);
    for (let i = 0; i < 3; i++) {
      await expectCode(
        as.alice(t).mutation(facesApi.assign, { photoId: p, userId: w.users.alice, faceId }),
        "MEMBER_DECIDED",
      );
    }
    // Ook na "staat erop" zonder gezicht en dan weer met gezicht.
    await as.alice(t).mutation(facesApi.assign, { photoId: p, userId: w.users.alice });
    await expectCode(
      as.alice(t).mutation(facesApi.assign, { photoId: p, userId: w.users.alice, faceId }),
      "MEMBER_DECIDED",
    );
    await settle(t, service);
    expect(await whoAt(t, "bob", p, LEFT)).toBe(w.users.carol);
    expect(await recognized(t, w, service, sameAs(7))).toBe(w.users.carol);
  });

  it("een gezicht dat carol met de hand aanwees: alice kan het niet claimen", async () => {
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
  });

  it("nadat carol zegt 'dit ben ik niet', kan alice het gezicht wel claimen", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    const p = await autoCarol(t, w, service);
    await as.carol(t).mutation(facesApi.unassign, { photoId: p, userId: w.users.carol });
    const faceId = await faceAt(t, "alice", p, LEFT);
    await as.alice(t).mutation(facesApi.assign, { photoId: p, userId: w.users.alice, faceId });
    expect(await whoAt(t, "bob", p, LEFT)).toBe(w.users.alice);
  });

  it("de oprichter haalt een automatische toewijzing weg; daarna kan alice claimen", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    const p = await autoCarol(t, w, service);
    await as.bob(t).mutation(facesApi.unassign, { photoId: p, userId: w.users.carol });
    expect(await whoAt(t, "bob", p, LEFT)).toBeNull();
    const faceId = await faceAt(t, "alice", p, LEFT);
    await as.alice(t).mutation(facesApi.assign, { photoId: p, userId: w.users.alice, faceId });
    expect(await whoAt(t, "bob", p, LEFT)).toBe(w.users.alice);
  });

  it("de oprichter haalt een eigen beslissing van carol niet weg (besluit 12)", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await consent(t, "carol");
    const p = await selfRef(t, w, service, "carol", person(7));
    await expectCode(as.bob(t).mutation(facesApi.unassign, { photoId: p, userId: w.users.carol }), "MEMBER_DECIDED");
    expect(await whoAt(t, "bob", p, LEFT)).toBe(w.users.carol);
  });

  it("carol kan haar eigen automatische gezicht claimen; het wordt een referentie", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    // Automatisch carol (cosinus 0,7 met haar referentie), met een eigen richting (persoon 70).
    const v = mix(7, 0.7, 70, 0.714);
    const p = await autoCarol(t, w, service, v);
    const faceId = await faceAt(t, "carol", p, LEFT);
    await as.carol(t).mutation(facesApi.assign, { photoId: p, userId: w.users.carol, faceId });
    await settle(t, service);
    // Lijkt alleen op het geclaimde gezicht (0,84), niet op haar eerste referentie (0,2).
    expect(await recognized(t, w, service, mix(7, 0.2, 70, 0.98))).toBe(w.users.carol);
  });
});

describe("N3: 'geen lid' blijft 'nooit een referentie'", () => {
  it("ook via assign → unassign → assign", async () => {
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
    await as.carol(t).mutation(facesApi.unassign, { photoId: p.photoId, userId: w.users.carol });
    await settle(t, service);
    const again = await faceAt(t, "carol", p.photoId, LEFT);
    await as.carol(t).mutation(facesApi.assign, { photoId: p.photoId, userId: w.users.carol, faceId: again });
    await settle(t, service);
    expect(await whoAt(t, "bob", p.photoId, LEFT)).toBe(w.users.carol);
    expect(await recognized(t, w, service, sameAs(52))).toBeNull();
  });
});

describe("N4: het oordeel telt alleen referenties die voor die foto gelden", () => {
  it("referenties van de oprichter in de club houden een eigen referentie van carol in Ander niet tegen", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await seedMember(t, { groupId: w.groups.other, userId: w.users.carol });
    await consent(t, "carol");
    for (let k = 0; k < 3; k++) await founderRef(t, w, service, "bob", w.users.carol, variant(50, k), inClub(w));
    // carol wijst zichzelf aan op een foto in Ander: niets van de club telt daar.
    await selfRef(t, w, service, "carol", person(7), inOther(w));
    expect(await recognized(t, w, service, sameAs(7), inOther(w), "dave")).toBe(w.users.carol);
  });

  it("referenties van de oprichter in Ander laten een vreemd gezicht in de club niet door", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await seedMember(t, { groupId: w.groups.other, userId: w.users.carol });
    await consent(t, "carol");
    // Eerst twee referenties door dave in Ander (persoon 50), dan drie eigen van carol (persoon 7).
    for (let k = 0; k < 2; k++) await founderRef(t, w, service, "dave", w.users.carol, variant(50, k), inOther(w));
    for (let k = 0; k < 3; k++) await selfRef(t, w, service, "carol", variant(7, k));
    // bob wijst in de club een gezicht van persoon 50 aan als carol: in de club telt dat alleen
    // tegen carols eigen referenties (persoon 7), dus geen referentie.
    await founderRef(t, w, service, "bob", w.users.carol, variant(50, 5), inClub(w));
    expect(await recognized(t, w, service, sameAs(50), inClub(w), "bob")).toBeNull();
  });
});

describe("N6: het oordeel hoort bij het gezicht op die plek", () => {
  it("na draaien staat er een ander gezicht op die plek: opnieuw vergeleken", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await consent(t, "carol");
    for (let k = 0; k < 3; k++) await selfRef(t, w, service, "carol", variant(7, k));
    // Een vierde, die lijkt: een referentie.
    const p = await selfRef(t, w, service, "carol", variant(7, 6));
    // Na draaien vindt de service op die plek een ander gezicht (persoon 53).
    service.set(p, [face(LEFT, person(53))]);
    await as.carol(t).mutation(api.photos.rotate, { photoId: p, rotation: 90, flipY: false });
    await settle(t, service);
    expect(await whoAt(t, "bob", p, LEFT)).toBe(w.users.carol); // de beslissing blijft
    expect(await recognized(t, w, service, sameAs(53))).toBeNull(); // maar geen referentie
  });
});

describe("R3: faces.sample hooguit 10 foto's", () => {
  it("ook als er om meer gevraagd wordt", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await consent(t, "carol");
    for (let i = 0; i < 15; i++) {
      const p = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
      await as.carol(t).mutation(facesApi.assign, { photoId: p.photoId, userId: w.users.carol });
    }
    const ref = (internal as unknown as { faces: { sample: FunctionReference<"action", "internal"> } }).faces.sample;
    const out = (await t.action(ref, { userId: w.users.carol, limit: 50 })) as unknown[];
    expect(out.length).toBeLessThanOrEqual(10);
    expect(out.length).toBeGreaterThan(0);
  });
});
