import { describe, expect, it } from "vitest";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { withUser } from "../_helpers/auth";
import {
  advance,
  as,
  caught,
  claimFromGet,
  claimRow,
  claimRows,
  claimsApi,
  configureClaims,
  DAY_MS,
  decideOk,
  draftInput,
  expectCode,
  FIXED_NOW,
  HOUR_MS,
  newClaimInput,
  newDraft,
  newSubmitted,
  newT,
  read,
  decide,
  revisionOf,
  seedWorld,
  sendNew,
  snapshot,
  setWindow,
  useClaimsEnv,
  type ClaimId,
  type Client,
  type NewClaimArgs,
  type T,
} from "./_claims";

// WP45b §A3 — `expenseClaims.submitNew`: een declaratie maken en versturen in
// één stap (draft-invariant 3: nooit een half concept).
//   - Wat er ontstaat: submitted, submittedAt nu, revision 1 (A1.3, A-keuze 3),
//     memberId uit de sessie, de titel getrimd, de rest null.
//   - Volgorde: ingelogd, NOT_MEMBER, CLAIMS_DISABLED, TITLE_INVALID,
//     DATE_INVALID, AMOUNT_INVALID, SUBMITTED_LIMIT, DAILY_SUBMIT_LIMIT,
//     CLAIMS_LIMIT. DRAFT_LIMIT geldt niet (A1.4). Bij elke weigering
//     verandert er niets.
//   - De grenzen tellen samen met het conceptpad van WP45.
//   - Het clubboek ziet hem met revision 1 en besluit daarop.
// Spec: docs/work-packages/WP45b-declaraties-app-backend.md §A3; WP45 §A2–A4.

useClaimsEnv();

// Een weigering moet een echte weigering zijn, niet "functie bestaat niet".
const MISSING_FUNCTION =
  /could not find|no such export|exported from module|no function named|not a function|not registered/i;

async function expectRefusedNotMissing(promise: Promise<unknown>): Promise<void> {
  const err = await caught(promise);
  expect(String(err)).not.toMatch(MISSING_FUNCTION);
}

/** Zet `n` bewaarde, ingetrokken declaraties van een lid rechtstreeks in de tabel (ruim buiten 24 uur). */
async function seedKept(t: T, groupId: Id<"groups">, memberId: Id<"users">, n: number): Promise<void> {
  await t.run(async (ctx) => {
    const long = FIXED_NOW - 400 * DAY_MS;
    for (let i = 0; i < n; i++) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await (ctx.db as any).insert("expenseClaims", {
        groupId,
        memberId,
        title: `Oud ${i + 1}`,
        expenseDate: "2025-10-01",
        amountCents: 1000,
        status: "withdrawn",
        submittedAt: long + i,
        processedCents: null,
        note: null,
        decidedAt: null,
        withdrawnAt: long + i + 1,
        revision: 2,
      });
    }
  });
}

async function sendMany(c: Client, groupId: Id<"groups">, n: number, prefix = "Uitgave"): Promise<ClaimId[]> {
  const ids: ClaimId[] = [];
  for (let i = 0; i < n; i++) ids.push(await sendNew(c, groupId, { title: `${prefix} ${i + 1}` }));
  return ids;
}

async function withdrawAll(c: Client, ids: ClaimId[]): Promise<void> {
  for (const claimId of ids) await c.mutation(claimsApi.withdraw, { claimId });
}

// --- wat er ontstaat ---------------------------------------------------------------

