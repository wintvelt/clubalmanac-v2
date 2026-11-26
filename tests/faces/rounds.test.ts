import { describe, expect, it, vi } from "vitest";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { seedMember } from "../_helpers/membership";
import {
  as,
  clustersOf,
  consent,
  DAY,
  drainSoon,
  face,
  faceAt,
  facesApi,
  FakeService,
  FIXED_NOW,
  forget,
  HOUR,
  inClub,
  inOther,
  LEFT,
  newT,
  pendingScheduled,
  person,
  RIGHT,
  sameAs,
  seedPhoto,
  seedWorld,
  settle,
  useFacesEnv,
  whoAt,
  type T,
  type World,
} from "./_faces";

// WP43 besluit 15, fix-cyclus 1 bevinding 3 en 5 (audit WP43a); §A4.4, §A10 P8.
//   - Een run zonder nieuwe foto's en zonder nieuwe toewijzing met de hand doet
//     niets: geen claim. Ook niet na een nieuwe kring of een vervallen referentie.
//   - Oude foto's gaan alleen door de service na een toewijzing met de hand die
//     een referentie maakt, hooguit één ronde per 24 uur voor alle leden samen.
//     Een tweede toewijzing binnen die 24 uur wacht; hij gaat niet verloren.
//   - assignCluster met N foto's plant één beoordeling.
//   - Terugdraaien naar de verwerkte stand laat een foto open die om een andere
//     reden openstond.
//   - Drie keer mislukt blijft uit, ook na een nieuwe ronde en terugdraaien.

useFacesEnv();

function at(ms: number) {
  vi.setSystemTime(FIXED_NOW + ms);
}

/**
 * Twee oude foto's in de club met onbekende gezichten, 31 dagen later zonder
 * kenmerken. Op `old1` staat ook carol (persoon 30), op `old2` alice (persoon 31).
 */
async function oldPhotos(t: T, w: World, service: FakeService) {
  await consent(t, "carol");
  await consent(t, "alice");
  const old1 = await seedPhoto(t, w.users.bob, { albums: inClub(w) });
  const old2 = await seedPhoto(t, w.users.bob, { albums: inClub(w) });
  service
    .set(old1.photoId, [face(LEFT, person(90)), face(RIGHT, person(30))])
    .set(old2.photoId, [face(LEFT, person(91)), face(RIGHT, person(31))]);
  await settle(t, service);
  at(31 * DAY);
  await forget(t);
  return { old1: old1.photoId, old2: old2.photoId };
}

/** Een verse eigen foto van `who` (met kenmerken), en het gezicht erop als referentie. */
async function freshReference(t: T, w: World, service: FakeService, who: "carol" | "alice", v: number[]) {
  const own = await seedPhoto(t, w.users[who], { albums: inClub(w) });
  service.set(own.photoId, [face(LEFT, v)]);
  // Alleen de nieuwe foto verwerken.
  const first = await service.run(t);
  expect(first.claimed.map((c) => c.photoId)).toEqual([own.photoId]);
  const faceId = await faceAt(t, who, own.photoId, LEFT);
  await as[who](t).mutation(facesApi.assign, { photoId: own.photoId, userId: w.users[who], faceId });
  return own.photoId;
}

const claimedIds = (r: { claimed: { photoId: Id<"photos"> }[] }) => r.claimed.map((c) => c.photoId).sort();

describe("besluit 15: zonder toewijzing met de hand geen ronde", () => {
  it("een lege run claimt niets", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await oldPhotos(t, w, service);
    await drainSoon(t);
    expect((await service.run(t)).claimed).toEqual([]);
  });

  it("een oude foto in een album van een nieuwe groep: geen ronde", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    const { old1 } = await oldPhotos(t, w, service);
    await seedMember(t, { groupId: w.groups.other, userId: w.users.bob });
    await as.bob(t).mutation(api.albums.addPhoto, { albumId: w.albums.other, photoId: old1 });
    await drainSoon(t);
    expect((await service.run(t)).claimed).toEqual([]);
  });

  it("een lid met toestemming komt bij de groep: geen ronde", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await oldPhotos(t, w, service);
    await consent(t, "erin");
    const inviteId = await t.run(async (ctx) =>
      ctx.db.insert("invites", {
        email: "erin@x.com",
        invitedBy: w.users.bob,
        groupId: w.groups.club,
        role: "member",
        token: "t-erin",
        status: "pending",
        expiresAt: Date.now() + 7 * DAY,
        createdAt: Date.now(),
      }),
    );
    await as.erin(t).mutation(api.invites.accept, { inviteId });
    expect(await as.erin(t).query(facesApi.consentingMembers, { groupId: w.groups.club })).not.toEqual([]);
    await drainSoon(t);
    expect((await service.run(t)).claimed).toEqual([]);
  });

  it("een referentie vervalt (haar foto weg): geen ronde", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await oldPhotos(t, w, service);
    const own = await freshReference(t, w, service, "carol", sameAs(30));
    await settle(t, service);
    at(31 * DAY + 2 * DAY);
    await as.carol(t).mutation(api.photos.remove, { photoId: own });
    await drainSoon(t);
    expect((await service.run(t)).claimed).toEqual([]);
  });
});

