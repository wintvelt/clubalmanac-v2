import { ConvexError } from "convex/values";
import type { FunctionReturnType } from "convex/server";
import type { api } from "../convexApi";
import type { Confirmation } from "../data/confirm";
import { displayDate } from "./groups";
import { dutchOffset, MONTHS } from "./photos";

// WP60 §A7 en §A9: wat de oprichter ziet bij een bericht sturen.

export type PushTarget = { kind: "film" | "album" | "event"; id: string } | { kind: "group" };
export type PushMessage = FunctionReturnType<typeof api.push.list>[number];

// --- Tekst ---

export const TITLE_MAX = 50;
export const BODY_MAX = 200;

/** Zoals de backend telt (convex/lib/pushShape.ts): tekens zijn codepunten. */
export function messageProblem(form: {
  title: string;
  body: string;
}): "TITLE_REQUIRED" | "TITLE_TOO_LONG" | "BODY_REQUIRED" | "BODY_TOO_LONG" | null {
  const title = [...form.title.trim()].length;
  const body = [...form.body.replace(/\r\n/g, "\n").trim()].length;
  if (title === 0) return "TITLE_REQUIRED";
  if (title > TITLE_MAX) return "TITLE_TOO_LONG";
  if (body === 0) return "BODY_REQUIRED";
  if (body > BODY_MAX) return "BODY_TOO_LONG";
  return null;
}

// --- Bereik en bevestiging ---

const NOBODY_ON = "Niemand krijgt dit: geen lid heeft meldingen aan";

export function reachText({ members, reachable }: { members: number; reachable: number }): string {
  if (members === 0) return "Niemand krijgt dit: er zijn geen andere leden";
  if (reachable === 0) return NOBODY_ON;
  if (reachable < members) return `${reachable} van de ${members} leden ${reachable === 1 ? "krijgt" : "krijgen"} dit`;
  return members === 1 ? "Het andere lid krijgt dit" : `Alle ${members} leden krijgen dit`;
}

export function sendConfirmation(reachable: number, afterUnknown: boolean): Confirmation {
  const who =
    reachable === 1
      ? "1 lid krijgt dit meteen op zijn telefoon."
      : `${reachable} leden krijgen dit meteen op hun telefoon.`;
  const check = afterUnknown ? "Kijk eerst bij Eerdere berichten of het vorige bericht weg is. " : "";
  return {
    title: "Bericht versturen?",
    message: `${check}${who} Terughalen kan niet.`,
    button: "Versturen",
    destructive: false,
  };
}

// --- Het doel en de foto ---

/** Alleen een film, trailer of album met een omslag (besluit 3). */
export function photoPossible(
  target: PushTarget,
  lists: {
    films: readonly { _id: string; hasCover: boolean }[];
    albums: readonly { _id: string; coverPhotoId?: string }[];
  },
): boolean {
  if (target.kind === "film") return lists.films.find((f) => f._id === target.id)?.hasCover ?? false;
  if (target.kind === "album") return lists.albums.find((a) => a._id === target.id)?.coverPhotoId !== undefined;
  return false;
}

/** De films van deze groep, nieuwste jaar eerst; binnen een jaar zoals de backend ze geeft. */
export function newestFilms<F extends { groupId: string; year: number }>(films: readonly F[], groupId: string): F[] {
  return films.filter((f) => f.groupId === groupId).sort((a, b) => b.year - a.year);
}

export function newestAlbums<A extends { createdAt: number; sortDate?: number }>(albums: readonly A[]): A[] {
  return [...albums].sort((a, b) => displayDate(b) - displayDate(a));
}

/** De eerste `max`, met de gekozene erachter als die er niet bij zit. */
export function shortList<T extends { _id: string }>(
  items: readonly T[],
  selectedId: string | null,
  max = 3,
): { items: T[]; more: boolean } {
  const first = items.slice(0, max);
  const selected = items.slice(max).find((i) => i._id === selectedId);
  const shown = selected ? [...first, selected] : first;
  return { items: shown, more: shown.length < items.length };
}

// --- Eerdere berichten ---

const DAY_MS = 86_400_000;
const two = (n: number) => String(n).padStart(2, "0");
const shortMonth = (month: number) => (month === 2 ? "mrt" : MONTHS[month]!.slice(0, 3));

