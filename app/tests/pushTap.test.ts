import { describe, expect, it } from "vitest";
import {
  DEFAULT_TAP,
  keepsWork,
  OPEN_TAP_CONFIRMATION,
  pushTargetPath,
  TAP_CLOCK_MARGIN_MS,
  TAP_KEEP_MS,
  tapDecision,
  tapFrom,
  tapFromStore,
  tapToStore,
  type Tap,
} from "../src/lib/pushTap";

// WP60 §A6, invarianten 6 en 7: van een tik op een melding naar een scherm.

const NOW = Date.UTC(2027, 0, 5, 19, 0);

describe("pushTargetPath", () => {
  it.each([
    [{ kind: "film", groupId: "g1", id: "f1" }, "/groep/g1/film/f1"],
    [{ kind: "album", groupId: "g1", id: "a1" }, "/groep/g1/album/a1"],
    [{ kind: "event", groupId: "g1", id: "s1" }, "/groep/g1/geld/s1"],
    [{ kind: "group", groupId: "g1", id: null }, "/groep/g1"],
  ])("%o", (data, path) => {
    expect(pushTargetPath(data)).toBe(path);
  });

  it("extra velden tellen niet, ook geen link (A1.9)", () => {
    expect(
      pushTargetPath({ kind: "film", groupId: "g1", id: "f1", url: "https://kwaad.example", path: "/x", _richContent: { image: "x" } }),
    ).toBe("/groep/g1/film/f1");
  });

  it.each<[string, unknown]>([
    ["niets", undefined],
    ["null", null],
    ["tekst", '{"kind":"group","groupId":"g1","id":null}'],
    ["een lijst", ["film", "g1", "f1"]],
    ["een onbekend soort", { kind: "person", groupId: "g1", id: "p1" }],
    ["een soort uit Object", { kind: "constructor", groupId: "g1", id: "p1" }],
    ["geen groep", { kind: "film", id: "f1" }],
    ["geen id bij een film", { kind: "film", groupId: "g1", id: null }],
    ["een leeg id", { kind: "album", groupId: "g1", id: "" }],
    ["een pad als id", { kind: "album", groupId: "g1", id: "../../instellingen" }],
    ["een pad als groep", { kind: "group", groupId: "g1/album/a1", id: null }],
    ["een query als id", { kind: "film", groupId: "g1", id: "f1?x=1" }],
    ["een regeleinde achter het id", { kind: "film", groupId: "g1", id: "f1\n" }],
    ["een te lang id", { kind: "film", groupId: "g1", id: "a".repeat(65) }],
    ["een getal als id", { kind: "film", groupId: "g1", id: 7 }],
  ])("geen pad: %s", (_name, data) => {
    expect(pushTargetPath(data)).toBeNull();
  });
});

type Response = Parameters<typeof tapFrom>[0];
const response = (change: { action?: string; identifier?: string; date?: number; data?: unknown } = {}): Response => ({
  actionIdentifier: change.action ?? DEFAULT_TAP,
  notification: {
    date: change.date ?? NOW - 60_000,
    request: {
      identifier: change.identifier ?? "bericht1",
      content: { data: "data" in change ? change.data : { kind: "film", groupId: "g1", id: "f1" } },
    },
  },
});

describe("tapFrom", () => {
  it("dezelfde tik langs twee wegen heeft dezelfde sleutel", () => {
    const first = tapFrom(response(), NOW, "user_anna")!;
    const again = tapFrom(response(), NOW + 5_000, "user_anna")!;
    expect(first).toMatchObject({ path: "/groep/g1/film/f1", at: NOW, userId: "user_anna" });
    expect(again.key).toBe(first.key);
  });

  it("een ander bericht, of hetzelfde op een andere tijd, is een andere tik", () => {
    const key = tapFrom(response(), NOW, "user_anna")!.key;
    expect(tapFrom(response({ identifier: "bericht2" }), NOW, "user_anna")!.key).not.toBe(key);
    expect(tapFrom(response({ date: NOW - 1_000 }), NOW, "user_anna")!.key).not.toBe(key);
  });

  it("geen tik: wegvegen, of data zonder pad", () => {
    expect(tapFrom(response({ action: "expo.modules.notifications.actions.DISMISSED" }), NOW, "user_anna")).toBeNull();
    expect(tapFrom(response({ data: undefined }), NOW, "user_anna")).toBeNull();
    expect(tapFrom(response({ data: { kind: "film", groupId: "g1", id: "../x" } }), NOW, "user_anna")).toBeNull();
  });
});