describe("besluit 15: hooguit één ronde per 24 uur", () => {
  it("de eerste toewijzing geeft een ronde over de oude foto's; een tweede op dezelfde dag wacht tot de 24 uur om zijn", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    const { old1, old2 } = await oldPhotos(t, w, service);
    await freshReference(t, w, service, "carol", sameAs(30));
    await drainSoon(t);
    const round1 = await service.run(t);
    expect(claimedIds(round1)).toEqual([old1, old2].sort());
    expect(await whoAt(t, "bob", old1, RIGHT)).toBe(w.users.carol);
    // Een uur later: alice krijgt een referentie. Nog geen ronde.
    at(31 * DAY + HOUR);
    await freshReference(t, w, service, "alice", sameAs(31));
    await drainSoon(t);
    expect((await service.run(t)).claimed).toEqual([]);
    expect(await whoAt(t, "bob", old2, RIGHT)).toBeNull();
    // Na 24 uur komt de ronde alsnog, één keer.
    vi.advanceTimersByTime(24 * HOUR);
    await drainSoon(t);
    const round2 = await service.run(t);
    expect(claimedIds(round2)).toContain(old2);
    expect(await whoAt(t, "bob", old2, RIGHT)).toBe(w.users.alice);
    expect((await service.run(t)).claimed).toEqual([]);
  });

  it("de foto met het aangewezen gezicht zonder kenmerken gaat meteen, ook als de ronde moet wachten", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    const { old1, old2 } = await oldPhotos(t, w, service);
    await freshReference(t, w, service, "carol", sameAs(30));
    await drainSoon(t);
    await service.run(t); // ronde 1
    at(31 * DAY + HOUR);
    // alice wijst haar gezicht op old2 aan: dat gezicht heeft geen kenmerken meer.
    const faceId = await faceAt(t, "alice", old2, RIGHT);
    await as.alice(t).mutation(facesApi.assign, { photoId: old2, userId: w.users.alice, faceId });
    await drainSoon(t);
    const now = await service.run(t);
    expect(claimedIds(now)).toEqual([old2]);
    expect(claimedIds(now)).not.toContain(old1);
  });
});

describe("assignCluster: één beoordeling voor N foto's", () => {
  it("een groepje van vier foto's plant hooguit één functie", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await consent(t, "carol");
    for (let i = 0; i < 4; i++) {
      const p = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
      service.set(p.photoId, [face(LEFT, i === 0 ? person(40) : sameAs(40))]);
    }
    await settle(t, service);
    expect(await pendingScheduled(t)).toBe(0);
    const cluster = (await clustersOf(t, "bob", w.groups.club))[0]!;
    expect(cluster.faces).toHaveLength(4);
    const res = await as.bob(t).mutation(facesApi.assignCluster, {
      groupId: w.groups.club,
      clusterId: cluster.clusterId,
      userId: w.users.carol,
    });
    expect(res).toEqual({ assigned: 4 });
    expect(await pendingScheduled(t)).toBeLessThanOrEqual(1);
  });
});

describe("P8: terugdraaien laat een andere reden staan", () => {
  it("een foto die in een ronde staat, blijft open na draaien en terugdraaien", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    const { old1 } = await oldPhotos(t, w, service);
    await freshReference(t, w, service, "carol", sameAs(30));
    await drainSoon(t);
    await as.bob(t).mutation(api.photos.rotate, { photoId: old1, rotation: 90, flipY: false });
    await as.bob(t).mutation(api.photos.rotate, { photoId: old1, rotation: 270, flipY: false });
    const round = await service.run(t);
    expect(claimedIds(round)).toContain(old1);
  });
});

