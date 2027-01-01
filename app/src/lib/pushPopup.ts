import type { PushState } from "./pushDevice";
import type { GateState } from "./startupState";

// WP60 §A5, invariant 2: wanneer de eenmalige vraag om meldingen mag komen.

export const POPUP_DELAY_MS = 1000;

export const PUSH_ON_FAILED = "Aanzetten lukt nu niet. Controleer je verbinding en probeer het opnieuw.";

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
