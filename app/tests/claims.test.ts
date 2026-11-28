import { ConvexError } from "convex/values";
import { describe, expect, it } from "vitest";
import {
  canWithdraw,
  claimAmountLines,
  claimAmountMuted,
  claimAmounts,
  claimErrorMessage,
  claimFormProblem,
  claimsForList,
  claimStatusSpoken,
  claimStatusView,
  dayFromIso,
  DEFAULT_MONEY_TAB,
  formatAmountInput,
  groupHasClaims,
  isAllowedExpenseDate,
  isoFromDay,
  moneyChoice,
  moneyTabs,
  parseAmount,
  sentDate,
  shownMoneyTab,
  todayInNetherlands,
  withdrawPrompt,
  type ClaimStatus,
} from "../src/lib/claims";
import { claimPath, newClaimPath } from "../src/lib/groupRoutes";

// WP48 — de pure logica van Declaraties in de app.
// Spec: docs/work-packages/WP48-declaraties-app.md §A5 (logica), §A6 (routes),
// A-keuzes 6–13, mockup WP48-mockup.html. Geen UI-tests.
//   - Invariant 4: een bedrag op de cent, invoer met een komma (`42,50`).
//   - Invariant 5: geen datum in de toekomst (de datum in Nederland).
//   - Invariant 7: elke weigering een korte melding, uit de code.
//   - Besluit 1, 2, 6: de tab Geld en de subtabs.
// De datum en het bedrag tegen de backend: tests/expenseClaims/appMatchesBackend.test.ts.

const NBSP = "\u00A0";

// --- bedrag ----------------------------------------------------------------------------

describe("parseAmount: invoer naar centen", () => {
  it.each([
    ["42,50", 4250],
    ["42,5", 4250],
    ["42", 4200],
    ["42,", 4200],
    ["42.50", 4250],
    ["42.5", 4250],
    ["0,01", 1],
    ["0,10", 10],
    ["0.99", 99],
    ["10000", 1_000_000],
    ["10000,00", 1_000_000],
    ["042,50", 4250],
    ["  42,50  ", 4250],
    ["€42,50", 4250],
    ["€ 42,50", 4250],
    [`€${NBSP}42,50`, 4250],
    [" € 7 ", 700],
  ])("'%s' → %i", (text, cents) => {
    expect(parseAmount(text)).toBe(cents);
  });

  it.each([
    [""],
    ["   "],
    ["€"],
    ["0"],
    ["0,00"],
    ["0,0"],
    ["-5"],
    ["-5,00"],
    ["+5"],
    ["42,505"],
    ["42,5,0"],
    ["42,50,"],
    ["1.234,56"],
    ["1,234.56"],
    ["1.234"],
    ["1,000"],
    ["1 000"],
    ["4 2"],
    [",50"],
    [".50"],
    ["abc"],
    ["42,5a"],
    ["1e3"],
    ["0x10"],
    ["10000,01"],
    ["10001"],
    ["99999999999999999999"],
    ["٤٢"],
    ["４２"],
    ["42 €"],
  ])("'%s' → null", (text) => {
    expect(parseAmount(text)).toBeNull();
  });

  it("op de cent: geen float-afronding (0,29 is 29, 1,15 is 115, 9999,99 is 999999)", () => {
    expect(parseAmount("0,29")).toBe(29);
    expect(parseAmount("1,15")).toBe(115);
    expect(parseAmount("4,35")).toBe(435);
    expect(parseAmount("9999,99")).toBe(999_999);
    for (let c = 1; c <= 2000; c++) {
      const text = `${Math.floor(c / 100)},${String(c % 100).padStart(2, "0")}`;
      expect(parseAmount(text), text).toBe(c);
    }
  });
});

describe("formatAmountInput: centen terug naar het invoerveld", () => {
  it.each([
    [4250, "42,50"],
    [4200, "42,00"],
    [5, "0,05"],
    [99, "0,99"],
    [100, "1,00"],
    [123456, "1234,56"],
    [1_000_000, "10000,00"],
  ])("%i → '%s'", (cents, text) => {
    expect(formatAmountInput(cents)).toBe(text);
  });

  it("heen en terug: parseAmount(formatAmountInput(c)) is c", () => {
    for (const c of [1, 2, 9, 10, 99, 100, 101, 4250, 99_999, 100_000, 999_999, 1_000_000]) {
      expect(parseAmount(formatAmountInput(c))).toBe(c);
    }
    for (let c = 1; c <= 1_000_000; c += 997) expect(parseAmount(formatAmountInput(c))).toBe(c);
  });
});

