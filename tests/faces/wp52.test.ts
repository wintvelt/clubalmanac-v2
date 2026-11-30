import { describe, expect, it } from "vitest";
import { ConvexError } from "convex/values";
import type { FunctionReference } from "convex/server";
import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import * as facesModule from "../../convex/faces";
import { seedMember } from "../_helpers/membership";
import { registerUser } from "../_helpers/auth";
import {
  as,
  caught,
  consent,
  docsOf,
  drain,
  expectCode,
  face,
  faceAt,
  facesApi,
  FakeService,
  inClub,
  LEFT,
  newT,
  person,
  photosOf,
  sameAs,
  seedPhoto,
  seedWorld,
  settle,
  useFacesEnv,
  whoAt,
  type R,
  type T,
} from "./_faces";

// WP52 — toestemming voor de huidige leden van een groep.
// Spec: docs/work-packages/WP52-toestemming-huidige-leden.md §A1–A6.
//   Invariant 1: één interne functie zet voor alle huidige leden van een groep
//                de toestemming aan.
//   Invariant 2: elke zo ontstane toestemming heeft een bron (founder, tekst, tijd);
//                zelf aangezet heeft geen bron.
//   Invariant 3: wie al toestemming heeft, blijft ongewijzigd; wie aan het wissen is,
//                krijgt niets.
//   Invariant 4: idempotent; het antwoord telt alleen.
//   Invariant 5: alleen huidige leden; geen open uitnodigingen.
//   Invariant 6: daarna een gewoon lid met toestemming.
//   Invariant 7: geen nieuwe weg vanuit de app.

useFacesEnv();

type Counts = { granted: number; already: number; skippedWiping: number; skippedDeleting: number };
const grantRef = (
  internal as unknown as {
    faces: {
      grantConsentForGroup: FunctionReference<"mutation", "internal", { groupId: Id<"groups">; source: string }, Counts>;
    };
  }
).faces.grantConsentForGroup;

const SOURCE = "Akkoord buiten de app, vastgelegd door Bob op 30-11-2026";

async function grant(t: T, groupId: Id<"groups">, source = SOURCE): Promise<Counts> {
  return await t.mutation(grantRef, { groupId, source });
}

async function consents(t: T): Promise<R[]> {
  return (await docsOf(t, ["faceConsents"])).map((d) => d.doc);
}

