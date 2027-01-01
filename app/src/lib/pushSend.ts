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

export function attemptToStore(a: Attempt): string {
  return JSON.stringify(a);
}

function targetFrom(value: unknown): PushTarget | null {
  if (!isRecord(value)) return null;
  const { kind, id } = value;
  if (kind === "group") return { kind };
  if ((kind === "film" || kind === "album" || kind === "event") && typeof id === "string") return { kind, id };
  return null;
}

/** Een bewaarde poging kreeg nooit antwoord: onbekend. Onleesbaar: gewoon beginnen. */
export function attemptFromStore(raw: string | null): SendState {
  const value = parseJson(raw);
  if (!isRecord(value)) return START;
  const { requestId, title, body, withPhoto } = value;
  const target = targetFrom(value.target);
  if (
    typeof requestId !== "string" ||
    typeof title !== "string" ||
    typeof body !== "string" ||
    typeof withPhoto !== "boolean" ||
    target === null
  ) {
    return START;
  }
  return { step: "unknown", attempt: { requestId, title, body, target, withPhoto }, afterUnknown: false };
}
