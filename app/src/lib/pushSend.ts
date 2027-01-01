import type { PushTarget } from "./pushMessage";
import { isRecord, parseJson } from "./pushStore";

// WP60 §A7, invariant 8: één bericht per bevestiging. Een poging houdt zijn
// `requestId` en zijn inhoud tot de backend antwoordt; alleen zo'n antwoord is
// zeker. Zonder antwoord is het onbekend, nooit mislukt.

export type Attempt = { requestId: string; title: string; body: string; target: PushTarget; withPhoto: boolean };

/** `afterUnknown`: van een eerdere, andere poging is de uitkomst nooit gekomen. */
export type SendState =
  | { step: "editing"; afterUnknown: boolean; refusal: string | null }
  | { step: "confirming"; attempt: Attempt; afterUnknown: boolean }
  | { step: "sending" | "unknown"; attempt: Attempt; afterUnknown: boolean }
  | { step: "sent"; messageId: string };

export type SendEvent =
  | { type: "confirmOpened"; attempt: Attempt }
  | { type: "cancelled" }
  | { type: "confirmed" }
  | { type: "slow" }
  | { type: "answered"; requestId: string; messageId: string }
  | { type: "refused"; requestId: string; text: string }
  | { type: "failed"; requestId: string }
  | { type: "retry" }
  | { type: "edit" }
  | { type: "again" };

/** Zo lang zonder antwoord is het onbekend. */
export const SLOW_MS = 15_000;

export const START: SendState = { step: "editing", afterUnknown: false, refusal: null };

const editing = (afterUnknown: boolean, refusal: string | null = null): SendState => ({
  step: "editing",
  afterUnknown,
  refusal,
});

export function sendStep(s: SendState, e: SendEvent): SendState {
  switch (e.type) {
    case "confirmOpened":
      return s.step === "editing" ? { step: "confirming", attempt: e.attempt, afterUnknown: s.afterUnknown } : s;
    case "cancelled":
      return s.step === "confirming" ? editing(s.afterUnknown) : s;
    case "confirmed":
      return s.step === "confirming" ? { ...s, step: "sending" } : s;
    case "slow":
      return s.step === "sending" ? { ...s, step: "unknown" } : s;
    case "retry":
      return s.step === "unknown" ? { ...s, step: "sending" } : s;
    case "edit":
      return s.step === "unknown" ? editing(true) : s;
    case "again":
      return s.step === "sent" ? START : s;
    case "answered":
      return waitsFor(s, e.requestId) ? { step: "sent", messageId: e.messageId } : s;
    case "refused":
      return waitsFor(s, e.requestId) ? editing(s.afterUnknown, e.text) : s;
    case "failed":
      return waitsFor(s, e.requestId) ? { ...s, step: "unknown" } : s;
  }
}

function waitsFor(s: SendState, requestId: string): s is Extract<SendState, { step: "sending" | "unknown" }> {
  return (s.step === "sending" || s.step === "unknown") && s.attempt.requestId === requestId;
}

/** Wat een herstart moet overleven; `null` is niets. */
export function sendToStore(s: SendState): string | null {
  if (s.step === "sent") return null;
  const { afterUnknown } = s;
  if (s.step === "sending" || s.step === "unknown") return JSON.stringify({ attempt: s.attempt, afterUnknown });
  return afterUnknown ? JSON.stringify({ afterUnknown }) : null;
}

function targetFrom(value: unknown): PushTarget | null {
  if (!isRecord(value)) return null;
  const { kind, id } = value;
  if (kind === "group") return { kind };
  if ((kind === "film" || kind === "album" || kind === "event") && typeof id === "string") return { kind, id };
  return null;
}

function attemptFrom(value: unknown): Attempt | null {
  if (!isRecord(value)) return null;
  const { requestId, title, body, withPhoto } = value;
  const target = targetFrom(value.target);
  if (
    typeof requestId !== "string" ||
    typeof title !== "string" ||
    typeof body !== "string" ||
    typeof withPhoto !== "boolean" ||
    target === null
  ) {
    return null;
  }
  return { requestId, title, body, target, withPhoto };
}

/** Een bewaarde poging kreeg nooit antwoord: onbekend. Onleesbaar: gewoon beginnen. */
export function sendFromStore(raw: string | null): SendState {
  const value = parseJson(raw);
  if (!isRecord(value)) return START;
  const afterUnknown = value.afterUnknown === true;
  const attempt = attemptFrom(value.attempt);
  if (attempt) return { step: "unknown", attempt, afterUnknown };
  return afterUnknown ? editing(true) : START;
}

export const NOT_SAVED = "Er is niets verstuurd. Je telefoon kon het bericht niet bewaren. Probeer het opnieuw.";

/**
 * Eén keer versturen, en wat daarop volgt. Eerst bewaren: anders weet de app na
 * een herstart niet dat dit bericht misschien al weg is. `again`: deze poging is
 * al bewaard, en misschien al verstuurd.
 */
export async function sendAttempt(
  attempt: Attempt,
  again: boolean,
  d: {
    save(): Promise<boolean>;
    call(attempt: Attempt): Promise<string>;
    /** De tekst als de backend weigerde; `null` als er geen antwoord was. */
    refusal(error: unknown): string | null;
  },
): Promise<SendEvent> {
  const { requestId } = attempt;
  if (!again && !(await d.save().catch(() => false))) return { type: "refused", requestId, text: NOT_SAVED };
  try {
    return { type: "answered", requestId, messageId: await d.call(attempt) };
  } catch (error) {
    const text = d.refusal(error);
    return text === null ? { type: "failed", requestId } : { type: "refused", requestId, text };
  }
}