describe("§A3: wat er ontstaat", () => {
  it("submitted, submittedAt nu, revision 1, memberId uit de sessie; geeft het id", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const id = await sendNew(as.alice(t), w.groups.club);
    const rows = await claimRows(t);
    expect(rows).toHaveLength(1);
    expect(rows[0]!._id).toBe(id);
    expect(rows[0]).toMatchObject({
      groupId: w.groups.club,
      memberId: w.users.alice,
      title: "Bier borrel",
      expenseDate: "2026-11-26",
      amountCents: 4250,
      status: "submitted",
      submittedAt: FIXED_NOW,
      processedCents: null,
      note: null,
      decidedAt: null,
      withdrawnAt: null,
      revision: 1,
    });
  });

  it("de titel zoals saveDraft hem bewaart: rand-witruimte eraf", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const id = await sendNew(as.alice(t), w.groups.club, { title: "  Taxi Schiphol \t" });
    expect((await claimRow(t, id))!.title).toBe("Taxi Schiphol");
  });

  it("het lid ziet hem in listMine als Verzonden, nooit als concept", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const id = await sendNew(as.alice(t), w.groups.club);
    const mine = await as.alice(t).query(claimsApi.listMine, { groupId: w.groups.club });
    expect(mine).toEqual([
      {
        _id: id,
        title: "Bier borrel",
        expenseDate: "2026-11-26",
        amountCents: 4250,
        status: "submitted",
        submittedAt: FIXED_NOW,
        processedCents: null,
        note: null,
        decidedAt: null,
        withdrawnAt: null,
      },
    ]);
    expect((await claimRows(t)).filter((r) => r.status === "draft")).toEqual([]);
  });

  it("nieuwste eerst, ook gemengd met het conceptpad", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const a = await sendNew(as.alice(t), w.groups.club, { title: "Eerste" });
    advance(1000);
    const b = await newSubmitted(as.alice(t), w.groups.club, { title: "Tweede" });
    advance(1000);
    const c = await sendNew(as.alice(t), w.groups.club, { title: "Derde" });
    const mine = await as.alice(t).query(claimsApi.listMine, { groupId: w.groups.club });
    expect(mine.map((m) => m._id)).toEqual([c, b, a]);
  });

  it("intrekken werkt: withdrawn, revision 2", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const id = await sendNew(as.alice(t), w.groups.club);
    advance(HOUR_MS);
    await as.alice(t).mutation(claimsApi.withdraw, { claimId: id });
    expect(await claimRow(t, id)).toMatchObject({ status: "withdrawn", withdrawnAt: FIXED_NOW + HOUR_MS, revision: 2 });
  });

  it("de concept-functies raken hem niet: wijzigen, weggooien en opnieuw verzenden geven WRONG_STATUS", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const id = await sendNew(as.alice(t), w.groups.club);
    const before = await snapshot(t);
    await expectCode(as.alice(t).mutation(claimsApi.saveDraft, draftInput(w.groups.club, { claimId: id })), "WRONG_STATUS");
    await expectCode(as.alice(t).mutation(claimsApi.deleteDraft, { claimId: id }), "WRONG_STATUS");
    await expectCode(as.alice(t).mutation(claimsApi.submit, { claimId: id }), "WRONG_STATUS");
    expect(await snapshot(t)).toEqual(before);
  });
});

// --- het contract met het clubboek (A1.3) ---------------------------------------------

describe("A1.3: het clubboek ziet hem met revision 1", () => {
  it("GET /claims: submitted, revision 1, submittedAt als ISO", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const id = await sendNew(as.alice(t), w.groups.club);
    expect(await claimFromGet(t, id)).toEqual({
      id,
      member: { id: w.users.alice, name: "Alice" },
      title: "Bier borrel",
      expenseDate: "2026-11-26",
      amountCents: 4250,
      status: "submitted",
      submittedAt: new Date(FIXED_NOW).toISOString(),
      processedCents: null,
      note: null,
      decidedAt: null,
      withdrawnAt: null,
      revision: 1,
    });
  });

  it("een besluit met revision 1 slaagt en geeft revision 2; daarna intrekken revision 3", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const id = await sendNew(as.alice(t), w.groups.club);
    const rev = await decideOk(t, { id, status: "processed", processedCents: 4250, note: null, revision: 1 });
    expect(rev).toBe(2);
    await as.alice(t).mutation(claimsApi.withdraw, { claimId: id });
    expect(await revisionOf(t, id)).toBe(3);
  });

  it("een besluit met revision 2 (het getal van het conceptpad) is verouderd: 409 changed", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const id = await sendNew(as.alice(t), w.groups.club);
    const { status, body } = await read(
      await decide(t, { id, status: "rejected", processedCents: null, note: null, revision: 2 }),
    );
    expect(status).toBe(409);
    expect(body).toMatchObject({ v: 1, error: "changed", claim: { id, revision: 1, status: "submitted" } });
  });
});

// --- volgorde van de controles ----------------------------------------------------------