describe("invariant 1, 4, 5: de functie", () => {
  it("zet de toestemming aan voor elk huidig lid van de groep, en telt", async () => {
    const t = newT();
    const w = await seedWorld(t);
    // De club: bob, alice, carol, frank.
    const counts = await grant(t, w.groups.club);
    expect(counts).toEqual({ granted: 4, already: 0, skippedWiping: 0, skippedDeleting: 0 });
    for (const who of ["bob", "alice", "carol", "frank"] as const) {
      expect(await as[who](t).query(facesApi.myConsent, {})).toBe(true);
    }
    // Leden van een andere groep niet.
    expect(await as.erin(t).query(facesApi.myConsent, {})).toBe(false);
    expect(await as.dave(t).query(facesApi.myConsent, {})).toBe(false);
  });

  it("idempotent: een tweede keer verandert niets", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await grant(t, w.groups.club);
    const before = await consents(t);
    const counts = await grant(t, w.groups.club, "Een andere tekst");
    expect(counts).toEqual({ granted: 0, already: 4, skippedWiping: 0, skippedDeleting: 0 });
    expect(await consents(t)).toEqual(before);
  });

  it("het antwoord heeft alleen de vier getallen, geen id's of namen", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const counts = await grant(t, w.groups.club);
    expect(Object.keys(counts).sort()).toEqual(["already", "granted", "skippedDeleting", "skippedWiping"]);
    const text = JSON.stringify(counts);
    expect(text).not.toContain(w.users.alice);
    expect(text).not.toMatch(/alice|@/i);
  });

  it("een open uitnodiging telt niet; wie later lid wordt, heeft geen toestemming", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const newcomer = await registerUser(t, "user_nina", "nina@x.com", "Nina");
    await t.run(async (ctx) => {
      await ctx.db.insert("invites", {
        email: "nina@x.com",
        invitedBy: w.users.bob,
        groupId: w.groups.club,
        role: "member",
        token: "t-nina",
        status: "pending",
        expiresAt: Date.now() + 7 * 24 * 3600 * 1000,
        createdAt: Date.now(),
      });
    });
    expect((await grant(t, w.groups.club)).granted).toBe(4);
    await seedMember(t, { groupId: w.groups.club, userId: newcomer });
    const docs = await consents(t);
    expect(docs.some((d) => d.userId === newcomer)).toBe(false);
  });

  it("een lid waarvan het account wordt verwijderd, slaat hij over", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await t.run(async (ctx) => {
      await ctx.db.patch(w.users.frank, { deletion: { startedAt: Date.now() } });
    });
    const counts = await grant(t, w.groups.club);
    expect(counts).toEqual({ granted: 3, already: 0, skippedWiping: 0, skippedDeleting: 1 });
    expect((await consents(t)).some((d) => d.userId === w.users.frank)).toBe(false);
  });

  it("een groep die niet bestaat: GROUP_NOT_FOUND, niets geschreven", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const gone = await t.run(async (ctx) => {
      const id = await ctx.db.insert("groups", { name: "Weg", createdBy: w.users.bob, createdAt: Date.now() });
      await ctx.db.delete(id);
      return id;
    });
    await expectCode(grant(t, gone), "GROUP_NOT_FOUND");
    expect(await consents(t)).toEqual([]);
  });

  it.each([
    ["leeg", ""],
    ["alleen spaties", "   "],
    ["te lang", "x".repeat(501)],
    ["een control-teken", "akkoord\u0000"],
    ["een regeleinde", "akkoord\nvan iedereen"],
  ])("een bron die niet deugt (%s): SOURCE_INVALID, niets geschreven", async (_label, source) => {
    const t = newT();
    const w = await seedWorld(t);
    await expectCode(grant(t, w.groups.club, source), "SOURCE_INVALID");
    expect(await consents(t)).toEqual([]);
  });

  it("500 tekens mag", async () => {
    const t = newT();
    const w = await seedWorld(t);
    expect((await grant(t, w.groups.club, "x".repeat(500))).granted).toBe(4);
  });
});

describe("invariant 2: de bron", () => {
  it("founder, de getrimde tekst en de tijd", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const before = Date.now();
    await grant(t, w.groups.club, `  ${SOURCE}  `);
    for (const row of await consents(t)) {
      expect(row.source).toEqual({ kind: "founder", text: SOURCE, at: expect.any(Number) });
      expect(row.source.at).toBeGreaterThanOrEqual(before);
    }
  });

  it("zelf aangezet: geen bron", async () => {
    const t = newT();
    await seedWorld(t);
    await consent(t, "carol");
    const [row] = await consents(t);
    expect(row!.source).toBeUndefined();
  });
});

describe("invariant 3: wie al toestemming heeft of aan het wissen is", () => {
  it("een lid dat zelf al aan had, blijft precies zoals het was (geen bron erbij)", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await consent(t, "carol");
    const [mine] = await consents(t);
    const counts = await grant(t, w.groups.club);
    expect(counts).toMatchObject({ granted: 3, already: 1 });
    const after = (await consents(t)).find((d) => d.userId === w.users.carol);
    expect(after).toEqual(mine);
  });

  it("een lid bij wie het wissen nog loopt, krijgt niets", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await consent(t, "carol");
    await t.run(async (ctx) => {
      // Het wissen loopt nog (zoals FC1 met veel rijen).
      const rows = await ctx.db.query("faceConsents").collect();
      await ctx.db.patch(rows[0]!._id, { wiping: true, wipingSince: Date.now() });
    });
    const counts = await grant(t, w.groups.club);
    expect(counts).toEqual({ granted: 3, already: 0, skippedWiping: 1, skippedDeleting: 0 });
    const row = (await consents(t)).find((d) => d.userId === w.users.carol)!;
    expect(row.wiping).toBe(true);
    expect(row.source).toBeUndefined();
    expect(await as.carol(t).query(facesApi.myConsent, {})).toBe(false);
  });
});