/** "Vandaag 20:15", "Gisteren 20:15", anders "12 dec 2026", in Nederlandse tijd. */
export function sentAtText(sentAt: number, now: number): string {
  const d = new Date(sentAt + dutchOffset(sentAt));
  const daysAgo = Math.floor((now + dutchOffset(now)) / DAY_MS) - Math.floor(d.getTime() / DAY_MS);
  const time = `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}`;
  // De klok van het toestel kan iets achterlopen op die van de server.
  if (daysAgo <= 0) return `Vandaag ${time}`;
  if (daysAgo === 1) return `Gisteren ${time}`;
  return `${d.getUTCDate()} ${shortMonth(d.getUTCMonth())} ${d.getUTCFullYear()}`;
}

export type OutcomePart = { text: string; tone: "muted" | "success" | "danger" };

const phones = (n: number) => `${n} ${n === 1 ? "telefoon" : "telefoons"}`;

/** Invariant 9: wat zeker is, wat mislukte en wat onbekend is, elk apart. */
export function outcomeParts(m: PushMessage): OutcomePart[] {
  const failed: OutcomePart[] = m.failed > 0 ? [{ text: `${m.failed} mislukt`, tone: "danger" }] : [];
  const unknown: OutcomePart[] = m.unknown > 0 ? [{ text: `${m.unknown} onbekend`, tone: "muted" }] : [];
  if (m.problem === "NOT_CONFIGURED") {
    return [{ text: "Versturen lukt niet. Meld dit bij de beheerder.", tone: "danger" }, ...failed, ...unknown];
  }
  if (m.status === "sending") return [{ text: "Bezig met versturen", tone: "muted" }];
  if (m.status === "checking") {
    const underway = m.total - m.failed - m.unknown;
    return [
      ...(underway > 0 ? [{ text: `Onderweg naar ${phones(underway)}`, tone: "muted" } as const] : []),
      ...failed,
      ...unknown,
    ];
  }
  if (m.total === 0) return [{ text: "Niemand was nog te bereiken", tone: "muted" }];
  if (m.accepted > 0) {
    return [{ text: `Verstuurd naar ${phones(m.accepted)}`, tone: "success" }, ...failed, ...unknown];
  }
  return m.unknown > 0 ? [...failed, ...unknown] : [{ text: "Niet aangekomen", tone: "danger" }, ...failed];
}

// --- Weigeringen (invariant 10) ---

const invalid = (what: string) => `${what} bevat een teken dat niet mag, zoals een tab of een onzichtbaar teken.`;
const dailyLimit = (what: string) =>
  `Je hebt vandaag het maximum aantal ${what} verstuurd. Probeer het morgen opnieuw.`;
const START_OVER = "Versturen lukt niet. Begin opnieuw.";

const REFUSALS: ReadonlyMap<string, string | { send: string; test: string }> = new Map<
  string,
  string | { send: string; test: string }
>([
  ["NOT_MEMBER", "Je bent geen lid meer van deze groep."],
  ["NOT_ALLOWED", "Alleen de oprichter kan berichten sturen."],
  ["TITLE_REQUIRED", "Vul een titel in."],
  ["TITLE_TOO_LONG", `De titel is te lang. Gebruik hoogstens ${TITLE_MAX} tekens.`],
  ["TITLE_INVALID", invalid("De titel")],
  ["BODY_REQUIRED", "Vul een bericht in."],
  ["BODY_TOO_LONG", `Het bericht is te lang. Gebruik hoogstens ${BODY_MAX} tekens.`],
  ["BODY_INVALID", invalid("Het bericht")],
  ["TARGET_NOT_FOUND", "Wat je koos bij Tik opent, is er niet meer. Kies iets anders."],
  ["NO_RECIPIENTS", { send: `${NOBODY_ON}.`, test: "Zet eerst bij Instellingen je meldingen aan." }],
  ["DAILY_LIMIT", { send: dailyLimit("berichten"), test: dailyLimit("proeven") }],
]);

/** De melding bij een code. */
export function refusalText(code: string, action: "send" | "test"): string {
  const text = REFUSALS.get(code) ?? START_OVER;
  return typeof text === "string" ? text : text[action];
}

/** `null`: geen antwoord van de backend, dus onbekend of het bericht weg is. */
export function pushRefusal(error: unknown, action: "send" | "test"): string | null {
  if (!(error instanceof ConvexError)) return null;
  const data: unknown = error.data;
  const code = typeof data === "object" && data !== null ? (data as { code?: unknown }).code : undefined;
  return typeof code === "string" ? refusalText(code, action) : null;
}
