import { describe, expect, it, vi } from "vitest";
import {
  as,
  claimRow,
  claimRows,
  claimsApi,
  claimsOk,
  configureClaims,
  decideOk,
  draftInput,
  dropWindow,
  expectCode,
  newClaimInput,
  newDraft,
  newSubmitted,
  newT,
  processClaim,
  purge,
  read,
  reject,
  seedWorld,
  sendNew,
  setWindow,
  snapshot,
  TODAY,
  useClaimsEnv,
  type T,
  type World,
} from "./_claims";

// WP49 §A6 — versturen weigert als declaraties dicht zijn (invariant 4).
//   - Nieuwe foutcode CLAIMS_CLOSED; er verandert niets.
//   - submitNew: NOT_MEMBER → CLAIMS_DISABLED → CLAIMS_CLOSED → invoer → grenzen.
//   - submit: NOT_MEMBER → CLAIMS_DISABLED → WRONG_STATUS → CLAIMS_CLOSED → grenzen.
//   - Dicht: geen stand, openUntil null, of een einddatum die voorbij is
//     (datum in Nederland).
//   - Intrekken, concepten, listMine, isEnabled, besluiten en opruimen gaan
//     door (besluit 4, A1.5).
//   - Alleen de stand van de groep van CLAIMS_GROUP_ID telt.
// Spec: docs/work-packages/WP49-declaraties-open-dicht.md §A6.

useClaimsEnv();

type CloseWay = { label: string; close: (t: T, w: World) => Promise<void> };

const CLOSE_WAYS: CloseWay[] = [
  { label: "geen stand", close: (t, w) => dropWindow(t, w.groups.club) },
  { label: "dichtgezet (null)", close: (t, w) => setWindow(t, w.groups.club, null) },
  { label: "einddatum gisteren", close: (t, w) => setWindow(t, w.groups.club, "2026-11-26") },
];

describe("§A6: submitNew bij dicht", () => {
  for (const way of CLOSE_WAYS) {
    it(`${way.label}: CLAIMS_CLOSED, er verandert niets`, async () => {
      const t = newT();
      const w = await seedWorld(t);
      await way.close(t, w);
      const before = await snapshot(t);
      await expectCode(as.alice(t).mutation(claimsApi.submitNew, newClaimInput(w.groups.club)), "CLAIMS_CLOSED");
      expect(await snapshot(t)).toEqual(before);
    });
  }

  it("einddatum vandaag: versturen lukt tot 24:00 Nederlandse tijd, daarna CLAIMS_CLOSED", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await setWindow(t, w.groups.club, TODAY);
    vi.setSystemTime(Date.UTC(2026, 10, 27, 22, 59, 59, 0));
    await sendNew(as.alice(t), w.groups.club);
    vi.setSystemTime(Date.UTC(2026, 10, 27, 23, 0, 0, 0));
    await expectCode(
      as.alice(t).mutation(claimsApi.submitNew, newClaimInput(w.groups.club, { title: "Te laat" })),
      "CLAIMS_CLOSED",
    );
    expect(await claimRows(t)).toHaveLength(1);
  });

  it("weer open: versturen lukt weer", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await setWindow(t, w.groups.club, null);
    await expectCode(as.alice(t).mutation(claimsApi.submitNew, newClaimInput(w.groups.club)), "CLAIMS_CLOSED");
    await setWindow(t, w.groups.club, "2026-12-15");
    const id = await sendNew(as.alice(t), w.groups.club);
    expect((await claimRow(t, id))!.status).toBe("submitted");
  });

  it("volgorde: een niet-lid krijgt NOT_MEMBER, ook bij dicht", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await setWindow(t, w.groups.club, null);
    await expectCode(as.carol(t).mutation(claimsApi.submitNew, newClaimInput(w.groups.club)), "NOT_MEMBER");
    await expectCode(as.wm(t).mutation(claimsApi.submitNew, newClaimInput(w.groups.club)), "NOT_MEMBER");
    await expectCode(as.dave(t).mutation(claimsApi.submitNew, newClaimInput(w.groups.club)), "NOT_MEMBER");
  });

  it("volgorde: in een andere groep CLAIMS_DISABLED, ook als die en de groep van declaraties dicht zijn", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await setWindow(t, w.groups.club, null);
    await setWindow(t, w.groups.other, null);
    await expectCode(as.alice(t).mutation(claimsApi.submitNew, newClaimInput(w.groups.other)), "CLAIMS_DISABLED");
  });

  it("volgorde: CLAIMS_CLOSED vóór de invoer", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await setWindow(t, w.groups.club, null);
    for (const over of [{ title: "" }, { expenseDate: "kapot" }, { amountCents: 0 }]) {
      await expectCode(
        as.alice(t).mutation(claimsApi.submitNew, newClaimInput(w.groups.club, over)),
        "CLAIMS_CLOSED",
      );
    }
    expect(await claimRows(t)).toEqual([]);
  });

  it("volgorde: CLAIMS_CLOSED vóór de grenzen (20 submitted)", async () => {
    const t = newT();
    const w = await seedWorld(t);
    for (let i = 0; i < 20; i++) await sendNew(as.alice(t), w.groups.club, { title: `D${i}` });
    await expectCode(as.alice(t).mutation(claimsApi.submitNew, newClaimInput(w.groups.club)), "SUBMITTED_LIMIT");
    await setWindow(t, w.groups.club, null);
    await expectCode(as.alice(t).mutation(claimsApi.submitNew, newClaimInput(w.groups.club)), "CLAIMS_CLOSED");
  });

  it("de invoer telt pas als het open is: open met een fout bedrag geeft AMOUNT_INVALID", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await expectCode(
      as.alice(t).mutation(claimsApi.submitNew, newClaimInput(w.groups.club, { amountCents: 0 })),
      "AMOUNT_INVALID",
    );
  });
});