// --- datum -----------------------------------------------------------------------------

describe("todayInNetherlands", () => {
  it.each([
    // Wintertijd (UTC+1).
    [Date.UTC(2026, 10, 27, 11, 0), "2026-11-27"],
    [Date.UTC(2026, 10, 27, 22, 59), "2026-11-27"],
    [Date.UTC(2026, 10, 27, 23, 0), "2026-11-28"],
    [Date.UTC(2026, 11, 31, 23, 0), "2027-01-01"],
    // Zomertijd (UTC+2).
    [Date.UTC(2026, 6, 14, 21, 59), "2026-07-14"],
    [Date.UTC(2026, 6, 14, 22, 0), "2026-07-15"],
    // Rond de omschakeling naar zomertijd (29 maart 2026, 01:00 UTC).
    [Date.UTC(2026, 2, 28, 22, 59), "2026-03-28"],
    [Date.UTC(2026, 2, 28, 23, 0), "2026-03-29"],
    [Date.UTC(2026, 2, 29, 21, 59), "2026-03-29"],
    [Date.UTC(2026, 2, 29, 22, 0), "2026-03-30"],
    // Rond de omschakeling naar wintertijd (25 oktober 2026, 01:00 UTC).
    [Date.UTC(2026, 9, 24, 21, 59), "2026-10-24"],
    [Date.UTC(2026, 9, 24, 22, 0), "2026-10-25"],
    [Date.UTC(2026, 9, 25, 22, 59), "2026-10-25"],
    [Date.UTC(2026, 9, 25, 23, 0), "2026-10-26"],
  ])("%i → %s", (now, iso) => {
    expect(todayInNetherlands(now)).toBe(iso);
  });
});

describe("isAllowedExpenseDate: vanaf 2000-01-01, niet na vandaag in Nederland", () => {
  const now = Date.UTC(2026, 10, 27, 11, 0); // vrijdag 27 november 2026, 12:00 in Nederland

  it("vandaag, gisteren en 2000-01-01 mogen", () => {
    expect(isAllowedExpenseDate("2026-11-27", now)).toBe(true);
    expect(isAllowedExpenseDate("2026-11-26", now)).toBe(true);
    expect(isAllowedExpenseDate("2000-01-01", now)).toBe(true);
  });

  it("morgen, vóór 2000 en geen echte datum niet", () => {
    expect(isAllowedExpenseDate("2026-11-28", now)).toBe(false);
    expect(isAllowedExpenseDate("1999-12-31", now)).toBe(false);
    expect(isAllowedExpenseDate("2026-11-31", now)).toBe(false);
    expect(isAllowedExpenseDate("2026-02-29", now)).toBe(false);
    expect(isAllowedExpenseDate("26-11-2026", now)).toBe(false);
    expect(isAllowedExpenseDate("2026-1-5", now)).toBe(false);
    expect(isAllowedExpenseDate("", now)).toBe(false);
  });

  it("om 00:30 in Nederland is het al de nieuwe dag (23:30 UTC)", () => {
    const late = Date.UTC(2026, 10, 27, 23, 30);
    expect(isAllowedExpenseDate("2026-11-28", late)).toBe(true);
    expect(isAllowedExpenseDate("2026-11-29", late)).toBe(false);
  });
});

describe("de dagkiezer: Day en jjjj-mm-dd", () => {
  it("met voorloopnullen, heen en terug", () => {
    expect(isoFromDay({ year: 2026, month: 3, day: 5 })).toBe("2026-03-05");
    expect(isoFromDay({ year: 2026, month: 11, day: 26 })).toBe("2026-11-26");
    expect(dayFromIso("2026-03-05")).toEqual({ year: 2026, month: 3, day: 5 });
    expect(dayFromIso("2000-01-01")).toEqual({ year: 2000, month: 1, day: 1 });
    for (const iso of ["2000-01-01", "2026-02-28", "2028-02-29", "2026-12-31"]) {
      expect(isoFromDay(dayFromIso(iso))).toBe(iso);
    }
  });
});

