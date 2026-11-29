import { describe, expect, it } from "vitest";
import { ConvexError } from "convex/values";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { seedMember } from "../_helpers/membership";
import {
  as,
  caught,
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
  type Who,
  type World,
} from "./_faces";

// WP43 besluit 7 en 8; invariant 15; §A4 (correcties), §A8.
//   Met de hand toewijzen of weghalen: het lid zelf (met toegang tot de foto
//   en toestemming), of de oprichter van een groep waarin de foto staat, aan
//   een lid van die groep met toestemming. Elke andere vrager: dezelfde
//   NOT_MEMBER, die niets verraadt.
//   Het lid heeft het laatste woord (A-keuze 7: in beide richtingen,
//   MEMBER_DECIDED). Tussen twee oprichters geldt de laatste (A-keuze 8).
//   Een beslissing met de hand overleeft elke run (A-invariant 3).

useFacesEnv();

async function assign(t: T, who: Who, photoId: Id<"photos">, userId: Id<"users">, faceId?: string) {
  await as[who](t).mutation(facesApi.assign, { photoId, userId, ...(faceId ? { faceId } : {}) });
}
async function unassign(t: T, who: Who, photoId: Id<"photos">, userId: Id<"users">) {
  await as[who](t).mutation(facesApi.unassign, { photoId, userId });
}

/** Een verwerkte foto in de club met twee onbekende gezichten; carol en alice met toestemming. */
async function clubPhoto(t: T, w: World, service = new FakeService()) {
  await consent(t, "carol");
  await consent(t, "alice");
  const { photoId } = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
  service.set(photoId, [face(LEFT, person(20)), face(RIGHT, person(21))]);
  await settle(t, service);
  return { photoId, service };
}

describe("het lid zelf", () => {
  it("zet zich op een foto waar hij toegang toe heeft; de groep ziet het", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const { photoId } = await clubPhoto(t, w);
    await assign(t, "carol", photoId, w.users.carol);
    expect(await photosOf(t, "carol", w.users.carol)).toEqual([photoId]);
    expect(await photosOf(t, "bob", w.users.carol)).toEqual([photoId]);
    expect(await peopleOn(t, "alice", photoId)).toEqual([w.users.carol]);
  });

  it("wijst een gezicht aan: dat gezicht is van hem", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const { photoId } = await clubPhoto(t, w);
    const faceId = await faceAt(t, "carol", photoId, RIGHT);
    await assign(t, "carol", photoId, w.users.carol, faceId);
    expect(await whoAt(t, "bob", photoId, RIGHT)).toBe(w.users.carol);
    expect(await whoAt(t, "bob", photoId, LEFT)).toBeNull();
  });

  it("haalt zich eraf, ook als de service hem vond", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await withReference(t, w, service, "carol", 7);
    const { photoId } = await seedPhoto(t, w.users.bob, { albums: inClub(w) });
    service.set(photoId, [face(LEFT, sameAs(7))]);
    await settle(t, service);
    expect(await photosOf(t, "bob", w.users.carol)).toContain(photoId);
    await unassign(t, "carol", photoId, w.users.carol);
    expect(await photosOf(t, "bob", w.users.carol)).not.toContain(photoId);
    expect(await whoAt(t, "bob", photoId, LEFT)).toBeNull();
  });

  it("geen toegang tot de foto: NOT_MEMBER, gelijk aan een onbekende foto", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await consent(t, "carol");
    const { photoId } = await seedPhoto(t, w.users.dave, { albums: inOther(w) });
    const gone = await seedPhoto(t, w.users.carol, { albums: inClub(w) });
    await as.carol(t).mutation(api.photos.remove, { photoId: gone.photoId });
    const a = await caught(as.carol(t).mutation(facesApi.assign, { photoId, userId: w.users.carol }));
    const b = await caught(as.carol(t).mutation(facesApi.assign, { photoId: gone.photoId, userId: w.users.carol }));
    expect(a).toBeInstanceOf(ConvexError);
    expect((a as ConvexError<{ code: string }>).data).toEqual({ code: "NOT_MEMBER" });
    expect((b as ConvexError<{ code: string }>).data).toEqual((a as ConvexError<{ code: string }>).data);
    await expectCode(as.carol(t).mutation(facesApi.unassign, { photoId, userId: w.users.carol }), "NOT_MEMBER");
  });
});

