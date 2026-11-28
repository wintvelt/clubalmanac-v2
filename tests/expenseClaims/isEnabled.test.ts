import { describe, expect, it } from "vitest";
import { api } from "../../convex/_generated/api";
import { withUser } from "../_helpers/auth";
import {
  as,
  caught,
  claimRows,
  claimsApi,
  configureClaims,
  expectCode,
  newDraft,
  newT,
  seedWorld,
  snapshot,
  useClaimsEnv,
} from "./_claims";

// WP45b §A2 — `expenseClaims.isEnabled({ groupId })`: kan ik in deze groep
// declareren? Voor de tab Geld en de sectie Declaraties.
//   - Lid van de groep van CLAIMS_GROUP_ID: true, ook zonder één declaratie (A1.1).
//   - Lid van een andere groep: false, geen fout (A1.2).
//   - Geen lid, onbekende groep, webmaster: NOT_MEMBER, voor de groep met en
//     zonder declaraties gelijk (geen orakel).
//   - Uitgelogd: een fout.
//   - CLAIMS_GROUP_ID ontbreekt, is leeg of geen groep: false (fail-closed).
// Spec: docs/work-packages/WP45b-declaraties-app-backend.md §A2.

useClaimsEnv();

const MISSING_FUNCTION =
  /could not find|no such export|exported from module|no function named|not a function|not registered/i;

describe("§A2: isEnabled voor een lid", () => {
  it("lid van de groep van CLAIMS_GROUP_ID: true, ook zonder declaraties", async () => {
    const t = newT();
    const w = await seedWorld(t);
    expect(await claimRows(t)).toEqual([]);
    expect(await as.alice(t).query(claimsApi.isEnabled, { groupId: w.groups.club })).toBe(true);
    expect(await as.bob(t).query(claimsApi.isEnabled, { groupId: w.groups.club })).toBe(true);
    expect(await as.erik(t).query(claimsApi.isEnabled, { groupId: w.groups.club })).toBe(true);
  });

  it("lid van een andere groep: false, geen fout", async () => {
    const t = newT();
    const w = await seedWorld(t);
    expect(await as.alice(t).query(claimsApi.isEnabled, { groupId: w.groups.other })).toBe(false);
    expect(await as.dave(t).query(claimsApi.isEnabled, { groupId: w.groups.other })).toBe(false);
  });

  it("precies een boolean, geen object", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const yes = await as.alice(t).query(claimsApi.isEnabled, { groupId: w.groups.club });
    const no = await as.alice(t).query(claimsApi.isEnabled, { groupId: w.groups.other });
    expect(typeof yes).toBe("boolean");
    expect(typeof no).toBe("boolean");
  });

  it("CLAIMS_GROUP_ID ontbreekt, is leeg, geen groep of een andere groep: false", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const cases: Array<string | undefined> = [undefined, "", "geen-groep", w.users.alice, w.groups.other];
    for (const value of cases) {
      if (value === undefined) delete process.env.CLAIMS_GROUP_ID;
      else process.env.CLAIMS_GROUP_ID = value;
      expect(await as.alice(t).query(claimsApi.isEnabled, { groupId: w.groups.club }), String(value)).toBe(false);
    }
    configureClaims(w.groups.club);
  });

  it("hangt niet af van declaraties: een concept van een ander verandert niets", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await newDraft(as.bob(t), w.groups.club);
    expect(await as.alice(t).query(claimsApi.isEnabled, { groupId: w.groups.club })).toBe(true);
    expect(await as.alice(t).query(claimsApi.isEnabled, { groupId: w.groups.other })).toBe(false);
  });

  it("leest alleen: er verandert niets", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await newDraft(as.alice(t), w.groups.club);
    const before = await snapshot(t);
    await as.alice(t).query(claimsApi.isEnabled, { groupId: w.groups.club });
    expect(await snapshot(t)).toEqual(before);
  });
});