describe("tapDecision", () => {
  const tap: Tap = { key: "k1", path: "/groep/g1/film/f1", at: NOW, userId: "user_anna" };
  const base = { tap, gate: "ready" as const, userId: "user_anna", pathname: "/", now: NOW + 1_000, covered: false };

  it("klaar: openen", () => {
    expect(tapDecision(base)).toEqual({ do: "open", path: tap.path });
    expect(tapDecision({ ...base, pathname: "/groep/g1/album/a1" })).toEqual({ do: "open", path: tap.path });
  });

  it.each(["loading", "signedOut", "reconnecting", "noUserRow", "convexAuthFailed", "startupFailed"] as const)(
    "%s: wachten",
    (gate) => {
      expect(tapDecision({ ...base, gate, pathname: gate === "signedOut" ? "/inloggen" : "/" })).toEqual({ do: "wait" });
    },
  );

  it("hooguit een uur, ook tijdens het wachten", () => {
    expect(TAP_KEEP_MS).toBe(3_600_000);
    expect(tapDecision({ ...base, now: NOW + TAP_KEEP_MS - 1 }).do).toBe("open");
    expect(tapDecision({ ...base, now: NOW + TAP_KEEP_MS + 1 })).toEqual({ do: "drop" });
    expect(tapDecision({ ...base, gate: "signedOut", now: NOW + TAP_KEEP_MS + 1 })).toEqual({ do: "drop" });
  });

  it("een tik uit de toekomst: tot 5 minuten geldig (FC19), daarna is de klok teruggezet", () => {
    expect(TAP_CLOCK_MARGIN_MS).toBe(300_000);
    for (const now of [NOW, NOW - 1, NOW - 300_000]) {
      expect(tapDecision({ ...base, now })).toEqual({ do: "open", path: tap.path });
      expect(tapDecision({ ...base, gate: "loading", now })).toEqual({ do: "wait" });
    }
    expect(tapDecision({ ...base, now: NOW - 300_001 })).toEqual({ do: "drop" });
    expect(tapDecision({ ...base, gate: "loading", now: NOW - 300_001 })).toEqual({ do: "drop" });
  });

  it("een ander account: vervalt, maar pas als duidelijk is wie er is ingelogd", () => {
    expect(tapDecision({ ...base, userId: "user_bert" })).toEqual({ do: "drop" });
    expect(tapDecision({ ...base, userId: null })).toEqual({ do: "drop" });
    expect(tapDecision({ ...base, gate: "signedOut", userId: null })).toEqual({ do: "wait" });
    expect(tapDecision({ ...base, gate: "loading", userId: null })).toEqual({ do: "wait" });
  });

  it("achter een blad of venster: wachten tot het dicht is", () => {
    expect(tapDecision({ ...base, covered: true })).toEqual({ do: "wait" });
    expect(tapDecision({ ...base, covered: true, pathname: "/toevoegen" })).toEqual({ do: "wait" });
    expect(tapDecision({ ...base, covered: true, now: NOW + TAP_KEEP_MS + 1 })).toEqual({ do: "drop" });
  });

  it("je bent er al: niets", () => {
    expect(tapDecision({ ...base, pathname: tap.path })).toEqual({ do: "drop" });
    expect(tapDecision({ ...base, pathname: `${tap.path}/` })).toEqual({ do: "drop" });
  });

  it("bezig met iets: eerst vragen", () => {
    expect(tapDecision({ ...base, pathname: "/toevoegen" })).toEqual({ do: "ask", path: tap.path });
    expect(OPEN_TAP_CONFIRMATION).toEqual({
      title: "Bericht openen?",
      message: "Je bent hier nog bezig. Wat je niet hebt bewaard of verstuurd, gaat verloren.",
      button: "Openen",
      destructive: false,
    });
  });
});

describe("keepsWork", () => {
  it.each([
    "/toevoegen",
    "/nieuwe-groep",
    "/groep/g1/nieuw-album",
    "/groep/g1/nieuwe-uitnodiging",
    "/groep/g1/nieuwe-declaratie",
    "/groep/g1/nieuw-filmproject",
    "/groep/g1/bewerken",
    "/groep/g1/album/a1/bewerken",
    "/groep/g1/album/a1/draaien/p1",
    "/groep/g1/album/a1/locatie/p1",
    "/mijn-fotos/draaien/p1",
    "/mijn-fotos/locatie/p1",
    "/profiel/verwijderen",
    "/instellingen/ideeen",
    "/instellingen/problemen",
  ])("%s: ja", (path) => {
    expect(keepsWork(path)).toBe(true);
  });

  it.each([
    "/",
    "/groep/g1",
    // Het concept blijft staan, en hier tikt de oprichter op zijn eigen proef.
    "/groep/g1/bericht",
    "/groep/g1/bericht/doel",
    "/groep/g1/bericht/doel/films",
    "/groep/g1/berichten",
    "/groep/g1/album/a1",
    "/groep/g1/album/a1/foto/p1",
    "/groep/g1/film/f1",
    "/groep/g1/geld/s1",
    "/mijn-fotos",
    "/profiel",
    "/instellingen",
    "/instellingen/privacy",
    // Een id dat op een pad lijkt, telt niet.
    "/groep/bewerken",
    "/groep/g1/album/bericht",
  ])("%s: nee", (path) => {
    expect(keepsWork(path)).toBe(false);
  });
});

describe("bewaren over een herstart", () => {
  it("heen en terug", () => {
    const tap: Tap = { key: "k1", path: "/groep/g1/geld/s1", at: NOW, userId: "user_anna" };
    expect(tapFromStore(tapToStore(tap))).toEqual(tap);
  });

  it.each([null, "", "kapot", "null", "[]", "{}", '{"key":"k1","path":7,"at":1,"userId":"u"}', '{"key":"k1","path":"/groep/g1","at":1}'])(
    "onleesbaar: %s",
    (raw) => {
      expect(tapFromStore(raw)).toBeNull();
    },
  );
});