describe("de oprichter", () => {
  it("zet een lid van zijn groep met toestemming op een foto in zijn groep, en haalt het eraf", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const { photoId } = await clubPhoto(t, w);
    await assign(t, "bob", photoId, w.users.carol);
    expect(await photosOf(t, "carol", w.users.carol)).toEqual([photoId]);
    await unassign(t, "bob", photoId, w.users.carol);
    expect(await photosOf(t, "carol", w.users.carol)).toEqual([]);
  });

  it("kan een gezicht aanwijzen", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const { photoId } = await clubPhoto(t, w);
    const faceId = await faceAt(t, "bob", photoId, LEFT);
    await assign(t, "bob", photoId, w.users.alice, faceId);
    expect(await whoAt(t, "carol", photoId, LEFT)).toBe(w.users.alice);
  });

  it("weghalen door de oprichter blokkeert de service", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await withReference(t, w, service, "carol", 7);
    const { photoId } = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    service.set(photoId, [face(LEFT, sameAs(7))]);
    await settle(t, service);
    await unassign(t, "bob", photoId, w.users.carol);
    await as.alice(t).mutation(api.photos.rotate, { photoId, rotation: 90, flipY: false });
    await settle(t, service);
    expect(await photosOf(t, "bob", w.users.carol)).not.toContain(photoId);
  });
});

describe("invariant 15: iedereen anders krijgt dezelfde NOT_MEMBER", () => {
  type Case = { label: string; run: (t: T, w: World, photoId: Id<"photos">) => Promise<unknown> };
  const CASES: Case[] = [
    {
      label: "een gewoon lid zet een ander lid op een foto",
      run: (t, w, p) => as.alice(t).mutation(facesApi.assign, { photoId: p, userId: w.users.carol }),
    },
    {
      label: "een gewoon lid haalt een ander lid eraf",
      run: (t, w, p) => as.alice(t).mutation(facesApi.unassign, { photoId: p, userId: w.users.carol }),
    },
    {
      label: "een admin die geen oprichter is",
      run: (t, w, p) => as.frank(t).mutation(facesApi.assign, { photoId: p, userId: w.users.carol }),
    },
    {
      label: "de oprichter van een andere groep",
      run: (t, w, p) => as.dave(t).mutation(facesApi.assign, { photoId: p, userId: w.users.carol }),
    },
    {
      label: "de oprichter, met een doel buiten zijn groep (met toestemming)",
      run: (t, w, p) => as.bob(t).mutation(facesApi.assign, { photoId: p, userId: w.users.erin }),
    },
    {
      label: "de oprichter, met een doel zonder toestemming",
      run: (t, w, p) => as.bob(t).mutation(facesApi.assign, { photoId: p, userId: w.users.frank }),
    },
    {
      label: "de webmaster",
      run: (t, w, p) => as.wm(t).mutation(facesApi.assign, { photoId: p, userId: w.users.carol }),
    },
    {
      label: "de eigenaar van de foto, zonder oprichter te zijn",
      run: (t, w, p) => as.alice(t).mutation(facesApi.assign, { photoId: p, userId: w.users.carol }),
    },
    {
      label: "een onbekend lid-id",
      run: async (t, w, p) => {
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
        return as.bob(t).mutation(facesApi.assign, { photoId: p, userId: ghost });
      },
    },
  ];

  it.each(CASES)("$label", async ({ run }) => {
    const t = newT();
    const w = await seedWorld(t);
    await consent(t, "erin");
    const { photoId } = await clubPhoto(t, w);
    await expectCode(run(t, w, photoId), "NOT_MEMBER");
    expect(await peopleOn(t, "bob", photoId)).toEqual([]);
  });

  it("de oprichter, op een foto die alleen in een andere groep staat (ook al is het doel bij beide lid)", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await seedMember(t, { groupId: w.groups.other, userId: w.users.carol });
    await consent(t, "carol");
    const { photoId } = await seedPhoto(t, w.users.dave, { albums: inOther(w) });
    await expectCode(as.bob(t).mutation(facesApi.assign, { photoId, userId: w.users.carol }), "NOT_MEMBER");
  });

  it("een gezicht van een andere foto", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const { photoId, service } = await clubPhoto(t, w);
    const other = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    service.set(other.photoId, [face(LEFT, person(30))]);
    await settle(t, service);
    const foreign = await faceAt(t, "carol", other.photoId, LEFT);
    await expectCode(
      as.carol(t).mutation(facesApi.assign, { photoId, userId: w.users.carol, faceId: foreign }),
      "NOT_MEMBER",
    );
    expect(await whoAt(t, "bob", other.photoId, LEFT)).toBeNull();
  });

  it("uitgelogd: geweigerd, niets veranderd", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const { photoId } = await clubPhoto(t, w);
    await expect(t.mutation(facesApi.assign, { photoId, userId: w.users.carol })).rejects.toThrow();
    expect(await peopleOn(t, "bob", photoId)).toEqual([]);
  });
});