describe("§A2: geen lid, geen orakel", () => {
  async function refusal(promise: Promise<unknown>): Promise<string> {
    const err = await caught(promise);
    expect(String(err)).not.toMatch(MISSING_FUNCTION);
    return JSON.stringify((err as { data?: unknown }).data ?? null);
  }

  it("niet-lid: NOT_MEMBER, voor de groep met en zonder declaraties dezelfde weigering", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await expectCode(as.carol(t).query(claimsApi.isEnabled, { groupId: w.groups.club }), "NOT_MEMBER");
    await expectCode(as.carol(t).query(claimsApi.isEnabled, { groupId: w.groups.other }), "NOT_MEMBER");
    const seen = new Set([
      await refusal(as.carol(t).query(claimsApi.isEnabled, { groupId: w.groups.club })),
      await refusal(as.carol(t).query(claimsApi.isEnabled, { groupId: w.groups.other })),
      await refusal(as.dave(t).query(claimsApi.isEnabled, { groupId: w.groups.club })),
      await refusal(as.wm(t).query(claimsApi.isEnabled, { groupId: w.groups.club })),
      await refusal(as.wm(t).query(claimsApi.isEnabled, { groupId: w.groups.other })),
    ]);
    expect(seen.size).toBe(1);
  });

  it("webmaster en een admin van een andere groep: NOT_MEMBER", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await expectCode(as.wm(t).query(claimsApi.isEnabled, { groupId: w.groups.club }), "NOT_MEMBER");
    await expectCode(as.dave(t).query(claimsApi.isEnabled, { groupId: w.groups.club }), "NOT_MEMBER");
  });

  it("een verwijderde groep: NOT_MEMBER, ook als CLAIMS_GROUP_ID ernaar wijst", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const gone = await t.run(async (ctx) => {
      const id = await ctx.db.insert("groups", { name: "Weg", createdBy: w.users.alice, createdAt: Date.now() });
      await ctx.db.delete(id);
      return id;
    });
    await expectCode(as.alice(t).query(claimsApi.isEnabled, { groupId: gone }), "NOT_MEMBER");
    process.env.CLAIMS_GROUP_ID = gone;
    await expectCode(as.alice(t).query(claimsApi.isEnabled, { groupId: gone }), "NOT_MEMBER");
    configureClaims(w.groups.club);
  });

  it("na vertrek uit de groep: NOT_MEMBER (de sectie verdwijnt)", async () => {
    const t = newT();
    const w = await seedWorld(t);
    expect(await as.alice(t).query(claimsApi.isEnabled, { groupId: w.groups.club })).toBe(true);
    await as.alice(t).mutation(api.groups.removeMember, { groupId: w.groups.club, userId: w.users.alice });
    await expectCode(as.alice(t).query(claimsApi.isEnabled, { groupId: w.groups.club }), "NOT_MEMBER");
  });

  it("de groep is weg terwijl het lidmaatschap nog ligt: NOT_MEMBER, ook als CLAIMS_GROUP_ID ernaar wijst", async () => {
    const t = newT();
    const w = await seedWorld(t);
    // Alleen de groepsrij weg; de lidmaatschappen van alice blijven liggen (drift).
    await t.run(async (ctx) => {
      await ctx.db.delete(w.groups.club);
    });
    await expectCode(as.alice(t).query(claimsApi.isEnabled, { groupId: w.groups.club }), "NOT_MEMBER");
    process.env.CLAIMS_GROUP_ID = w.groups.other;
    await expectCode(as.alice(t).query(claimsApi.isEnabled, { groupId: w.groups.club }), "NOT_MEMBER");
    configureClaims(w.groups.club);
  });

  it("ingelogd zonder users-rij: een fout, geen antwoord", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const ghost = withUser(t, "user_ghost", "ghost@x.com");
    const err = await caught(ghost.query(claimsApi.isEnabled, { groupId: w.groups.club }));
    expect(String(err)).not.toMatch(MISSING_FUNCTION);
    const other = await caught(ghost.query(claimsApi.isEnabled, { groupId: w.groups.other }));
    expect(String(other)).not.toMatch(MISSING_FUNCTION);
  });

  it("uitgelogd: een fout, geen antwoord", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const err = await caught(t.query(claimsApi.isEnabled, { groupId: w.groups.club }));
    expect(String(err)).not.toMatch(MISSING_FUNCTION);
  });
});
