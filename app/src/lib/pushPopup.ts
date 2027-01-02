import type { PushOutcome, PushState } from "./pushDevice";
import type { GateState } from "./startupState";

// WP60 §A5, invariant 2: wanneer de eenmalige vraag om meldingen mag komen.

export const POPUP_DELAY_MS = 1000;

export const PUSH_ON_FAILED = "Aanzetten lukt nu niet. Controleer je verbinding en probeer het opnieuw.";
export const PUSH_OFF_FAILED =
  "Je meldingen staan uit, maar je telefoon kon dat niet bewaren. Kijk het na als je de app opnieuw opent.";

/** De fout onder de schakelaar, na omzetten naar `next`. */
export function switchNotice(next: boolean, outcome: PushOutcome): string | null {
  if (outcome !== "failed") return null;
  return next ? PUSH_ON_FAILED : PUSH_OFF_FAILED;
}

export const POPUP_TEXT = {
  title: "Meldingen van je club?",
  on: "Aanzetten",
  later: "Niet nu",
  failed: PUSH_ON_FAILED,
};

// Mijn groepen of een groepspagina: daar landt Home.
const HOME_PATH = /^\/(?:groep\/[^/]+\/?)?$/;

export function popupDue(i: {
  gate: GateState;
  appState: string;
  pathname: string;
  /** Home koos al tussen Mijn groepen en de thuisgroep. */
  homeDecided: boolean;
  groupCount: number | undefined;
  push: PushState;
  asked: boolean;
  /** De app is in deze start geopend door een link of een tik op een melding. */
  openedByLinkOrTap: boolean;
  /** Er wacht een tik of een bewaarde keuze. */
  taskWaiting: boolean;
  dialogOpen: boolean;
}): boolean {
  return (
    i.gate === "ready" &&
    i.appState === "active" &&
    HOME_PATH.test(i.pathname) &&
    i.homeDecided &&
    (i.groupCount ?? 0) > 0 &&
    i.push.ready &&
    !i.push.on &&
    i.push.permission !== "blocked" &&
    !i.asked &&
    !i.openedByLinkOrTap &&
    !i.taskWaiting &&
    !i.dialogOpen
  );
}

export type PopupState = "hidden" | "asking" | "busy" | "failed";

/** Ook bij een haperende verbinding: dan verdwijnt hij niet onder je vinger. */
export function popupShown(state: PopupState, gate: GateState): boolean {
  return state !== "hidden" && (gate === "ready" || gate === "reconnecting");
}

// Los van het scherm, want dat kan opnieuw beginnen terwijl hij openstaat.
export function createPushPopup(deps: {
  markAsked(): Promise<boolean>;
  turnOn(): Promise<PushOutcome>;
  turnOff(): Promise<unknown>;
}) {
  let state: PopupState = "hidden";
  const shownTo = new Set<string>();
  // Verhoogd door `close`: wat nog liep, opent hem niet weer.
  let round = 0;
  const listeners = new Set<() => void>();
  function set(next: PopupState): void {
    if (next === state) return;
    state = next;
    for (const l of [...listeners]) l();
  }

  return {
    /** Eén keer per account per start. Gevraagd geldt zodra hij verschijnt. */
    async show(userId: string, stillDue: () => boolean): Promise<void> {
      if (shownTo.has(userId)) return;
      shownTo.add(userId);
      const mine = round;
      const saved = await deps.markAsked().catch(() => false);
      if (saved && mine === round && state === "hidden" && stillDue()) set("asking");
    },
    async accept(): Promise<void> {
      if (state !== "asking" && state !== "failed") return;
      const mine = round;
      set("busy");
      const outcome = await deps.turnOn().catch((): PushOutcome => "failed");
      if (mine === round) set(outcome === "failed" ? "failed" : "hidden");
    },
    /** "Niet nu" of de terugknop. Na een mislukte poging staat de keuze op aan. */
    later(): void {
      if (state !== "asking" && state !== "failed") return;
      const tried = state === "failed";
      set("hidden");
      if (tried) void deps.turnOff().catch(() => {});
    },
    /** Door een tik, een link of uitloggen: de keuze blijft staan. */
    close(): void {
      round++;
      set("hidden");
    },
    state: () => state,
    onChange(l: () => void): () => void {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
  };
}
