import type { Confirmation } from "../data/confirm";
import { albumPath, filmPath, groupPath, settlementPath } from "./groupRoutes";
import { isRecord, parseJson } from "./pushStore";
import type { GateState } from "./startupState";

// WP60 §A6, invarianten 6 en 7: van een tik op een melding naar een scherm. Wat
// in een melding zit, is niet te vertrouwen: het pad komt alleen uit soort en id.

/** `userId`: voor wie de melding was. */
export type Tap = { key: string; path: string; at: number; userId: string };

/** Gelijk aan DEFAULT_ACTION_IDENTIFIER van expo-notifications. */
export const DEFAULT_TAP = "expo.modules.notifications.actions.DEFAULT";
/** Zo lang mag een tik wachten, bv. op een code uit de mail. */
export const TAP_KEEP_MS = 3_600_000;
/** De klok van een telefoon wordt soms een stukje teruggezet; zo ver mag een tik vooruitlopen. */
export const TAP_CLOCK_MARGIN_MS = 300_000;

export const OPEN_TAP_CONFIRMATION: Confirmation = {
  title: "Bericht openen?",
  message: "Je bent hier nog bezig. Wat je niet hebt bewaard of verstuurd, gaat verloren.",
  button: "Openen",
  destructive: false,
};

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const isId = (value: unknown): value is string => typeof value === "string" && ID.test(value);

export function pushTargetPath(data: unknown): string | null {
  if (!isRecord(data)) return null;
  const { kind, groupId, id } = data;
  if (!isId(groupId)) return null;
  if (kind === "group") return groupPath(groupId);
  if (!isId(id)) return null;
  switch (kind) {
    case "film":
      return filmPath(groupId, id);
    case "album":
      return albumPath(groupId, id);
    case "event":
      return settlementPath(groupId, id);
    default:
      return null;
  }
}

/** De sleutel is de melding met zijn tijd: dezelfde tik kan langs twee wegen komen. */
export function tapFrom(
  r: {
    actionIdentifier: string;
    notification: { date: number; request: { identifier: string; content: { data?: unknown } } };
  },
  now: number,
  userId: string,
): Tap | null {
  if (r.actionIdentifier !== DEFAULT_TAP) return null;
  const { date, request } = r.notification;
  const path = pushTargetPath(request.content.data);
  return path === null ? null : { key: `${request.identifier}@${date}`, path, at: now, userId };
}

const trimmed = (pathname: string) => pathname.replace(/\/+$/, "") || "/";

export function tapDecision(i: {
  tap: Tap;
  gate: GateState;
  userId: string | null;
  pathname: string;
  now: number;
  /** Er staat een blad, menu of venster open. */
  covered: boolean;
}): { do: "wait" | "drop" } | { do: "open" | "ask"; path: string } {
  const { tap } = i;
  const age = i.now - tap.at;
  if (age < -TAP_CLOCK_MARGIN_MS || age > TAP_KEEP_MS) return { do: "drop" };
  if (i.gate !== "ready") return { do: "wait" };
  if (tap.userId !== i.userId) return { do: "drop" };
  if (i.covered) return { do: "wait" };
  if (trimmed(i.pathname) === tap.path) return { do: "drop" };
  return { do: keepsWork(i.pathname) ? "ask" : "open", path: tap.path };
}

// Schermen waar iets half ingevuld kan staan. `*` is een id. Bericht sturen niet:
// dat concept blijft staan (data/pushSending.ts).
const WORK_PATHS = [
  "toevoegen",
  "nieuwe-groep",
  "groep/*/nieuw-album",
  "groep/*/nieuwe-uitnodiging",
  "groep/*/nieuwe-declaratie",
  "groep/*/nieuw-filmproject",
  "groep/*/bewerken",
  "groep/*/album/*/bewerken",
  "groep/*/album/*/draaien/*",
  "groep/*/album/*/locatie/*",
  "mijn-fotos/draaien/*",
  "mijn-fotos/locatie/*",
  "profiel/verwijderen",
  "instellingen/ideeen",
  "instellingen/problemen",
  // Het formulier van allebei.
  "instellingen/doorgeven",
].map((path) => path.split("/"));

export function keepsWork(pathname: string): boolean {
  const parts = trimmed(pathname).slice(1).split("/");
  return WORK_PATHS.some(
    (want) => want.length === parts.length && want.every((part, i) => part === "*" || part === parts[i]),
  );
}

// Deze schermen liggen over de andere heen: eerst sluiten.
const MODAL_PATH = /^\/(?:toevoegen|nieuwe-groep|groep\/[^/]+\/(?:nieuw-album|nieuwe-uitnodiging|nieuwe-declaratie|nieuw-filmproject))$/;

export function isModalPath(pathname: string): boolean {
  return MODAL_PATH.test(trimmed(pathname));
}

export function tapToStore(t: Tap): string {
  return JSON.stringify(t);
}

export function tapFromStore(raw: string | null): Tap | null {
  const value = parseJson(raw);
  if (!isRecord(value)) return null;
  const { key, path, at, userId } = value;
  if (typeof key !== "string" || typeof path !== "string" || typeof at !== "number" || typeof userId !== "string") {
    return null;
  }
  return path.startsWith("/groep/") ? { key, path, at, userId } : null;
}