describe("invariant 6: daarna een gewoon lid met toestemming", () => {
  it("de oprichter wijst hem toe, hij wordt herkend, hij staat in consentingMembers", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await grant(t, w.groups.club);
    const members = await as.bob(t).query(facesApi.consentingMembers, { groupId: w.groups.club });
    expect(members.map((m) => m._id).sort()).toEqual(
      [w.users.alice, w.users.bob, w.users.carol, w.users.frank].sort(),
    );
    const service = new FakeService();
    const p = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    service.set(p.photoId, [face(LEFT, person(7))]);
    await settle(t, service);
    const faceId = await faceAt(t, "bob", p.photoId, LEFT);
    await as.bob(t).mutation(facesApi.assign, { photoId: p.photoId, userId: w.users.carol, faceId });
    await settle(t, service);
    const fresh = await seedPhoto(t, w.users.bob, { albums: inClub(w) });
    service.set(fresh.photoId, [face(LEFT, sameAs(7))]);
    await settle(t, service);
    expect(await whoAt(t, "alice", fresh.photoId, LEFT)).toBe(w.users.carol);
  });

  it("geen planning bij het aanzetten (zoals setConsent)", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const pending = async () =>
      (await t.run(async (ctx) => await ctx.db.system.query("_scheduled_functions").collect())).filter(
        (f) => f.state.kind === "pending",
      ).length;
    const before = await pending();
    await grant(t, w.groups.club);
    expect(await pending()).toBe(before);
  });

  it("uitzetten door het lid: FC1, en daarna is ook de bron weg", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await grant(t, w.groups.club);
    await consent(t, "carol", false);
    await drain(t);
    expect((await consents(t)).some((d) => d.userId === w.users.carol)).toBe(false);
    expect(await photosOf(t, "bob", w.users.carol)).toEqual([]);
    await consent(t, "carol", true);
    const row = (await consents(t)).find((d) => d.userId === w.users.carol)!;
    expect(row.source).toBeUndefined();
  });
});

describe("invariant 7 en A2: niets voor de app", () => {
  it("grantConsentForGroup is intern; de publieke functies van faces zijn onveranderd", () => {
    const fns = facesModule as unknown as Record<string, { isInternal?: boolean; isPublic?: boolean; isMutation?: boolean }>;
    expect(fns.grantConsentForGroup, "grantConsentForGroup bestaat").toBeDefined();
    expect(fns.grantConsentForGroup!.isInternal).toBe(true);
    const publicMutations = Object.entries(fns)
      .filter(([, f]) => f && f.isPublic === true && f.isMutation === true)
      .map(([n]) => n)
      .sort();
    expect(publicMutations).toEqual(["assign", "assignCluster", "markNotMember", "setConsent", "unassign"]);
  });

  it("geen publieke read geeft de bron of de tekst", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await grant(t, w.groups.club);
    const answers = [
      await as.carol(t).query(facesApi.myConsent, {}),
      await as.bob(t).query(facesApi.consentingMembers, { groupId: w.groups.club }),
      await as.carol(t).query(api.users.profile, {}),
      await as.bob(t).query(api.groups.listMembers, { groupId: w.groups.club }),
    ];
    for (const a of answers) {
      const text = JSON.stringify(a);
      expect(text).not.toContain(SOURCE);
      expect(text).not.toContain('"source"');
    }
    expect(await as.carol(t).query(facesApi.myConsent, {})).toBe(true);
  });

  it("vanuit de app is er geen weg om het voor een ander te doen", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const err = await caught(
      as.bob(t).mutation(facesApi.setConsent, { on: true, userId: w.users.carol } as unknown as { on: boolean }),
    );
    expect(err).toBeDefined();
    expect(err instanceof ConvexError ? err.data : String(err)).toBeDefined();
    expect(await as.carol(t).query(facesApi.myConsent, {})).toBe(false);
  });
});