describe("§A3: volgorde van de controles; bij elke weigering verandert er niets", () => {
  it("uitgelogd: een fout (geen ontbrekende functie), niets geschreven", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await expectRefusedNotMissing(t.mutation(claimsApi.submitNew, newClaimInput(w.groups.club)));
    expect(await claimRows(t)).toEqual([]);
  });

  it("ingelogd zonder users-rij: een fout (geen ontbrekende functie), niets geschreven", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const ghost = withUser(t, "user_ghost", "ghost@x.com");
    await expectRefusedNotMissing(ghost.mutation(claimsApi.submitNew, newClaimInput(w.groups.club)));
    expect(await claimRows(t)).toEqual([]);
  });

  it("de groep is weg terwijl het lidmaatschap nog ligt: NOT_MEMBER, niets geschreven", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await t.run(async (ctx) => {
      await ctx.db.delete(w.groups.club);
    });
    await expectCode(as.alice(t).mutation(claimsApi.submitNew, newClaimInput(w.groups.club)), "NOT_MEMBER");
    expect(await claimRows(t)).toEqual([]);
  });

  it("geen lid: NOT_MEMBER, ook met foute invoer; ook de webmaster", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const bad = newClaimInput(w.groups.club, { title: "", expenseDate: "morgen", amountCents: 0 });
    await expectCode(as.carol(t).mutation(claimsApi.submitNew, newClaimInput(w.groups.club)), "NOT_MEMBER");
    await expectCode(as.carol(t).mutation(claimsApi.submitNew, bad), "NOT_MEMBER");
    await expectCode(as.wm(t).mutation(claimsApi.submitNew, newClaimInput(w.groups.club)), "NOT_MEMBER");
    await expectCode(as.dave(t).mutation(claimsApi.submitNew, newClaimInput(w.groups.club)), "NOT_MEMBER");
    expect(await claimRows(t)).toEqual([]);
  });

  it("een verwijderde groep: NOT_MEMBER", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const gone = await t.run(async (ctx) => {
      const id = await ctx.db.insert("groups", { name: "Weg", createdBy: w.users.alice, createdAt: Date.now() });
      await ctx.db.delete(id);
      return id;
    });
    await expectCode(as.alice(t).mutation(claimsApi.submitNew, newClaimInput(gone)), "NOT_MEMBER");
    expect(await claimRows(t)).toEqual([]);
  });

  it("na vertrek uit de groep: NOT_MEMBER", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await as.alice(t).mutation(api.groups.removeMember, { groupId: w.groups.club, userId: w.users.alice });
    await expectCode(as.alice(t).mutation(claimsApi.submitNew, newClaimInput(w.groups.club)), "NOT_MEMBER");
    expect(await claimRows(t)).toEqual([]);
  });

  it("lid van een andere groep: CLAIMS_DISABLED, ook met foute invoer", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const bad = newClaimInput(w.groups.other, { title: "", expenseDate: "morgen", amountCents: 0 });
    await expectCode(as.alice(t).mutation(claimsApi.submitNew, newClaimInput(w.groups.other)), "CLAIMS_DISABLED");
    await expectCode(as.alice(t).mutation(claimsApi.submitNew, bad), "CLAIMS_DISABLED");
    await expectCode(as.dave(t).mutation(claimsApi.submitNew, newClaimInput(w.groups.other)), "CLAIMS_DISABLED");
    expect(await claimRows(t)).toEqual([]);
  });

  it("CLAIMS_GROUP_ID ontbreekt, is leeg of geen groep: CLAIMS_DISABLED (fail-closed)", async () => {
    const t = newT();
    const w = await seedWorld(t);
    for (const value of [undefined, "", "geen-groep", w.users.alice as string]) {
      if (value === undefined) delete process.env.CLAIMS_GROUP_ID;
      else process.env.CLAIMS_GROUP_ID = value;
      await expectCode(as.alice(t).mutation(claimsApi.submitNew, newClaimInput(w.groups.club)), "CLAIMS_DISABLED");
    }
    expect(await claimRows(t)).toEqual([]);
    configureClaims(w.groups.club);
  });

  it("invoer in de volgorde titel, datum, bedrag", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const g = w.groups.club;
    const send = (over: Partial<NewClaimArgs>) => as.alice(t).mutation(claimsApi.submitNew, newClaimInput(g, over));
    await expectCode(send({ title: "   ", expenseDate: "2026-11-28", amountCents: 0 }), "TITLE_INVALID");
    await expectCode(send({ expenseDate: "2026-11-28", amountCents: 0 }), "DATE_INVALID");
    await expectCode(send({ amountCents: 0 }), "AMOUNT_INVALID");
    expect(await claimRows(t)).toEqual([]);
  });

  it("invoer vóór de grenzen: bij 20 submitted geeft een fout bedrag AMOUNT_INVALID", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await sendMany(as.alice(t), w.groups.club, 20);
    const before = await snapshot(t);
    await expectCode(
      as.alice(t).mutation(claimsApi.submitNew, newClaimInput(w.groups.club, { amountCents: 1_000_001 })),
      "AMOUNT_INVALID",
    );
    expect(await snapshot(t)).toEqual(before);
  });

  it("een memberId in de invoer wordt geweigerd; de eigenaar is altijd de caller", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const sneaky = { ...newClaimInput(w.groups.club), memberId: w.users.bob } as unknown as NewClaimArgs;
    await expectRefusedNotMissing(as.alice(t).mutation(claimsApi.submitNew, sneaky));
    expect(await claimRows(t)).toEqual([]);
    const id = await sendNew(as.alice(t), w.groups.club);
    expect((await claimRow(t, id))!.memberId).toBe(w.users.alice);
  });
});

