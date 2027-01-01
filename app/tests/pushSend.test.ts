import { describe, expect, it } from "vitest";
import {
  attemptFromStore,
  attemptToStore,
  sendStep,
  SLOW_MS,
  type Attempt,
  type SendEvent,
  type SendState,
} from "../src/lib/pushSend";

// WP60 §A7, invariant 8: één bericht per bevestiging, ook bij dubbel tikken,
// een trage verbinding en een herstart. Alleen een antwoord is zeker.

const A: Attempt = { requestId: "r1", title: "Trailer", body: "Kijk snel.", target: { kind: "film", id: "f1" }, withPhoto: true };
const B: Attempt = { ...A, requestId: "r2", body: "Andere tekst." };
const START: SendState = { step: "editing", afterUnknown: false, refusal: null };

const run = (from: SendState, ...events: SendEvent[]) => events.reduce(sendStep, from);
const SENDING = run(START, { type: "confirmOpened", attempt: A }, { type: "confirmed" });
const UNKNOWN = run(SENDING, { type: "failed", requestId: "r1" });

describe("de gewone weg", () => {
  it("bevestigen, versturen, verstuurd, opnieuw beginnen", () => {
    expect(run(START, { type: "confirmOpened", attempt: A })).toEqual({ step: "confirming", attempt: A, afterUnknown: false });
    expect(SENDING).toEqual({ step: "sending", attempt: A, afterUnknown: false });
    const sent = run(SENDING, { type: "answered", requestId: "r1", messageId: "m1" });
    expect(sent).toEqual({ step: "sent", messageId: "m1" });
    expect(run(sent, { type: "again" })).toEqual(START);
  });

  it("annuleren: terug naar de tekst", () => {
    expect(run(START, { type: "confirmOpened", attempt: A }, { type: "cancelled" })).toEqual(START);
  });
});

describe("dubbel tikken", () => {
  it("een tweede bevestigscherm of bevestiging verandert de poging niet", () => {
    const confirming = run(START, { type: "confirmOpened", attempt: A });
    expect(run(confirming, { type: "confirmOpened", attempt: B })).toEqual(confirming);
    expect(run(SENDING, { type: "confirmed" })).toEqual(SENDING);
    expect(run(SENDING, { type: "confirmOpened", attempt: B })).toEqual(SENDING);
    expect(run(SENDING, { type: "cancelled" })).toEqual(SENDING);
    expect(run(SENDING, { type: "retry" })).toEqual(SENDING);
  });
});

describe("een weigering is zeker", () => {
  it("de melding staat bij de tekst; een volgende poging wist hem", () => {
    const refused = run(SENDING, { type: "refused", requestId: "r1", text: "De titel is te lang." });
    expect(refused).toEqual({ step: "editing", afterUnknown: false, refusal: "De titel is te lang." });
    expect(run(refused, { type: "confirmOpened", attempt: B }, { type: "cancelled" })).toEqual(START);
  });
});

describe("geen antwoord is onbekend", () => {
  it("na een fout of na 15 seconden", () => {
    expect(SLOW_MS).toBe(15_000);
    expect(UNKNOWN).toEqual({ step: "unknown", attempt: A, afterUnknown: false });
    expect(run(SENDING, { type: "slow" })).toEqual(UNKNOWN);
  });

  it("opnieuw proberen: precies dezelfde poging", () => {
    expect(run(UNKNOWN, { type: "retry" })).toEqual(SENDING);
    expect(run(UNKNOWN, { type: "retry" }, { type: "answered", requestId: "r1", messageId: "m1" })).toEqual({
      step: "sent",
      messageId: "m1",
    });
  });

  it("een nieuw bevestigscherm kan hier niet", () => {
    expect(run(UNKNOWN, { type: "confirmOpened", attempt: B })).toEqual(UNKNOWN);
  });

  it("een laat antwoord telt nog", () => {
    expect(run(UNKNOWN, { type: "answered", requestId: "r1", messageId: "m1" })).toEqual({ step: "sent", messageId: "m1" });
    expect(run(UNKNOWN, { type: "refused", requestId: "r1", text: "Nee." })).toEqual({
      step: "editing",
      afterUnknown: false,
      refusal: "Nee.",
    });
  });

  it("tekst aanpassen: een nieuw bericht, en de waarschuwing blijft tot er een weg is", () => {
    const editing = run(UNKNOWN, { type: "edit" });
    expect(editing).toEqual({ step: "editing", afterUnknown: true, refusal: null });
    const second = run(editing, { type: "confirmOpened", attempt: B });
    expect(second).toEqual({ step: "confirming", attempt: B, afterUnknown: true });
    expect(run(second, { type: "cancelled" })).toEqual(editing);
    expect(run(second, { type: "confirmed" }, { type: "refused", requestId: "r2", text: "Nee." })).toEqual({
      step: "editing",
      afterUnknown: true,
      refusal: "Nee.",
    });
    expect(
      run(second, { type: "confirmed" }, { type: "answered", requestId: "r2", messageId: "m2" }, { type: "again" }),
    ).toEqual(START);
  });
});

describe("een antwoord op een andere poging verandert niets", () => {
  it.each<SendEvent>([
    { type: "answered", requestId: "r0", messageId: "m0" },
    { type: "refused", requestId: "r0", text: "Nee." },
    { type: "failed", requestId: "r0" },
  ])("$type", (event) => {
    for (const state of [START, SENDING, UNKNOWN, run(SENDING, { type: "answered", requestId: "r1", messageId: "m1" })]) {
      expect(sendStep(state, event)).toEqual(state);
    }
  });
});

describe("na een herstart", () => {
  it("een bewaarde poging is onbekend, met dezelfde inhoud", () => {
    expect(attemptFromStore(attemptToStore(A))).toEqual(UNKNOWN);
    const group: Attempt = { ...A, target: { kind: "group" }, withPhoto: false };
    expect(attemptFromStore(attemptToStore(group))).toEqual({ step: "unknown", attempt: group, afterUnknown: false });
  });

  it("past in de opslag van het toestel, ook met alleen emoji", () => {
    const long: Attempt = { ...A, requestId: "r".repeat(64), title: "🦆".repeat(50), body: "🦆".repeat(200) };
    expect(Buffer.byteLength(attemptToStore(long), "utf8")).toBeLessThanOrEqual(2048);
  });

  it.each([null, "", "kapot", "null", "{}", '{"requestId":"r1"}'])("niets of onleesbaar: gewoon beginnen (%s)", (raw) => {
    expect(attemptFromStore(raw)).toEqual(START);
  });
});