describe("besluit 8: het lid heeft het laatste woord", () => {
  it("wat het lid weghaalt, kan de oprichter niet terugzetten (MEMBER_DECIDED)", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const { photoId } = await clubPhoto(t, w);
    await assign(t, "bob", photoId, w.users.carol);
    await unassign(t, "carol", photoId, w.users.carol);
    await expectCode(as.bob(t).mutation(facesApi.assign, { photoId, userId: w.users.carol }), "MEMBER_DECIDED");
    expect(await photosOf(t, "bob", w.users.carol)).toEqual([]);
  });

  it("wat het lid zelf toewees, kan de oprichter niet weghalen (A-keuze 7)", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const { photoId } = await clubPhoto(t, w);
    await assign(t, "carol", photoId, w.users.carol);
    await expectCode(as.bob(t).mutation(facesApi.unassign, { photoId, userId: w.users.carol }), "MEMBER_DECIDED");
    expect(await photosOf(t, "bob", w.users.carol)).toEqual([photoId]);
  });

  it("het lid kan een beslissing van de oprichter wel omdraaien, en zijn eigen beslissing ook", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const { photoId } = await clubPhoto(t, w);
    await unassign(t, "bob", photoId, w.users.carol);
    await assign(t, "carol", photoId, w.users.carol);
    expect(await photosOf(t, "bob", w.users.carol)).toEqual([photoId]);
    await unassign(t, "carol", photoId, w.users.carol);
    expect(await photosOf(t, "bob", w.users.carol)).toEqual([]);
    await assign(t, "carol", photoId, w.users.carol);
    expect(await photosOf(t, "bob", w.users.carol)).toEqual([photoId]);
  });

  it("tussen twee oprichters geldt de laatste beslissing (A-keuze 8)", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await seedMember(t, { groupId: w.groups.other, userId: w.users.carol });
    await consent(t, "carol");
    const { photoId } = await seedPhoto(t, w.users.carol, {
      albums: [...inClub(w), ...inOther(w)],
    });
    await settle(t, new FakeService());
    await assign(t, "bob", photoId, w.users.carol);
    await unassign(t, "dave", photoId, w.users.carol);
    expect(await photosOf(t, "carol", w.users.carol)).toEqual([]);
    await assign(t, "bob", photoId, w.users.carol);
    expect(await photosOf(t, "carol", w.users.carol)).toEqual([photoId]);
  });
});

describe("A-invariant 3: een correctie met de hand overleeft elke run", () => {
  /** Draaien zet de foto opnieuw in de rij (P8); de service vindt dezelfde gezichten. */
  async function rescan(t: T, _w: World, photoId: Id<"photos">, service: FakeService) {
    await as.alice(t).mutation(api.photos.rotate, { photoId, rotation: 90, flipY: false });
    await settle(t, service);
  }

  it("'staat erop' zonder gezicht blijft, ook als de service niemand vindt", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const { photoId, service } = await clubPhoto(t, w);
    await assign(t, "carol", photoId, w.users.carol);
    service.set(photoId, []);
    await rescan(t, w, photoId, service);
    expect(await photosOf(t, "bob", w.users.carol)).toEqual([photoId]);
  });

  it("'staat er niet op' blijft, ook als de service hem daarna weer vindt", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await withReference(t, w, service, "carol", 7);
    const { photoId } = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    service.set(photoId, [face(LEFT, sameAs(7))]);
    await settle(t, service);
    await unassign(t, "carol", photoId, w.users.carol);
    await rescan(t, w, photoId, service);
    await rescan(t, w, photoId, service);
    expect(await photosOf(t, "bob", w.users.carol)).not.toContain(photoId);
    expect(await whoAt(t, "bob", photoId, LEFT)).toBeNull();
  });

  it("een aangewezen gezicht blijft van dat lid na een nieuwe run (plek in ruwe pixels)", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const { photoId, service } = await clubPhoto(t, w);
    const faceId = await faceAt(t, "carol", photoId, RIGHT);
    await assign(t, "carol", photoId, w.users.carol, faceId);
    await rescan(t, w, photoId, service);
    expect(await whoAt(t, "bob", photoId, RIGHT)).toBe(w.users.carol);
    expect(await whoAt(t, "bob", photoId, LEFT)).toBeNull();
  });

  it("een beslissing van de oprichter blijft ook na een nieuwe run", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const { photoId, service } = await clubPhoto(t, w);
    const faceId = await faceAt(t, "bob", photoId, LEFT);
    await assign(t, "bob", photoId, w.users.alice, faceId);
    await rescan(t, w, photoId, service);
    expect(await whoAt(t, "bob", photoId, LEFT)).toBe(w.users.alice);
    expect(await photosOf(t, "bob", w.users.alice)).toEqual([photoId]);
  });

  it("onPhoto toont na de nieuwe run de nieuwe gezichten, maar de beslissing blijft", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const { photoId, service } = await clubPhoto(t, w);
    await assign(t, "carol", photoId, w.users.carol);
    service.set(photoId, [face(LEFT, person(20))]);
    await rescan(t, w, photoId, service);
    const view = await onPhoto(t, "bob", photoId);
    expect(view.faces.map((f) => f.box)).toEqual([LEFT]);
    expect(view.people.map((p) => p._id)).toEqual([w.users.carol]);
  });
});