// --- dezelfde invoerregels als saveDraft (WP45 §A3) -----------------------------------------

describe("§A3: dezelfde invoerregels als saveDraft", () => {
  type Case = Partial<NewClaimArgs>;
  const CASES: Array<[string, Case]> = [
    ["titel van 80 tekens", { title: "a".repeat(80) }],
    ["titel van 81 tekens", { title: "a".repeat(81) }],
    ["titel met emoji (80 codepunten)", { title: "🍺".repeat(80) }],
    ["titel met een tab", { title: "Bier\tborrel" }],
    ["titel met een regeleinde", { title: "Bier\nborrel" }],
    ["titel van alleen onzichtbare tekens", { title: "​⁠" }],
    ["titel leeg", { title: "" }],
    ["datum vandaag in Nederland", { expenseDate: "2026-11-27" }],
    ["datum morgen", { expenseDate: "2026-11-28" }],
    ["datum 2000-01-01", { expenseDate: "2000-01-01" }],
    ["datum 1999-12-31", { expenseDate: "1999-12-31" }],
    ["datum 31 november", { expenseDate: "2026-11-31" }],
    ["datum in een andere vorm", { expenseDate: "26-11-2026" }],
    ["bedrag 1 cent", { amountCents: 1 }],
    ["bedrag 1 000 000 centen", { amountCents: 1_000_000 }],
    ["bedrag 1 000 001 centen", { amountCents: 1_000_001 }],
    ["bedrag 0", { amountCents: 0 }],
    ["bedrag negatief", { amountCents: -100 }],
    ["bedrag niet heel", { amountCents: 42.5 }],
  ];

  async function outcome(run: Promise<unknown>): Promise<string> {
    try {
      await run;
      return "ok";
    } catch (e) {
      const data = (e as { data?: { code?: string } }).data;
      return data?.code ?? `fout: ${String(e)}`;
    }
  }

  for (const [name, over] of CASES) {
    it(name, async () => {
      const t = newT();
      const w = await seedWorld(t);
      const viaDraft = await outcome(as.alice(t).mutation(claimsApi.saveDraft, draftInput(w.groups.club, over)));
      const viaNew = await outcome(as.alice(t).mutation(claimsApi.submitNew, newClaimInput(w.groups.club, over)));
      expect(viaNew).toBe(viaDraft);
    });
  }

  it("wintertijd vlak voor de omschakeling: om 00:30 in Nederland op 28 maart 2027 (23:30 UTC de dag ervoor) is 28 maart vandaag", async () => {
    const t = newT();
    const w = await seedWorld(t);
    advance(Date.UTC(2027, 2, 27, 23, 30) - Date.now());
    // WP49: de stand van seedWorld is dan voorbij; weer open, zodat de datumregel telt.
    await setWindow(t, w.groups.club, "2027-12-31");
    const id = await sendNew(as.alice(t), w.groups.club, { expenseDate: "2027-03-28" });
    expect((await claimRow(t, id))!.status).toBe("submitted");
    await expectCode(
      as.alice(t).mutation(claimsApi.submitNew, newClaimInput(w.groups.club, { expenseDate: "2027-03-29" })),
      "DATE_INVALID",
    );
  });
});

// --- de grenzen (WP45 §A4) -------------------------------------------------------------------