describe("sentDate: de verzenddatum in Nederland, d-m-jjjj", () => {
  it.each([
    [Date.UTC(2026, 9, 13, 10, 0), "13-10-2026"],
    [Date.UTC(2026, 10, 26, 22, 59), "26-11-2026"],
    [Date.UTC(2026, 10, 26, 23, 30), "27-11-2026"],
    [Date.UTC(2026, 6, 1, 22, 30), "2-7-2026"],
    [Date.UTC(2026, 11, 31, 23, 0), "1-1-2027"],
  ])("%i → %s", (ms, text) => {
    expect(sentDate(ms)).toBe(text);
  });
});

// --- het formulier en de meldingen -------------------------------------------------------

describe("claimFormProblem: wat de backend zou weigeren, in zijn volgorde", () => {
  const now = Date.UTC(2026, 10, 27, 11, 0);
  const ok = { title: "Bier borrel", expenseDate: "2026-11-26", amountText: "42,50" };

  it("alles goed: null", () => {
    expect(claimFormProblem(ok, now)).toBeNull();
    expect(claimFormProblem({ ...ok, title: "  Bier  " }, now)).toBeNull();
    expect(claimFormProblem({ ...ok, title: "a".repeat(80) }, now)).toBeNull();
    expect(claimFormProblem({ ...ok, title: "🍺".repeat(80) }, now)).toBeNull();
  });

  it("titel leeg of te lang: TITLE_INVALID, vóór datum en bedrag", () => {
    expect(claimFormProblem({ ...ok, title: "" }, now)).toBe("TITLE_INVALID");
    expect(claimFormProblem({ ...ok, title: "   " }, now)).toBe("TITLE_INVALID");
    expect(claimFormProblem({ ...ok, title: "a".repeat(81) }, now)).toBe("TITLE_INVALID");
    expect(claimFormProblem({ title: "", expenseDate: "2026-11-28", amountText: "" }, now)).toBe("TITLE_INVALID");
  });

  it("datum in de toekomst: DATE_INVALID, vóór het bedrag", () => {
    expect(claimFormProblem({ ...ok, expenseDate: "2026-11-28" }, now)).toBe("DATE_INVALID");
    expect(claimFormProblem({ ...ok, expenseDate: "2026-11-28", amountText: "" }, now)).toBe("DATE_INVALID");
  });

  it("bedrag ongeldig: AMOUNT_INVALID", () => {
    for (const amountText of ["", "0", "abc", "10000,01", "1.234,56"]) {
      expect(claimFormProblem({ ...ok, amountText }, now), amountText).toBe("AMOUNT_INVALID");
    }
  });
});

