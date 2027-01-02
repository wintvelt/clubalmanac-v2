import { describe, expect, it } from "vitest";
import {
  NOT_SAVED,
  sendAttempt,
  sendFromStore,
  sendStep,
  sendToStore,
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
  const restart = (s: SendState) => sendFromStore(sendToStore(s));
  const AFTER_EDIT = run(UNKNOWN, { type: "edit" });

  it("een poging zonder antwoord is onbekend, met dezelfde inhoud", () => {
    expect(restart(SENDING)).toEqual(UNKNOWN);
    expect(restart(UNKNOWN)).toEqual(UNKNOWN);
    const group: Attempt = { ...A, target: { kind: "group" }, withPhoto: false };
    expect(restart({ step: "sending", attempt: group, afterUnknown: false })).toEqual({
      step: "unknown",
      attempt: group,
      afterUnknown: false,
    });
  });

  // Fix-cyclus 1, punt 13.
  it("de waarschuwing na een onbekende poging blijft", () => {
    expect(restart(AFTER_EDIT)).toEqual(AFTER_EDIT);
    const second = run(AFTER_EDIT, { type: "confirmOpened", attempt: B });
    expect(restart(second)).toEqual(AFTER_EDIT);
    const sending = run(second, { type: "confirmed" });
    expect(restart(sending)).toEqual({ step: "unknown", attempt: B, afterUnknown: true });
    const refused = run(sending, { type: "refused", requestId: "r2", text: "Nee." });
    expect(restart(refused)).toEqual(AFTER_EDIT);
  });

  it("niets te onthouden: niets in de opslag", () => {
    for (const state of [
      START,
      run(START, { type: "confirmOpened", attempt: A }),
      run(SENDING, { type: "refused", requestId: "r1", text: "Nee." }),
      run(SENDING, { type: "answered", requestId: "r1", messageId: "m1" }),
      run(AFTER_EDIT, { type: "confirmOpened", attempt: B }, { type: "confirmed" }, { type: "answered", requestId: "r2", messageId: "m2" }),
    ]) {
      expect(sendToStore(state)).toBeNull();
    }
    expect(sendFromStore(null)).toEqual(START);
  });

  it("past in de opslag van het toestel, ook met alleen emoji", () => {
    const attempt: Attempt = { ...A, requestId: "r".repeat(64), title: "🦆".repeat(50), body: "🦆".repeat(200) };
    expect(Buffer.byteLength(sendToStore({ step: "sending", attempt, afterUnknown: true })!, "utf8")).toBeLessThanOrEqual(2048);
  });

  it.each(["", "kapot", "null", "{}", "[]", '{"requestId":"r1"}', '{"attempt":{"requestId":"r1"}}'])(
    "onleesbaar: gewoon beginnen (%s)",
    (raw) => {
      expect(sendFromStore(raw)).toEqual(START);
    },
  );
});

// Fix-cyclus 1, punt 12: eerst bewaren, dan pas versturen.
describe("sendAttempt", () => {
  function world() {
    const calls: string[] = [];
    const w = {
      calls,
      saved: true as boolean | Error,
      answer: "m1" as string | Error,
      deps: {
        async save() {
          calls.push("save");
          if (w.saved instanceof Error) throw w.saved;
          return w.saved;
        },
        async call(attempt: Attempt) {
          calls.push(`call ${attempt.requestId}`);
          if (w.answer instanceof Error) throw w.answer;
          return w.answer;
        },
        refusal: (error: unknown) => (error instanceof Error && error.message === "geweigerd" ? "Nee." : null),
      },
    };
    return w;
  }

  it("bewaart, verstuurt en geeft het antwoord", async () => {
    const w = world();
    expect(await sendAttempt(A, false, w.deps)).toEqual({ type: "answered", requestId: "r1", messageId: "m1" });
    expect(w.calls).toEqual(["save", "call r1"]);
  });

  it.each([false, new Error("opslag vol")])("bewaren lukt niet (%s): er gaat niets weg, en dat staat er", async (saved) => {
    const w = world();
    w.saved = saved;
    const event = await sendAttempt(A, false, w.deps);
    expect(w.calls).toEqual(["save"]);
    expect(NOT_SAVED).toBe("Er is niets verstuurd. Je telefoon kon het bericht niet bewaren. Probeer het opnieuw.");
    expect(event).toEqual({ type: "refused", requestId: "r1", text: NOT_SAVED });
    expect(run(SENDING, event)).toEqual({ step: "editing", afterUnknown: false, refusal: NOT_SAVED });
  });

  it("opnieuw proberen: hij is al bewaard, en 'niets verstuurd' zou niet waar zijn", async () => {
    const w = world();
    w.saved = false;
    expect(await sendAttempt(A, true, w.deps)).toEqual({ type: "answered", requestId: "r1", messageId: "m1" });
    expect(w.calls).toEqual(["call r1"]);
  });

  it("een weigering of geen antwoord", async () => {
    const w = world();
    w.answer = new Error("geweigerd");
    expect(await sendAttempt(A, false, w.deps)).toEqual({ type: "refused", requestId: "r1", text: "Nee." });
    w.answer = new Error("geen verbinding");
    expect(await sendAttempt(A, false, w.deps)).toEqual({ type: "failed", requestId: "r1" });
  });
});
