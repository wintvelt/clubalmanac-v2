import { describe, expect, it, vi } from "vitest";
import type { PushOutcome } from "../src/lib/pushDevice";
import {
  createPushPopup,
  POPUP_DELAY_MS,
  POPUP_TEXT,
  popupDue,
  popupShown,
  PUSH_OFF_FAILED,
  PUSH_ON_FAILED,
  switchNotice,
} from "../src/lib/pushPopup";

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

// Fix-cyclus 1, punt 2 en 5: de pop-up staat los van het scherm, zodat hij een
// haperende verbinding overleeft.
describe("createPushPopup", () => {
  function world() {
    const calls: string[] = [];
    let answer: (o: PushOutcome) => void = () => {};
    const w = { marked: true, onMark: () => {} };
    const popup = createPushPopup({
      async markAsked() {
        calls.push("markAsked");
        w.onMark();
        return w.marked;
      },
      turnOn() {
        calls.push("turnOn");
        return new Promise<PushOutcome>((resolve) => (answer = resolve));
      },
      async turnOff() {
        calls.push("turnOff");
        return "off";
      },
    });
    return { w, calls, popup, answer: (o: PushOutcome) => answer(o) };
  }
  const due = () => true;
  async function failed() {
    const t = world();
    await t.popup.show("user_anna", due);
    const accepted = t.popup.accept();
    t.answer("failed");
    await accepted;
    t.calls.length = 0;
    return t;
  }

  it("verschijnt nadat 'gevraagd' is bewaard", async () => {
    const { w, calls, popup } = world();
    const changed = vi.fn();
    popup.onChange(changed);
    w.onMark = () => expect(popup.state()).toBe("hidden");
    await popup.show("user_anna", due);
    expect(calls).toEqual(["markAsked"]);
    expect(popup.state()).toBe("asking");
    expect(changed).toHaveBeenCalled();
  });

  it("niet als het niet te bewaren is, of als het intussen niet meer past", async () => {
    const first = world();
    first.w.marked = false;
    await first.popup.show("user_anna", due);
    expect(first.popup.state()).toBe("hidden");
    const second = world();
    await second.popup.show("user_anna", () => false);
    expect(second.popup.state()).toBe("hidden");
  });

  it("één keer per account in deze start, ook als het scherm opnieuw begint", async () => {
    const { calls, popup } = world();
    await Promise.all([popup.show("user_anna", due), popup.show("user_anna", due)]);
    popup.later();
    await popup.show("user_anna", due);
    expect(popup.state()).toBe("hidden");
    expect(calls).toEqual(["markAsked"]);
    await popup.show("user_bert", due);
    expect(popup.state()).toBe("asking");
  });

  it.each<PushOutcome>(["on", "off", "refused", "blocked"])("aanzetten, uitkomst %s: dicht", async (outcome) => {
    const { popup, answer } = world();
    await popup.show("user_anna", due);
    const accepted = popup.accept();
    expect(popup.state()).toBe("busy");
    answer(outcome);
    await accepted;
    expect(popup.state()).toBe("hidden");
  });

  it("mislukt: hij blijft staan met de fout, en nog eens aanzetten kan", async () => {
    const { calls, popup, answer } = await failed();
    expect(popup.state()).toBe("failed");
    const accepted = popup.accept();
    expect(popup.state()).toBe("busy");
    answer("on");
    await accepted;
    expect(popup.state()).toBe("hidden");
    expect(calls).toEqual(["turnOn"]);
  });

  it("'Niet nu' na een mislukte poging zet de keuze op uit", async () => {
    const { calls, popup } = await failed();
    popup.later();
    expect(popup.state()).toBe("hidden");
    expect(calls).toEqual(["turnOff"]);
  });

  it("'Niet nu' zonder poging: de keuze staat al op uit", async () => {
    const { calls, popup } = world();
    await popup.show("user_anna", due);
    popup.later();
    expect(popup.state()).toBe("hidden");
    expect(calls).toEqual(["markAsked"]);
  });

  it("tijdens het aanzetten doen 'Niet nu' en nog een tik niets", async () => {
    const { calls, popup, answer } = world();
    await popup.show("user_anna", due);
    const accepted = popup.accept();
    popup.later();
    void popup.accept();
    expect(popup.state()).toBe("busy");
    expect(calls).toEqual(["markAsked", "turnOn"]);
    answer("on");
    await accepted;
  });

  it("een tik, een link of uitloggen sluit hem; een late uitkomst opent hem niet weer", async () => {
    const { calls, popup, answer } = world();
    await popup.show("user_anna", due);
    const accepted = popup.accept();
    popup.close();
    expect(popup.state()).toBe("hidden");
    answer("failed");
    await accepted;
    expect(popup.state()).toBe("hidden");
    // Het lid koos aanzetten: dat blijft.
    expect(calls).not.toContain("turnOff");
  });

  it("is te zien met en zonder verbinding, verder nergens", () => {
    for (const state of ["asking", "busy", "failed"] as const) {
      expect(popupShown(state, "ready")).toBe(true);
      expect(popupShown(state, "reconnecting")).toBe(true);
      for (const gate of ["loading", "signedOut", "noUserRow", "convexAuthFailed", "startupFailed"] as const) {
        expect(popupShown(state, gate)).toBe(false);
      }
    }
    expect(popupShown("hidden", "ready")).toBe(false);
  });
});

describe("switchNotice: de fout onder de schakelaar", () => {
  it("een eigen tekst als uitzetten mislukt", () => {
    expect(PUSH_OFF_FAILED).toBe(
      "Je meldingen staan uit, maar je telefoon kon dat niet bewaren. Kijk het na als je de app opnieuw opent.",
    );
    expect(switchNotice(true, "failed")).toBe(PUSH_ON_FAILED);
    expect(switchNotice(false, "failed")).toBe(PUSH_OFF_FAILED);
    for (const outcome of ["on", "off", "refused", "blocked"] as const) {
      expect(switchNotice(true, outcome)).toBeNull();
      expect(switchNotice(false, outcome)).toBeNull();
    }
  });
});
