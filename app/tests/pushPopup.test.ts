import { describe, expect, it } from "vitest";
import { POPUP_DELAY_MS, POPUP_TEXT, popupDue } from "../src/lib/pushPopup";

// WP60 §A5, invariant 2: wanneer de eenmalige pop-up mag komen.

const DUE: Parameters<typeof popupDue>[0] = {
  gate: "ready",
  appState: "active",
  pathname: "/groep/g1",
  homeDecided: true,
  groupCount: 1,
  push: { ready: true, on: false, permission: "ask", registrationId: null },
  asked: false,
  openedByLinkOrTap: false,
  taskWaiting: false,
  dialogOpen: false,
};
const push = (p: Partial<typeof DUE.push>) => ({ push: { ...DUE.push, ...p } });

describe("popupDue", () => {
  it("komt op de groepspagina en op Mijn groepen", () => {
    expect(popupDue(DUE)).toBe(true);
    expect(popupDue({ ...DUE, pathname: "/" })).toBe(true);
    expect(popupDue({ ...DUE, ...push({ permission: "granted" }) })).toBe(true);
  });

  it.each<[string, Partial<typeof DUE>]>([
    ["al gevraagd", { asked: true }],
    ["meldingen staan al aan", push({ on: true, permission: "granted", registrationId: "r1" })],
    ["het systeem weigert ze al", push({ permission: "blocked" })],
    ["de aanmelding is nog niet nagekeken", push({ ready: false })],
    ["laden", { gate: "loading" }],
    ["uitgelogd", { gate: "signedOut" }],
    ["geen verbinding", { gate: "reconnecting" }],
    ["geen gebruiker", { gate: "noUserRow" }],
    ["app op de achtergrond", { appState: "background" }],
    ["systeemvenster open", { appState: "inactive" }],
    ["Home heeft nog niet gekozen", { homeDecided: false }],
    ["groepen nog niet geladen", { groupCount: undefined }],
    ["geen lid van een groep", { groupCount: 0 }],
    ["geopend door een link of een tik", { openedByLinkOrTap: true }],
    ["er wacht een tik of een keuze", { taskWaiting: true }],
    ["er staat een dialoog of menu open", { dialogOpen: true }],
    ["in een album", { pathname: "/groep/g1/album/a1" }],
    ["tijdens toevoegen", { pathname: "/toevoegen" }],
    ["bij een bericht sturen", { pathname: "/groep/g1/bericht" }],
    ["in Instellingen", { pathname: "/instellingen" }],
    ["op Profiel", { pathname: "/profiel" }],
  ])("niet: %s", (_name, change) => {
    expect(popupDue({ ...DUE, ...change })).toBe(false);
  });
});

it("wacht een seconde en heeft de vaste teksten", () => {
  expect(POPUP_DELAY_MS).toBe(1000);
  expect(POPUP_TEXT).toEqual({
    title: "Meldingen van je club?",
    on: "Aanzetten",
    later: "Niet nu",
    failed: "Aanzetten lukt nu niet. Controleer je verbinding en probeer het opnieuw.",
  });
});