describe("§A3: de grenzen en hun volgorde", () => {
  it("20 submitted: de 21e geeft SUBMITTED_LIMIT, er verandert niets", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await sendMany(as.alice(t), w.groups.club, 20);
    const before = await snapshot(t);
    // Bij 20 submitted binnen 24 uur is ook de daggrens bereikt: SUBMITTED_LIMIT gaat voor.
    await expectCode(as.alice(t).mutation(claimsApi.submitNew, newClaimInput(w.groups.club)), "SUBMITTED_LIMIT");
    expect(await snapshot(t)).toEqual(before);
  });

  it("20 verzendingen in 24 uur, alle ingetrokken: DAILY_SUBMIT_LIMIT; een dag later weer", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const ids = await sendMany(as.alice(t), w.groups.club, 20);
    await withdrawAll(as.alice(t), ids);
    const before = await snapshot(t);
    await expectCode(as.alice(t).mutation(claimsApi.submitNew, newClaimInput(w.groups.club)), "DAILY_SUBMIT_LIMIT");
    expect(await snapshot(t)).toEqual(before);
    advance(DAY_MS + 1000);
    const next = await sendNew(as.alice(t), w.groups.club, { expenseDate: "2026-11-27" });
    expect((await claimRow(t, next))!.status).toBe("submitted");
  });

  it("200 bewaard: CLAIMS_LIMIT, er verandert niets", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await seedKept(t, w.groups.club, w.users.alice, 200);
    const before = await snapshot(t);
    await expectCode(as.alice(t).mutation(claimsApi.submitNew, newClaimInput(w.groups.club)), "CLAIMS_LIMIT");
    expect(await snapshot(t)).toEqual(before);
  });

  it("daggrens gaat vóór de 200: DAILY_SUBMIT_LIMIT", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await seedKept(t, w.groups.club, w.users.alice, 180);
    const ids = await sendMany(as.alice(t), w.groups.club, 20);
    await withdrawAll(as.alice(t), ids);
    await expectCode(as.alice(t).mutation(claimsApi.submitNew, newClaimInput(w.groups.club)), "DAILY_SUBMIT_LIMIT");
  });

  it("A1.4: DRAFT_LIMIT geldt niet; met 20 concepten kan het lid versturen, de concepten blijven", async () => {
    const t = newT();
    const w = await seedWorld(t);
    for (let i = 0; i < 20; i++) await newDraft(as.alice(t), w.groups.club, { title: `Concept ${i + 1}` });
    const id = await sendNew(as.alice(t), w.groups.club);
    expect((await claimRow(t, id))!.status).toBe("submitted");
    expect((await claimRows(t)).filter((r) => r.status === "draft")).toHaveLength(20);
  });

  it("samen met het conceptpad: 10 via submit en 10 via submitNew vullen de daggrens voor allebei", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const viaDraft: ClaimId[] = [];
    for (let i = 0; i < 10; i++) viaDraft.push(await newSubmitted(as.alice(t), w.groups.club, { title: `Oud pad ${i + 1}` }));
    const viaNew = await sendMany(as.alice(t), w.groups.club, 10, "Nieuw pad");
    await withdrawAll(as.alice(t), [...viaDraft, ...viaNew]);
    await expectCode(as.alice(t).mutation(claimsApi.submitNew, newClaimInput(w.groups.club)), "DAILY_SUBMIT_LIMIT");
    const draft = await newDraft(as.alice(t), w.groups.club, { title: "Concept" });
    await expectCode(as.alice(t).mutation(claimsApi.submit, { claimId: draft }), "DAILY_SUBMIT_LIMIT");
  });

  it("samen met het conceptpad: submitted via submitNew telt voor submit", async () => {
    const t = newT();
    const w = await seedWorld(t);
    // Buiten de daggrens: 20 submitted, maar over twee dagen verstuurd.
    await sendMany(as.alice(t), w.groups.club, 10, "Dag 1");
    advance(DAY_MS + 1000);
    await sendMany(as.alice(t), w.groups.club, 10, "Dag 2");
    const draft = await newDraft(as.alice(t), w.groups.club, { title: "Concept", expenseDate: "2026-11-27" });
    await expectCode(as.alice(t).mutation(claimsApi.submit, { claimId: draft }), "SUBMITTED_LIMIT");
    await expectCode(
      as.alice(t).mutation(claimsApi.submitNew, newClaimInput(w.groups.club, { expenseDate: "2026-11-27" })),
      "SUBMITTED_LIMIT",
    );
  });

  it("per lid: alice aan haar grens houdt bob niet tegen", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await sendMany(as.alice(t), w.groups.club, 20);
    const b = await sendNew(as.bob(t), w.groups.club);
    expect((await claimRow(t, b))!.status).toBe("submitted");
  });

  it("twee tegelijk bij 19 verzendingen: nooit meer dan 20 in 24 uur", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const ids = await sendMany(as.alice(t), w.groups.club, 19);
    await withdrawAll(as.alice(t), ids);
    await Promise.allSettled([
      as.alice(t).mutation(claimsApi.submitNew, newClaimInput(w.groups.club, { title: "A" })),
      as.alice(t).mutation(claimsApi.submitNew, newClaimInput(w.groups.club, { title: "B" })),
    ]);
    expect(await claimRows(t)).toHaveLength(20);
  });
});
