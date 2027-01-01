import type { Confirmation } from "../data/confirm";
import { TIMED_OUT, within, type FreshRegistration } from "./pushDevice";

// WP60 §A8, invariant 11: de andere toestellen uitloggen en hun meldingen
// stoppen. Nooit deze telefoon, en nooit "gelukt" zonder het na te kijken:
// Clerk verzwijgt een mislukte sessielijst (F3).

export type StopResult =
  | { kind: "done" | "nothing" | "cancelled" | "phonesLeft" | "phonesStopped" | "phonesFailed" }
  | { kind: "partly"; signedOut: number; left: number };

export const STOP_CONFIRMATION: Confirmation = {
  title: "Andere toestellen uitloggen?",
  message:
    "Je andere telefoons krijgen geen meldingen meer. Ook je iPad en de webapp worden uitgelogd. Deze telefoon blijft ingelogd.",
  button: "Uitloggen",
  destructive: false,
};

/** Per stap; de codestap heeft geen grens, die heeft Annuleren. */
export const STEP_WAIT_MS = 15_000;

/** Te laat is mislukt; wat daarna nog komt, telt niet. */
async function step<T>(work: () => Promise<T>): Promise<T> {
  const result = await within(work(), STEP_WAIT_MS);
  if (result === TIMED_OUT) throw new Error("Te laat.");
  return result;
}

const NEEDS_CODE = "session_reverification_required";

function needsCode(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const { errors } = error as { errors?: unknown };
  return Array.isArray(errors) && errors.some((e: { code?: unknown } | null) => e?.code === NEEDS_CODE);
}

export async function stopOtherDevices(d: {
  ownSessionId: string;
  fresh(): Promise<FreshRegistration>;
  sessions(): Promise<{ id: string }[]>;
  revoke(sessionId: string): Promise<unknown>;
  verify(): Promise<boolean>;
  /** Het aanmeld-id van deze telefoon op dit moment: tijdens de codestap kan het veranderen. */
  registrationId(): string | null;
  stopPhones(registrationId: string | null): Promise<unknown>;
}): Promise<StopResult> {
  // De andere sessies, of `null`: zonder de eigen erin klopt de lijst niet.
  const others = async (): Promise<string[] | null> => {
    try {
      const ids = (await step(d.sessions)).map((s) => s.id);
      return ids.includes(d.ownSessionId) ? ids.filter((id) => id !== d.ownSessionId) : null;
    } catch {
      return null;
    }
  };

  const here = await step(d.fresh).catch(() => ({ ok: false }) as const);
  if (!here.ok) return { kind: "nothing" };
  const before = await others();
  if (before === null) return { kind: "nothing" };

  if (before.length > 0) {
    let asked = false;
    let ended = 0;
    for (const id of before) {
      try {
        await step(() => d.revoke(id));
        ended++;
      } catch (error) {
        // Eén codestap per keer; een andere fout houdt de rest niet tegen.
        if (!needsCode(error) || asked) continue;
        asked = true;
        if (!(await d.verify().catch(() => false))) {
          if (ended === 0) return { kind: "cancelled" };
          break;
        }
        await step(() => d.revoke(id)).catch(() => {});
      }
    }
    const after = await others();
    if (after === null) return { kind: "partly", signedOut: 0, left: before.length };
    if (after.length > 0) {
      return { kind: "partly", signedOut: before.filter((id) => !after.includes(id)).length, left: after.length };
    }
  }

  // Zonder andere sessie is er niemand uitgelogd; dat zegt de uitkomst dan ook niet.
  const none = before.length === 0;
  try {
    await step(() => d.stopPhones(d.registrationId()));
    return { kind: none ? "phonesStopped" : "done" };
  } catch {
    return { kind: none ? "phonesFailed" : "phonesLeft" };
  }
}

const devices = (n: number) => `${n} ${n === 1 ? "toestel" : "toestellen"}`;

export function stopResultNotice(r: StopResult): { kind: "success" | "error"; message: string } | null {
  switch (r.kind) {
    case "done":
      return { kind: "success", message: "Je andere toestellen zijn uitgelogd en krijgen geen meldingen meer." };
    case "nothing":
      return { kind: "error", message: "Er is niets veranderd. Controleer je verbinding en probeer het opnieuw." };
    case "partly":
      return {
        kind: "error",
        message:
          r.signedOut === 0
            ? "Uitloggen is niet gelukt. Controleer je verbinding en probeer het opnieuw."
            : `${devices(r.signedOut)} uitgelogd, ${r.left} nog niet. Probeer het opnieuw.`,
      };
    case "phonesLeft":
      return {
        kind: "error",
        message: "Je andere toestellen zijn uitgelogd, maar de meldingen stoppen lukte niet. Probeer het opnieuw.",
      };
    case "phonesStopped":
      return {
        kind: "success",
        message:
          "De meldingen op je andere telefoons zijn gestopt. Gebruik je zo'n telefoon niet meer, log daar dan zelf uit.",
      };
    case "phonesFailed":
      return {
        kind: "error",
        message:
          "De meldingen op je andere telefoons stoppen is niet gelukt. Controleer je verbinding en probeer het opnieuw.",
      };
    case "cancelled":
      return null;
  }
}

/** Pas als deze telefoon klaar is met aanmelden: anders telt hij zichzelf mee. */
export function stopButtonShown(i: { ready: boolean; hasOther: boolean | undefined; unfinished: boolean }): boolean {
  return i.unfinished || (i.ready && i.hasOther === true);
}
