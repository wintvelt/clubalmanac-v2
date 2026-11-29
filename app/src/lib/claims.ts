import { ConvexError } from "convex/values";
import type { Day } from "./groupAdmin";
import { formatEuro, formatShortDate } from "./settlements";

// WP48 — Declaraties in de app: de pure logica (geen React). Spec:
// docs/work-packages/WP48-declaraties-app.md §A5, A-keuzes 5–13. De datum en
// het bedrag rekent de app zelf uit, zonder code te delen met de backend
// (convex/lib/claimShape.ts); tests/expenseClaims/appMatchesBackend.test.ts
// houdt ze gelijk.

export type ClaimStatus = "draft" | "submitted" | "processed" | "adjusted" | "rejected" | "withdrawn";
export type ClaimTone = "sent" | "done" | "refused" | "gone";
export type ClaimErrorCode = "TITLE_INVALID" | "DATE_INVALID" | "AMOUNT_INVALID";

const AMOUNT_MAX_CENTS = 1_000_000;
const TITLE_MAX = 80;
const MIN_DATE = "2000-01-01";

// --- bedrag ----------------------------------------------------------------------------

// Alleen 0–9 (geen andere cijfers), één scheidingsteken met hoogstens twee
// cijfers erachter. Geen duizendtallen: `1.234` is ongeldig, nooit 1234 of 1,234.
const AMOUNT = /^([0-9]+)(?:[.,]([0-9]{0,2}))?$/;

/** Invoer naar centen, of `null` als het geen bedrag van € 0,01 tot € 10.000,00 is (A-keuze 7). */
export function parseAmount(text: string): number | null {
  let s = text.trim();
  if (s.startsWith("€")) s = s.slice(1).replace(/^[  ]+/, "");
  const m = AMOUNT.exec(s);
  if (!m) return null;
  // Zonder float: de euro's als geheel getal, de centen als twee cijfers.
  const euros = (m[1] ?? "").replace(/^0+(?=[0-9])/, "");
  if (euros.length > 5) return null;
  const cents = Number(euros) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
  return cents >= 1 && cents <= AMOUNT_MAX_CENTS ? cents : null;
}

/** Centen terug naar het invoerveld: `4250` → `42,50`, zonder euroteken en duizendtallen. */
export function formatAmountInput(cents: number): string {
  const c = Math.trunc(cents);
  return `${Math.floor(c / 100)},${String(c % 100).padStart(2, "0")}`;
}

// --- datum -----------------------------------------------------------------------------

const HOUR = 60 * 60 * 1000;

// 01:00 UTC op de laatste zondag van de maand: daar wisselt de zomertijd in de EU.
function switchAt(year: number, monthIndex: number): number {
  const last = new Date(Date.UTC(year, monthIndex + 1, 0));
  return Date.UTC(year, monthIndex, last.getUTCDate() - last.getUTCDay(), 1);
}

/**
 * Vandaag in Nederland als `jjjj-mm-dd` (A1.9): UTC+1, en UTC+2 van de laatste
 * zondag van maart tot de laatste zondag van oktober. Uitgerekend, niet uit de
 * tijdzone-gegevens van het toestel.
 */
export function todayInNetherlands(now: number): string {
  const year = new Date(now).getUTCFullYear();
  const summer = now >= switchAt(year, 2) && now < switchAt(year, 9);
  return new Date(now + (summer ? 2 : 1) * HOUR).toISOString().slice(0, 10);
}

const ISO = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/;