describe("§A6: submit (conceptpad) bij dicht", () => {
  for (const way of CLOSE_WAYS) {
    it(`${way.label}: CLAIMS_CLOSED; het concept blijft concept, revision gelijk`, async () => {
      const t = newT();
      const w = await seedWorld(t);
      const id = await newDraft(as.alice(t), w.groups.club);
      await way.close(t, w);
      const before = await snapshot(t);
      await expectCode(as.alice(t).mutation(claimsApi.submit, { claimId: id }), "CLAIMS_CLOSED");
      expect(await snapshot(t)).toEqual(before);
      expect((await claimRow(t, id))!).toMatchObject({ status: "draft", revision: 1, submittedAt: null });
    });
  }

  it("weer open: hetzelfde concept verzenden lukt", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const id = await newDraft(as.alice(t), w.groups.club);
    await setWindow(t, w.groups.club, null);
    await expectCode(as.alice(t).mutation(claimsApi.submit, { claimId: id }), "CLAIMS_CLOSED");
    await setWindow(t, w.groups.club, "2026-12-15");
    await as.alice(t).mutation(claimsApi.submit, { claimId: id });
    expect((await claimRow(t, id))!).toMatchObject({ status: "submitted", revision: 2 });
  });

  it("volgorde: het concept van een ander, voor een lid of een niet-lid: NOT_MEMBER", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const id = await newDraft(as.alice(t), w.groups.club);
    await setWindow(t, w.groups.club, null);
    await expectCode(as.bob(t).mutation(claimsApi.submit, { claimId: id }), "NOT_MEMBER");
    await expectCode(as.carol(t).mutation(claimsApi.submit, { claimId: id }), "NOT_MEMBER");
  });

  it("volgorde: een concept in een groep die niet (meer) die van CLAIMS_GROUP_ID is: CLAIMS_DISABLED", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const id = await newDraft(as.alice(t), w.groups.club);
    await setWindow(t, w.groups.club, null);
    await setWindow(t, w.groups.other, null);
    configureClaims(w.groups.other);
    await expectCode(as.alice(t).mutation(claimsApi.submit, { claimId: id }), "CLAIMS_DISABLED");
  });

  it("volgorde: WRONG_STATUS vóór CLAIMS_CLOSED (al verzonden)", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const id = await newSubmitted(as.alice(t), w.groups.club);
    await setWindow(t, w.groups.club, null);
    await expectCode(as.alice(t).mutation(claimsApi.submit, { claimId: id }), "WRONG_STATUS");
  });

  it("volgorde: CLAIMS_CLOSED vóór de grenzen (20 submitted)", async () => {
    const t = newT();
    const w = await seedWorld(t);
    for (let i = 0; i < 20; i++) await sendNew(as.alice(t), w.groups.club, { title: `D${i}` });
    const id = await newDraft(as.alice(t), w.groups.club);
    await expectCode(as.alice(t).mutation(claimsApi.submit, { claimId: id }), "SUBMITTED_LIMIT");
    await setWindow(t, w.groups.club, null);
    await expectCode(as.alice(t).mutation(claimsApi.submit, { claimId: id }), "CLAIMS_CLOSED");
  });
});

