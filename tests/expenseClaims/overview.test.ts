import { describe, expect, it, vi } from "vitest";
import { api } from "../../convex/_generated/api";
import { withUser } from "../_helpers/auth";
import {
  as,
  caught,
  claimsApi,
  configureClaims,
  dropWindow,
  expectCode,
  newDraft,
  newSubmitted,
  newT,
  OPEN_UNTIL,
  processClaim,
  purge,
  read,
  seedWorld,
  sendNew,
  setWindow,
  snapshot,
  TODAY,
  windowSnapshot,
  useClaimsEnv,
  type T,
} from "./_claims";

// WP49 §A5 — `expenseClaims.overview({ groupId })`: wat de app nodig heeft om
// de kaart "Declaraties · open tot …" en de tab Geld te tonen (besluit 2, 3).
//   - Lid van de groep van CLAIMS_GROUP_ID: { open, openUntil, hasClaims };
//     openUntil alleen als het open is; hasClaims = eigen declaraties die geen
//     concept zijn en niet zijn opgeruimd (A1.4).
//   - Lid van een andere groep, of CLAIMS_GROUP_ID niet bruikbaar: null.
//   - Geen lid, onbekende groep, webmaster: NOT_MEMBER, voor elke groep gelijk
//     (geen orakel, invariant 5).
//   - Uitgelogd of zonder users-rij: een fout.
// Spec: docs/work-packages/WP49-declaraties-open-dicht.md §A5.

useClaimsEnv();

const MISSING_FUNCTION =
  /could not find|no such export|exported from module|no function named|not a function|not registered/i;

const overviewOf = (t: T, who: keyof typeof as, groupId: Parameters<typeof setWindow>[1]) =>
  as[who](t).query(claimsApi.overview, { groupId });

describe("§A5: lid van de groep van CLAIMS_GROUP_ID", () => {
  it("open, zonder eigen declaraties: { open: true, openUntil, hasClaims: false }", async () => {
    const t = newT();
    const w = await seedWorld(t);
    expect(await overviewOf(t, "alice", w.groups.club)).toEqual({ open: true, openUntil: OPEN_UNTIL, hasClaims: false });
    expect(await overviewOf(t, "bob", w.groups.club)).toEqual({ open: true, openUntil: OPEN_UNTIL, hasClaims: false });
  });

  it("zonder stand: dicht, openUntil null", async () => {
    const t = newT();
    const w = await seedWorld(t, { windows: false });
    expect(await overviewOf(t, "alice", w.groups.club)).toEqual({ open: false, openUntil: null, hasClaims: false });
  });

  it("dichtgezet (null): dicht, openUntil null", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await setWindow(t, w.groups.club, null);
    expect(await overviewOf(t, "alice", w.groups.club)).toEqual({ open: false, openUntil: null, hasClaims: false });
  });

  it("een voorbije einddatum: dicht, en het lid ziet de datum niet", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await setWindow(t, w.groups.club, "2026-11-26");
    expect(await overviewOf(t, "alice", w.groups.club)).toEqual({ open: false, openUntil: null, hasClaims: false });
  });

  it("einddatum vandaag: open tot 24:00 Nederlandse tijd, daarna dicht", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await setWindow(t, w.groups.club, TODAY);
    expect(await overviewOf(t, "alice", w.groups.club)).toEqual({ open: true, openUntil: TODAY, hasClaims: false });
    vi.setSystemTime(Date.UTC(2026, 10, 27, 22, 59, 59, 999));
    expect((await overviewOf(t, "alice", w.groups.club))!.open).toBe(true);
    vi.setSystemTime(Date.UTC(2026, 10, 27, 23, 0, 0, 0));
    expect(await overviewOf(t, "alice", w.groups.club)).toEqual({ open: false, openUntil: null, hasClaims: false });
  });

  it("hasClaims: een eigen verzonden declaratie telt, ook als het dicht is", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await sendNew(as.alice(t), w.groups.club);
    expect((await overviewOf(t, "alice", w.groups.club))!.hasClaims).toBe(true);
    await setWindow(t, w.groups.club, null);
    expect(await overviewOf(t, "alice", w.groups.club)).toEqual({ open: false, openUntil: null, hasClaims: true });
  });

  it("hasClaims: verwerkt en ingetrokken tellen; een concept niet", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await newDraft(as.alice(t), w.groups.club);
    expect((await overviewOf(t, "alice", w.groups.club))!.hasClaims).toBe(false);
    const done = await newSubmitted(as.bob(t), w.groups.club);
    await processClaim(t, done);
    expect((await overviewOf(t, "bob", w.groups.club))!.hasClaims).toBe(true);
    const gone = await sendNew(as.erik(t), w.groups.club);
    await as.erik(t).mutation(claimsApi.withdraw, { claimId: gone });
    expect((await overviewOf(t, "erik", w.groups.club))!.hasClaims).toBe(true);
  });

  it("hasClaims: declaraties van een ander tellen niet", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await sendNew(as.bob(t), w.groups.club);
    expect((await overviewOf(t, "alice", w.groups.club))!.hasClaims).toBe(false);
    expect((await overviewOf(t, "bob", w.groups.club))!.hasClaims).toBe(true);
  });

  it("hasClaims: na opruimen door het clubboek niet meer (besluit 3)", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const id = await sendNew(as.alice(t), w.groups.club);
    const rev = await processClaim(t, id);
    expect((await read(await purge(t, { claims: [{ id, revision: rev }] }))).body.deleted).toEqual([id]);
    expect((await overviewOf(t, "alice", w.groups.club))!.hasClaims).toBe(false);
  });

  it("hasClaims: alleen in deze groep, niet in een andere", async () => {
    const t = newT();
    const w = await seedWorld(t);
    configureClaims(w.groups.other);
    await sendNew(as.alice(t), w.groups.other);
    configureClaims(w.groups.club);
    expect((await overviewOf(t, "alice", w.groups.club))!.hasClaims).toBe(false);
  });

  it("precies de drie velden", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const out = await overviewOf(t, "alice", w.groups.club);
    expect(Object.keys(out!).sort()).toEqual(["hasClaims", "open", "openUntil"]);
  });

  it("leest alleen: declaraties en stand blijven gelijk", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await sendNew(as.alice(t), w.groups.club);
    const before = [await snapshot(t), await windowSnapshot(t)];
    await overviewOf(t, "alice", w.groups.club);
    expect([await snapshot(t), await windowSnapshot(t)]).toEqual(before);
  });
});