describe("drie keer mislukt blijft uit", () => {
  async function failedThrice(t: T, w: World, service: FakeService) {
    const bad = await seedPhoto(t, w.users.bob, { albums: inClub(w) });
    service.failing.add(bad.photoId);
    for (let i = 0; i < 3; i++) await service.run(t);
    expect((await service.run(t)).claimed).toEqual([]);
    return bad.photoId;
  }

  it("ook na een nieuwe ronde", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    const { old1 } = await oldPhotos(t, w, service);
    const bad = await failedThrice(t, w, service);
    await freshReference(t, w, service, "carol", sameAs(30));
    await drainSoon(t);
    const round = await service.run(t);
    expect(claimedIds(round)).toContain(old1);
    expect(claimedIds(round)).not.toContain(bad);
  });

  it("ook na draaien en terugdraaien naar die stand", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    const bad = await failedThrice(t, w, service);
    await as.bob(t).mutation(api.photos.rotate, { photoId: bad, rotation: 90, flipY: false });
    await as.bob(t).mutation(api.photos.rotate, { photoId: bad, rotation: 270, flipY: false });
    await drainSoon(t);
    expect((await service.run(t)).claimed).toEqual([]);
  });
});

// --- heraudit (mini-cyclus) ----------------------------------------------------------

type Job = { name: string; args: unknown[]; scheduledTime: number; state: { kind: string } };

async function jobs(t: T): Promise<Job[]> {
  return await t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()) as unknown as Job[]);
}

const forUser = (j: Job, userId: string) => JSON.stringify(j.args).includes(userId);
const pending = (j: Job) => j.state.kind === "pending" || j.state.kind === "inProgress";

describe("N1: uitgestelde rondes en beoordelingen worden ontdubbeld", () => {
  it("vier toewijzingen voor hetzelfde lid binnen 24 uur: hooguit één geplande ronde en één beoordeling", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await oldPhotos(t, w, service);
    // Ronde 1, door alice.
    await freshReference(t, w, service, "alice", sameAs(31));
    await drainSoon(t);
    await service.run(t);
    // Een uur later: carol wijst vier keer een verse referentie aan, zonder dat er iets tussendoor loopt.
    at(31 * DAY + HOUR);
    const own = [];
    for (let i = 0; i < 4; i++) {
      const p = await seedPhoto(t, w.users.carol, { albums: inClub(w) });
      service.set(p.photoId, [face(LEFT, sameAs(30))]);
      own.push(p.photoId);
    }
    await service.run(t);
    const before = new Set((await jobs(t)).map((j) => JSON.stringify(j)));
    for (const photoId of own) {
      const faceId = await faceAt(t, "carol", photoId, LEFT);
      await as.carol(t).mutation(facesApi.assign, { photoId, userId: w.users.carol, faceId });
    }
    const pendingUser = (await jobs(t)).filter(
      (j) => pending(j) && j.name.endsWith("reassessUser") && forUser(j, w.users.carol),
    );
    expect(pendingUser.length, "beoordelingen van carol die nog moeten lopen").toBeLessThanOrEqual(1);
    await drainSoon(t);
    const all = await jobs(t);
    const later = all.filter(
      (j) => pending(j) && j.name.endsWith("reassessUser") && forUser(j, w.users.carol) && j.scheduledTime > Date.now(),
    );
    expect(later.length, "uitgestelde rondes voor carol").toBeLessThanOrEqual(1);
    const newPhotoJobs = all.filter((j) => j.name.endsWith("reassessPhotos") && !before.has(JSON.stringify(j)));
    expect(newPhotoJobs.length, "beoordelingen in Convex gepland voor de vier toewijzingen").toBeLessThanOrEqual(1);
  });
});