describe("claimErrorMessage: uit de code, nooit uit de fouttekst", () => {
  const err = (code: string) => new ConvexError({ code });

  it.each([
    ["NOT_MEMBER", "Je bent geen lid meer van deze groep."],
    ["CLAIMS_DISABLED", "In deze groep kun je niet declareren."],
    ["TITLE_INVALID", "Vul bij Wat een omschrijving in van hoogstens 80 tekens, zonder tab of onzichtbaar teken."],
    ["DATE_INVALID", "Kies een datum die niet in de toekomst ligt."],
    ["AMOUNT_INVALID", `Vul een bedrag in van €${NBSP}0,01 tot €${NBSP}10.000,00.`],
    ["SUBMITTED_LIMIT", "Je hebt al 20 declaraties die nog niet zijn verwerkt. Wacht tot de penningmeester ze verwerkt."],
    ["DAILY_SUBMIT_LIMIT", "Je hebt in 24 uur al 20 declaraties verstuurd. Probeer het later opnieuw."],
    ["CLAIMS_LIMIT", "Je hebt het maximum aantal declaraties bereikt. Vraag de penningmeester om oude op te ruimen."],
  ])("versturen, %s", (code, text) => {
    expect(claimErrorMessage(err(code), "send")).toBe(text);
  });

  it("intrekken: WRONG_STATUS en NOT_MEMBER", () => {
    expect(claimErrorMessage(err("WRONG_STATUS"), "withdraw")).toBe("Deze declaratie is al ingetrokken.");
    expect(claimErrorMessage(err("NOT_MEMBER"), "withdraw")).toBe("Je bent geen lid meer van deze groep.");
  });

  const SEND = "Versturen lukt nu niet. Controleer je internetverbinding en probeer het opnieuw.";
  const WITHDRAW = "Intrekken lukt nu niet. Controleer je internetverbinding en probeer het opnieuw.";

  it("elke andere fout: de algemene melding van die handeling", () => {
    for (const e of [
      new Error("Server Error"),
      new Error("NOT_MEMBER"),
      new ConvexError("NOT_MEMBER"),
      new ConvexError({ code: "DRAFT_LIMIT" }),
      new ConvexError({ code: "IETS_ANDERS" }),
      new ConvexError({ code: 42 }),
      new ConvexError({}),
      null,
      undefined,
      "NOT_MEMBER",
      { code: "NOT_MEMBER" },
    ]) {
      expect(claimErrorMessage(e, "send")).toBe(SEND);
      expect(claimErrorMessage(e, "withdraw")).toBe(WITHDRAW);
    }
  });

  // Fix-cyclus 1, F9: een code die een naam van Object.prototype is, is geen bekende code.
  it("F9: codes als toString, constructor en __proto__ geven de algemene melding", () => {
    for (const code of ["toString", "constructor", "__proto__", "hasOwnProperty", "valueOf", "isPrototypeOf"]) {
      expect(claimErrorMessage(err(code), "send"), code).toBe(SEND);
      expect(claimErrorMessage(err(code), "withdraw"), code).toBe(WITHDRAW);
    }
  });

  it("geen code wordt letterlijk getoond", () => {
    for (const code of ["NOT_MEMBER", "CLAIMS_DISABLED", "AMOUNT_INVALID", "CLAIMS_LIMIT", "WRONG_STATUS"]) {
      expect(claimErrorMessage(err(code), "send")).not.toContain(code);
    }
  });
});

// --- status en bedragen --------------------------------------------------------------------

describe("claimStatusView: label en toon", () => {
  it.each<[ClaimStatus, string, string]>([
    ["submitted", "Verzonden", "sent"],
    ["processed", "Verwerkt", "done"],
    ["adjusted", "Verwerkt *", "done"],
    ["rejected", "Afgewezen", "refused"],
    ["withdrawn", "Ingetrokken", "gone"],
    ["draft", "Concept", "gone"],
  ])("%s → %s (%s)", (status, label, tone) => {
    expect(claimStatusView(status)).toEqual({ label, tone });
  });
});

// Fix-cyclus 1, F6: de schermlezer leest de `*` niet voor.
describe("claimStatusSpoken: wat de schermlezer zegt", () => {
  it.each<[ClaimStatus, string]>([
    ["submitted", "Verzonden"],
    ["processed", "Verwerkt"],
    ["adjusted", "Verwerkt, ander bedrag"],
    ["rejected", "Afgewezen"],
    ["withdrawn", "Ingetrokken"],
    ["draft", "Concept"],
  ])("%s → %s", (status, spoken) => {
    expect(claimStatusSpoken(status)).toBe(spoken);
  });

  it("geen sterretje in wat de schermlezer zegt", () => {
    for (const status of ["submitted", "processed", "adjusted", "rejected", "withdrawn", "draft"] as const) {
      expect(claimStatusSpoken(status)).not.toContain("*");
    }
  });
});

type C = { status: ClaimStatus; amountCents: number; processedCents: number | null };

describe("claimAmounts: het bedrag in de lijst", () => {
  it("Verwerkt *: het verwerkte bedrag, het gedeclareerde doorgestreept", () => {
    expect(claimAmounts({ status: "adjusted", amountCents: 25000, processedCents: 24000 })).toEqual({
      shown: 24000,
      struck: 25000,
    });
  });

  it.each<C>([
    { status: "submitted", amountCents: 4250, processedCents: null },
    { status: "processed", amountCents: 3800, processedCents: 3800 },
    { status: "rejected", amountCents: 2500, processedCents: null },
    { status: "withdrawn", amountCents: 1200, processedCents: null },
    // Ingetrokken na een besluit: het besluit blijft staan, maar de status telt.
    { status: "withdrawn", amountCents: 25000, processedCents: 24000 },
  ])("anders het gedeclareerde, niets doorgestreept (%o)", (claim) => {
    expect(claimAmounts(claim)).toEqual({ shown: claim.amountCents, struck: null });
  });
});