describe("§A5: een andere groep geeft null", () => {
  it("lid van een andere groep: null, ook als die groep een open stand heeft", async () => {
    const t = newT();
    const w = await seedWorld(t);
    expect(await overviewOf(t, "alice", w.groups.other)).toBeNull();
    expect(await overviewOf(t, "dave", w.groups.other)).toBeNull();
  });

  it("CLAIMS_GROUP_ID ontbreekt, is leeg, geen groep of een user-id: null", async () => {
    const t = newT();
    const w = await seedWorld(t);
    for (const value of [undefined, "", "geen-groep", w.users.alice as string]) {
      if (value === undefined) delete process.env.CLAIMS_GROUP_ID;
      else process.env.CLAIMS_GROUP_ID = value;
      expect(await overviewOf(t, "alice", w.groups.club), String(value)).toBeNull();
    }
    configureClaims(w.groups.club);
  });

  it("een andere CLAIMS_GROUP_ID: de oude groep geeft null, de nieuwe zijn eigen stand", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await dropWindow(t, w.groups.other);
    configureClaims(w.groups.other);
    expect(await overviewOf(t, "alice", w.groups.club)).toBeNull();
    expect(await overviewOf(t, "alice", w.groups.other)).toEqual({ open: false, openUntil: null, hasClaims: false });
  });
});

describe("§A5: geen lid, geen orakel", () => {
  async function refusal(promise: Promise<unknown>): Promise<string> {
    const err = await caught(promise);
    expect(String(err)).not.toMatch(MISSING_FUNCTION);
    return JSON.stringify((err as { data?: unknown }).data ?? null);
  }

  it("niet-lid, admin elders, webmaster: NOT_MEMBER, voor elke groep dezelfde weigering", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await expectCode(overviewOf(t, "carol", w.groups.club), "NOT_MEMBER");
    await expectCode(overviewOf(t, "carol", w.groups.other), "NOT_MEMBER");
    await expectCode(overviewOf(t, "dave", w.groups.club), "NOT_MEMBER");
    await expectCode(overviewOf(t, "wm", w.groups.club), "NOT_MEMBER");
    const seen = new Set([
      await refusal(overviewOf(t, "carol", w.groups.club)),
      await refusal(overviewOf(t, "carol", w.groups.other)),
      await refusal(overviewOf(t, "dave", w.groups.club)),
      await refusal(overviewOf(t, "wm", w.groups.club)),
      await refusal(overviewOf(t, "wm", w.groups.other)),
    ]);
    expect(seen.size).toBe(1);
  });

  it("de weigering hangt niet af van de stand (open, dicht, geen)", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const seen = new Set<string>();
    seen.add(await refusal(overviewOf(t, "carol", w.groups.club)));
    await setWindow(t, w.groups.club, null);
    seen.add(await refusal(overviewOf(t, "carol", w.groups.club)));
    await dropWindow(t, w.groups.club);
    seen.add(await refusal(overviewOf(t, "carol", w.groups.club)));
    expect(seen.size).toBe(1);
  });

  it("een verwijderde groep: NOT_MEMBER, ook als CLAIMS_GROUP_ID ernaar wijst en het lidmaatschap nog ligt", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await t.run(async (ctx) => {
      await ctx.db.delete(w.groups.club);
    });
    await expectCode(overviewOf(t, "alice", w.groups.club), "NOT_MEMBER");
  });

  it("na vertrek uit de groep: NOT_MEMBER", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await sendNew(as.alice(t), w.groups.club);
    await as.alice(t).mutation(api.groups.removeMember, { groupId: w.groups.club, userId: w.users.alice });
    await expectCode(overviewOf(t, "alice", w.groups.club), "NOT_MEMBER");
  });

  it("ingelogd zonder users-rij: een fout, geen antwoord", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const ghost = withUser(t, "user_ghost", "ghost@x.com");
    const err = await caught(ghost.query(claimsApi.overview, { groupId: w.groups.club }));
    expect(String(err)).not.toMatch(MISSING_FUNCTION);
  });

  it("uitgelogd: een fout, geen antwoord", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const err = await caught(t.query(claimsApi.overview, { groupId: w.groups.club }));
    expect(String(err)).not.toMatch(MISSING_FUNCTION);
  });
});