describe("N2: de poort van 24 uur hangt niet aan een foto", () => {
  it("de foto's van de vorige ronde weg: de volgende ronde wacht toch tot de 24 uur om zijn", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    // Een oude foto in Ander, met carol erop; carol zit ook in Ander.
    await seedMember(t, { groupId: w.groups.other, userId: w.users.carol });
    const old3 = await seedPhoto(t, w.users.dave, { albums: inOther(w) });
    service.set(old3.photoId, [face(LEFT, person(92)), face(RIGHT, person(30))]);
    const { old1, old2 } = await oldPhotos(t, w, service);
    // Ronde 1 door alice (alleen de club): old1 en old2.
    await freshReference(t, w, service, "alice", sameAs(31));
    await drainSoon(t);
    const round1 = await service.run(t);
    expect(claimedIds(round1)).toEqual([old1, old2].sort());
    // De foto's van ronde 1 gaan weg.
    await as.bob(t).mutation(api.photos.remove, { photoId: old1 });
    await as.bob(t).mutation(api.photos.remove, { photoId: old2 });
    // Een uur later: carol wijst een referentie aan. Geen ronde nu.
    at(31 * DAY + HOUR);
    await freshReference(t, w, service, "carol", sameAs(30));
    await drainSoon(t);
    expect((await service.run(t)).claimed).toEqual([]);
    // Na de 24 uur wel.
    vi.advanceTimersByTime(24 * HOUR);
    await drainSoon(t);
    expect(claimedIds(await service.run(t))).toContain(old3.photoId);
  });
});

describe("N1 (heraudit fix-cyclus 2): ook met tussendoor laten lopen", () => {
  it("vier toewijzingen met drainSoon ertussen: hooguit één uitgestelde ronde voor carol", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await oldPhotos(t, w, service);
    await freshReference(t, w, service, "alice", sameAs(31));
    await drainSoon(t);
    await service.run(t);
    at(31 * DAY + HOUR);
    const own = [];
    for (let i = 0; i < 4; i++) {
      const p = await seedPhoto(t, w.users.carol, { albums: inClub(w) });
      service.set(p.photoId, [face(LEFT, sameAs(30))]);
      own.push(p.photoId);
    }
    await service.run(t);
    for (const photoId of own) {
      const faceId = await faceAt(t, "carol", photoId, LEFT);
      await as.carol(t).mutation(facesApi.assign, { photoId, userId: w.users.carol, faceId });
      await drainSoon(t);
    }
    const later = (await jobs(t)).filter(
      (j) => pending(j) && j.name.endsWith("reassessUser") && forUser(j, w.users.carol) && j.scheduledTime > Date.now(),
    );
    expect(later.length, "uitgestelde rondes voor carol").toBeLessThanOrEqual(1);
    // En die ene komt na de 24 uur.
    vi.advanceTimersByTime(24 * HOUR);
    await drainSoon(t);
    expect((await service.run(t)).claimed.length).toBeGreaterThan(0);
  });

  it("een openstaande beoordeling zonder ronde, dan een nieuwe referentie: de ronde gaat niet verloren", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await consent(t, "carol");
    // Oude foto in de club met carol erop (persoon 30), en carols eerste referentie, op T0.
    const old = await seedPhoto(t, w.users.bob, { albums: inClub(w) });
    service.set(old.photoId, [face(LEFT, person(92)), face(RIGHT, person(77))]);
    const ref1 = await seedPhoto(t, w.users.carol, { albums: inClub(w) });
    service.set(ref1.photoId, [face(LEFT, person(30))]);
    await settle(t, service);
    const f1 = await faceAt(t, "carol", ref1.photoId, LEFT);
    await as.carol(t).mutation(facesApi.assign, { photoId: ref1.photoId, userId: w.users.carol, faceId: f1 });
    await settle(t, service);
    // Ruim een dag later is "old" verlopen; op "old" staat (rechts) eigenlijk carol als persoon 30.
    at(31 * DAY);
    await forget(t);
    service.set(old.photoId, [face(LEFT, person(92)), face(RIGHT, sameAs(30))]);
    const ref2 = await seedPhoto(t, w.users.carol, { albums: inClub(w) });
    service.set(ref2.photoId, [face(LEFT, sameAs(30))]);
    expect(claimedIds(await service.run(t))).toEqual([ref2.photoId]);
    // Een beoordeling zonder ronde: haar eerste referentie vervalt (foto weg). Niet laten lopen.
    await as.carol(t).mutation(api.photos.remove, { photoId: ref1.photoId });
    // Meteen daarna een nieuwe referentie, die wel een ronde mag geven.
    const f2 = await faceAt(t, "carol", ref2.photoId, LEFT);
    await as.carol(t).mutation(facesApi.assign, { photoId: ref2.photoId, userId: w.users.carol, faceId: f2 });
    await drainSoon(t);
    const round = await service.run(t);
    expect(claimedIds(round)).toContain(old.photoId);
    expect(await whoAt(t, "bob", old.photoId, RIGHT)).toBe(w.users.carol);
  });
});