// Gate-besluit G1: het bedrag is grijs en niet vet als het niet meetelt.
describe("claimAmountMuted: grijs bij Ingetrokken en Afgewezen (G1)", () => {
  it.each<[ClaimStatus, boolean]>([
    ["submitted", false],
    ["processed", false],
    ["adjusted", false],
    ["rejected", true],
    ["withdrawn", true],
    ["draft", false],
  ])("%s → %s", (status, muted) => {
    expect(claimAmountMuted(status)).toBe(muted);
  });

  it("grijs is nooit doorgestreept: doorstrepen alleen bij Verwerkt *", () => {
    for (const claim of [
      { status: "rejected" as const, amountCents: 2500, processedCents: null },
      { status: "withdrawn" as const, amountCents: 25000, processedCents: 24000 },
    ]) {
      expect(claimAmountMuted(claim.status)).toBe(true);
      expect(claimAmounts(claim).struck).toBeNull();
    }
  });
});

describe("claimAmountLines: de bedragen op het scherm Declaratie", () => {
  it("Verwerkt *: Gedeclareerd en Verwerkt", () => {
    expect(claimAmountLines({ status: "adjusted", amountCents: 25000, processedCents: 24000 })).toEqual([
      { label: "Gedeclareerd", cents: 25000 },
      { label: "Verwerkt", cents: 24000 },
    ]);
  });

  it.each<C>([
    { status: "submitted", amountCents: 4250, processedCents: null },
    { status: "processed", amountCents: 3800, processedCents: 3800 },
    { status: "rejected", amountCents: 2500, processedCents: null },
    { status: "withdrawn", amountCents: 25000, processedCents: 24000 },
  ])("anders alleen Gedeclareerd (%o)", (claim) => {
    expect(claimAmountLines(claim)).toEqual([{ label: "Gedeclareerd", cents: claim.amountCents }]);
  });
});

describe("intrekken", () => {
  it.each<[ClaimStatus, boolean]>([
    ["submitted", true],
    ["processed", true],
    ["adjusted", true],
    ["rejected", true],
    ["withdrawn", false],
    ["draft", false],
  ])("canWithdraw(%s) = %s", (status, yes) => {
    expect(canWithdraw(status)).toBe(yes);
  });

  it("de vraag in de bevestiging", () => {
    expect(withdrawPrompt("Bier borrel")).toBe("Bier borrel intrekken? Dit is definitief.");
  });
});

describe("claimsForList: de lijst zonder concepten", () => {
  it("concepten eruit, de volgorde van de backend blijft", () => {
    const list = [
      { _id: "c", status: "submitted" as const },
      { _id: "d", status: "draft" as const },
      { _id: "b", status: "adjusted" as const },
      { _id: "a", status: "withdrawn" as const },
    ];
    expect(claimsForList(list).map((x: { _id: string }) => x._id)).toEqual(["c", "b", "a"]);
  });

  it("laden of leeg: leeg", () => {
    expect(claimsForList(undefined)).toEqual([]);
    expect(claimsForList([])).toEqual([]);
  });
});

// --- de tab Geld en de subtabs --------------------------------------------------------------

describe("groupHasClaims: het antwoord van isEnabled", () => {
  it("alleen bij true; zolang het laadt: nee", () => {
    expect(groupHasClaims(true)).toBe(true);
    expect(groupHasClaims(false)).toBe(false);
    expect(groupHasClaims(undefined)).toBe(false);
  });
});

describe("moneyTabs: subtabs alleen als er beide zijn (besluit 2)", () => {
  it("beide: Declaraties, dan Afrekeningen", () => {
    expect(moneyTabs({ hasSettlements: true, hasClaims: true })).toEqual([
      { key: "declaraties", title: "Declaraties" },
      { key: "afrekeningen", title: "Afrekeningen" },
    ]);
  });

  it("één of geen van beide: geen subtabs", () => {
    expect(moneyTabs({ hasSettlements: true, hasClaims: false })).toEqual([]);
    expect(moneyTabs({ hasSettlements: false, hasClaims: true })).toEqual([]);
    expect(moneyTabs({ hasSettlements: false, hasClaims: false })).toEqual([]);
  });
});