describe("§A6, besluit 4: bij dicht gaat de rest door", () => {
  it("intrekken: van verzonden en van besloten", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const a = await sendNew(as.alice(t), w.groups.club, { title: "A" });
    const b = await sendNew(as.alice(t), w.groups.club, { title: "B" });
    await processClaim(t, b);
    await setWindow(t, w.groups.club, null);
    await as.alice(t).mutation(claimsApi.withdraw, { claimId: a });
    await as.alice(t).mutation(claimsApi.withdraw, { claimId: b });
    expect((await claimRow(t, a))!.status).toBe("withdrawn");
    expect((await claimRow(t, b))!.status).toBe("withdrawn");
  });

  it("concepten: bewaren, wijzigen en weggooien (A1.5)", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await setWindow(t, w.groups.club, null);
    const id = await newDraft(as.alice(t), w.groups.club);
    await as.alice(t).mutation(claimsApi.saveDraft, draftInput(w.groups.club, { claimId: id, title: "Anders" }));
    expect((await claimRow(t, id))!).toMatchObject({ status: "draft", title: "Anders", revision: 2 });
    await as.alice(t).mutation(claimsApi.deleteDraft, { claimId: id });
    expect(await claimRow(t, id)).toBeNull();
  });

  it("listMine en isEnabled: zoals in WP45 en WP45b", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await sendNew(as.alice(t), w.groups.club);
    await setWindow(t, w.groups.club, null);
    expect(await as.alice(t).query(claimsApi.listMine, { groupId: w.groups.club })).toHaveLength(1);
    expect(await as.alice(t).query(claimsApi.isEnabled, { groupId: w.groups.club })).toBe(true);
    await dropWindow(t, w.groups.club);
    expect(await as.alice(t).query(claimsApi.isEnabled, { groupId: w.groups.club })).toBe(true);
  });

  it("het clubboek: lezen, besluiten (ook herzien) en opruimen", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const a = await sendNew(as.alice(t), w.groups.club, { title: "A" });
    const b = await sendNew(as.bob(t), w.groups.club, { title: "B" });
    await setWindow(t, w.groups.club, null);
    expect((await claimsOk(t)).map((c) => c.id).sort()).toEqual([a, b].sort());
    const ra = await processClaim(t, a);
    const ra2 = await decideOk(t, { id: a, status: "adjusted", processedCents: 100, note: null, revision: ra });
    const rb = await reject(t, b);
    const { status, body } = await read(await purge(t, { claims: [{ id: a, revision: ra2 }, { id: b, revision: rb }] }));
    expect(status).toBe(200);
    expect(body.deleted).toEqual([a, b]);
  });
});

describe("§A2: alleen de stand van de groep van CLAIMS_GROUP_ID telt", () => {
  it("een open stand van een andere groep opent de groep van declaraties niet", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await setWindow(t, w.groups.club, null);
    await setWindow(t, w.groups.other, "2026-12-15");
    await expectCode(as.alice(t).mutation(claimsApi.submitNew, newClaimInput(w.groups.club)), "CLAIMS_CLOSED");
  });

  it("een andere CLAIMS_GROUP_ID: de open stand van de oude groep telt niet; de nieuwe groep zonder stand is dicht", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await dropWindow(t, w.groups.other);
    configureClaims(w.groups.other);
    await expectCode(as.alice(t).mutation(claimsApi.submitNew, newClaimInput(w.groups.other)), "CLAIMS_CLOSED");
    await expectCode(as.dave(t).mutation(claimsApi.submitNew, newClaimInput(w.groups.other)), "CLAIMS_CLOSED");
    await expectCode(as.alice(t).mutation(claimsApi.submitNew, newClaimInput(w.groups.club)), "CLAIMS_DISABLED");
    expect(await claimRows(t)).toEqual([]);
  });

  it("A1.2: terug naar de oude groep: zijn stand van toen telt weer", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await dropWindow(t, w.groups.other);
    configureClaims(w.groups.other);
    await expectCode(as.alice(t).mutation(claimsApi.submitNew, newClaimInput(w.groups.other)), "CLAIMS_CLOSED");
    configureClaims(w.groups.club);
    const id = await sendNew(as.alice(t), w.groups.club);
    expect((await claimRow(t, id))!.status).toBe("submitted");
  });
});