function isRealDate(iso: string): boolean {
  const m = ISO.exec(iso);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = new Date(Date.UTC(y, mo - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d;
}

/** Een echte datum, vanaf 2000-01-01, niet na vandaag in Nederland (invariant 5). */
export function isAllowedExpenseDate(iso: string, now: number): boolean {
  return isRealDate(iso) && iso >= MIN_DATE && iso <= todayInNetherlands(now);
}

/** `jjjj-mm-dd` naar de `Day` van de dagkiezer. */
export function dayFromIso(iso: string): Day {
  const [y, m, d] = iso.split("-").map(Number);
  return { year: y ?? 0, month: m ?? 0, day: d ?? 0 };
}

/** De `Day` van de dagkiezer naar `jjjj-mm-dd`, met voorloopnullen. */
export function isoFromDay(day: Day): string {
  const pad = (n: number, w: number) => String(n).padStart(w, "0");
  return `${pad(day.year, 4)}-${pad(day.month, 2)}-${pad(day.day, 2)}`;
}

/** De eerste dag die de kiezer toont. */
export const FIRST_EXPENSE_DAY: Day = dayFromIso(MIN_DATE);

/** De verzenddatum als `d-m-jjjj`, de datum in Nederland (besluit 5). */
export function sentDate(submittedAt: number): string {
  return formatShortDate(todayInNetherlands(submittedAt));
}

// --- het formulier en de meldingen -------------------------------------------------------

/**
 * Wat de backend zou weigeren, vóór versturen, in zijn volgorde (A-keuze 13).
 * De tekenregel van de titel controleert alleen de backend.
 */
export function claimFormProblem(
  form: { title: string; expenseDate: string; amountText: string },
  now: number,
): ClaimErrorCode | null {
  const length = Array.from(form.title.trim()).length;
  if (length < 1 || length > TITLE_MAX) return "TITLE_INVALID";
  if (!isAllowedExpenseDate(form.expenseDate, now)) return "DATE_INVALID";
  if (parseAmount(form.amountText) === null) return "AMOUNT_INVALID";
  return null;
}

const MESSAGES: Record<string, string> = {
  NOT_MEMBER: "Je bent geen lid meer van deze groep.",
  CLAIMS_DISABLED: "In deze groep kun je niet declareren.",
  TITLE_INVALID: "Vul bij Wat een omschrijving in van hoogstens 80 tekens, zonder tab of onzichtbaar teken.",
  DATE_INVALID: "Kies een datum die niet in de toekomst ligt.",
  AMOUNT_INVALID: `Vul een bedrag in van ${formatEuro(1)} tot ${formatEuro(AMOUNT_MAX_CENTS)}.`,
  SUBMITTED_LIMIT: "Je hebt al 20 declaraties die nog niet zijn verwerkt. Wacht tot de penningmeester ze verwerkt.",
  DAILY_SUBMIT_LIMIT: "Je hebt in 24 uur al 20 declaraties verstuurd. Probeer het later opnieuw.",
  CLAIMS_LIMIT: "Je hebt het maximum aantal declaraties bereikt. Vraag de penningmeester om oude op te ruimen.",
  WRONG_STATUS: "Deze declaratie is al ingetrokken.",
};

const GENERAL: Record<"send" | "withdraw", string> = {
  send: "Versturen lukt nu niet. Controleer je internetverbinding en probeer het opnieuw.",
  withdraw: "Intrekken lukt nu niet. Controleer je internetverbinding en probeer het opnieuw.",
};

/** De `code` van een `ConvexError`, of `null`. Nooit uit de fouttekst. */
export function codeOf(error: unknown): string | null {
  if (!(error instanceof ConvexError)) return null;
  const data: unknown = error.data;
  if (typeof data !== "object" || data === null) return null;
  const code: unknown = (data as { code?: unknown }).code;
  return typeof code === "string" ? code : null;
}

/** De melding bij een weigering, alleen uit de `code` (invariant 7); anders de algemene. */
export function claimErrorMessage(error: unknown, action: "send" | "withdraw"): string {
  const code = codeOf(error);
  if (code !== null && Object.prototype.hasOwnProperty.call(MESSAGES, code)) return MESSAGES[code] as string;
  return GENERAL[action];
}

// --- status en bedragen --------------------------------------------------------------------

const STATUS_VIEW: Record<ClaimStatus, { label: string; tone: ClaimTone }> = {
  submitted: { label: "Verzonden", tone: "sent" },
  processed: { label: "Verwerkt", tone: "done" },
  adjusted: { label: "Verwerkt *", tone: "done" },
  rejected: { label: "Afgewezen", tone: "refused" },
  withdrawn: { label: "Ingetrokken", tone: "gone" },
  draft: { label: "Concept", tone: "gone" },
};

export function claimStatusView(status: ClaimStatus): { label: string; tone: ClaimTone } {
  return { ...STATUS_VIEW[status] };
}

/** F6: wat de schermlezer zegt; de `*` van Verwerkt * leest hij niet voor. */
export function claimStatusSpoken(status: ClaimStatus): string {
  return status === "adjusted" ? "Verwerkt, ander bedrag" : STATUS_VIEW[status].label;
}

type Amounts = { status: ClaimStatus; amountCents: number; processedCents: number | null };

/** In de lijst: bij Verwerkt * het verwerkte bedrag, met het gedeclareerde doorgestreept. */
export function claimAmounts(claim: Amounts): { shown: number; struck: number | null } {
  if (claim.status === "adjusted" && claim.processedCents !== null) {
    return { shown: claim.processedCents, struck: claim.amountCents };
  }
  return { shown: claim.amountCents, struck: null };
}

/** Op het scherm Declaratie: bij Verwerkt * twee regels, anders alleen Gedeclareerd (A-keuze 8). */
export function claimAmountLines(claim: Amounts): { label: string; cents: number }[] {
  const lines = [{ label: "Gedeclareerd", cents: claim.amountCents }];
  if (claim.status === "adjusted" && claim.processedCents !== null) {
    lines.push({ label: "Verwerkt", cents: claim.processedCents });
  }
  return lines;
}

/** G1: het bedrag telt niet mee (Ingetrokken, Afgewezen): grijs, niet vet, geen streep. */
export function claimAmountMuted(status: ClaimStatus): boolean {
  return status === "withdrawn" || status === "rejected";
}

export function canWithdraw(status: ClaimStatus): boolean {
  return status === "submitted" || status === "processed" || status === "adjusted" || status === "rejected";
}

export function withdrawPrompt(title: string): string {
  return `${title} intrekken? Dit is definitief.`;
}

/** De lijst zonder concepten (A1.5), in de volgorde van de backend. Laden: leeg. */
export function claimsForList<C extends { status: ClaimStatus }>(list: readonly C[] | undefined): C[] {
  return (list ?? []).filter((c) => c.status !== "draft");
}

// --- de tab Geld en de subtabs --------------------------------------------------------------

export type MoneyTabKey = "declaraties" | "afrekeningen";

/** Besluit 6, A-keuze 6. */
export const DEFAULT_MONEY_TAB: MoneyTabKey = "declaraties";

/** Het antwoord van `expenseClaims.isEnabled`; zolang het laadt: nee (A1.1). */
export function groupHasClaims(enabled: boolean | undefined): boolean {
  return enabled === true;
}

/** Subtabs alleen als er beide zijn (besluit 2). */
export function moneyTabs(opts: { hasSettlements: boolean; hasClaims: boolean }): {
  key: MoneyTabKey;
  title: string;
}[] {
  if (!opts.hasSettlements || !opts.hasClaims) return [];
  return [
    { key: "declaraties", title: "Declaraties" },
    { key: "afrekeningen", title: "Afrekeningen" },
  ];
}

/**
 * F5 (A1.11): de keuze die blijft staan. Met beide subtabs de keuze van het
 * lid; met één of geen vervalt hij, zodat hij niet terugkomt als de subtabs
 * terugkomen (dan weer de standaard).
 */
export function moneyChoice(
  selected: MoneyTabKey | null,
  opts: { hasSettlements: boolean; hasClaims: boolean },
): MoneyTabKey | null {
  return opts.hasSettlements && opts.hasClaims ? selected : null;
}

/** Wat er onder Geld staat (A1.11, A1.12). */
export function shownMoneyTab(opts: {
  hasSettlements: boolean;
  hasClaims: boolean;
  selected: MoneyTabKey | null;
}): MoneyTabKey | null {
  if (opts.hasClaims && opts.hasSettlements) return opts.selected ?? DEFAULT_MONEY_TAB;
  if (opts.hasClaims) return "declaraties";
  if (opts.hasSettlements) return "afrekeningen";
  return null;
}