describe("shownMoneyTab: wat er onder Geld staat", () => {
  it("de standaard-subtab is Declaraties (besluit 6, A-keuze 6)", () => {
    expect(DEFAULT_MONEY_TAB).toBe("declaraties");
  });

  it("beide: de keuze van het lid, zonder keuze de standaard", () => {
    expect(shownMoneyTab({ hasSettlements: true, hasClaims: true, selected: null })).toBe("declaraties");
    expect(shownMoneyTab({ hasSettlements: true, hasClaims: true, selected: "afrekeningen" })).toBe("afrekeningen");
    expect(shownMoneyTab({ hasSettlements: true, hasClaims: true, selected: "declaraties" })).toBe("declaraties");
  });

  it("alleen één: dat ene, ook als het lid eerder de andere koos (A1.12)", () => {
    expect(shownMoneyTab({ hasSettlements: false, hasClaims: true, selected: null })).toBe("declaraties");
    expect(shownMoneyTab({ hasSettlements: false, hasClaims: true, selected: "afrekeningen" })).toBe("declaraties");
    expect(shownMoneyTab({ hasSettlements: true, hasClaims: false, selected: null })).toBe("afrekeningen");
    expect(shownMoneyTab({ hasSettlements: true, hasClaims: false, selected: "declaraties" })).toBe("afrekeningen");
  });

  it("geen van beide: niets", () => {
    expect(shownMoneyTab({ hasSettlements: false, hasClaims: false, selected: null })).toBeNull();
    expect(shownMoneyTab({ hasSettlements: false, hasClaims: false, selected: "declaraties" })).toBeNull();
  });
});

describe("F5: moneyChoice, een keuze vervalt als de subtabs verdwijnen", () => {
  const both = { hasSettlements: true, hasClaims: true };

  it("beide subtabs: de keuze blijft", () => {
    expect(moneyChoice("afrekeningen", both)).toBe("afrekeningen");
    expect(moneyChoice("declaraties", both)).toBe("declaraties");
    expect(moneyChoice(null, both)).toBeNull();
  });

  it("één of geen: de keuze vervalt", () => {
    for (const opts of [
      { hasSettlements: false, hasClaims: true },
      { hasSettlements: true, hasClaims: false },
      { hasSettlements: false, hasClaims: false },
    ]) {
      expect(moneyChoice("afrekeningen", opts)).toBeNull();
      expect(moneyChoice("declaraties", opts)).toBeNull();
      expect(moneyChoice(null, opts)).toBeNull();
    }
  });

  it("verdwijnt Afrekeningen en komt hij terug: weer de standaard, niet de oude keuze", () => {
    let selected: "declaraties" | "afrekeningen" | null = "afrekeningen";
    const steps = [
      { hasSettlements: true, hasClaims: true },
      { hasSettlements: false, hasClaims: true },
      { hasSettlements: true, hasClaims: true },
    ];
    const shown: (string | null)[] = [];
    for (const opts of steps) {
      selected = moneyChoice(selected, opts);
      shown.push(shownMoneyTab({ ...opts, selected }));
    }
    expect(shown).toEqual(["afrekeningen", "declaraties", DEFAULT_MONEY_TAB]);
    expect(selected).toBeNull();
  });
});

// --- routes ----------------------------------------------------------------------------

describe("routes onder de groep (§A6)", () => {
  it("nieuwe declaratie en één declaratie, elk deel gecodeerd, niet onder geld/", () => {
    expect(newClaimPath("g1")).toBe("/groep/g1/nieuwe-declaratie");
    expect(claimPath("g1", "c1")).toBe("/groep/g1/declaratie/c1");
    expect(claimPath("g 1", "c/1")).toBe("/groep/g%201/declaratie/c%2F1");
    expect(newClaimPath("g/1")).toBe("/groep/g%2F1/nieuwe-declaratie");
  });
});
