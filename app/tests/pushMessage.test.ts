import { ConvexError } from "convex/values";
import { describe, expect, it } from "vitest";
import {
  messageProblem,
  newestAlbums,
  newestFilms,
  outcomeParts,
  photoPossible,
  pushRefusal,
  reachText,
  sendConfirmation,
  sentAtText,
  shortList,
} from "../src/lib/pushMessage";

// WP60 §A7 en §A9: wat de oprichter ziet bij een bericht sturen.

describe("messageProblem: zoals de backend telt", () => {
  const ok = { title: "De trailer staat erin", body: "Kijk snel." };

  it("leeg of alleen spaties", () => {
    expect(messageProblem(ok)).toBeNull();
    expect(messageProblem({ ...ok, title: "  " })).toBe("TITLE_REQUIRED");
    expect(messageProblem({ ...ok, body: " \n " })).toBe("BODY_REQUIRED");
    expect(messageProblem({ title: "", body: "" })).toBe("TITLE_REQUIRED");
  });

  it("50 en 200 tekens, zonder spaties eromheen; een emoji is er één", () => {
    expect(messageProblem({ ...ok, title: ` ${"a".repeat(50)} ` })).toBeNull();
    expect(messageProblem({ ...ok, title: "🦆".repeat(50) })).toBeNull();
    expect(messageProblem({ ...ok, title: "a".repeat(51) })).toBe("TITLE_TOO_LONG");
    expect(messageProblem({ ...ok, body: "🦆".repeat(200) })).toBeNull();
    expect(messageProblem({ ...ok, body: "a".repeat(201) })).toBe("BODY_TOO_LONG");
    // Een Windows-regeleinde telt als één teken.
    expect(messageProblem({ ...ok, body: `${"a".repeat(198)}\r\nb` })).toBeNull();
  });
});

describe("reachText", () => {
  it.each([
    [17, 12, "12 van de 17 leden krijgen dit"],
    [17, 1, "1 van de 17 leden krijgt dit"],
    [17, 17, "Alle 17 leden krijgen dit"],
    [1, 1, "Het andere lid krijgt dit"],
    [17, 0, "Niemand krijgt dit: geen lid heeft meldingen aan"],
    [0, 0, "Niemand krijgt dit: er zijn geen andere leden"],
  ])("%i leden, %i bereikbaar", (members, reachable, text) => {
    expect(reachText({ members, reachable })).toBe(text);
  });
});

describe("sendConfirmation", () => {
  it("noemt het aantal leden", () => {
    expect(sendConfirmation(12, false)).toEqual({
      title: "Bericht versturen?",
      message: "12 leden krijgen dit meteen op hun telefoon. Terughalen kan niet.",
      button: "Versturen",
      destructive: false,
    });
    expect(sendConfirmation(1, false).message).toBe("1 lid krijgt dit meteen op zijn telefoon. Terughalen kan niet.");
  });

  it("na een onbekende uitkomst: eerst bij Eerdere berichten kijken", () => {
    expect(sendConfirmation(12, true).message).toBe(
      "Kijk eerst bij Eerdere berichten of het vorige bericht weg is. 12 leden krijgen dit meteen op hun telefoon. Terughalen kan niet.",
    );
  });
});

describe("photoPossible (besluit 3)", () => {
  const lists = {
    films: [
      { _id: "f1", hasCover: true },
      { _id: "f2", hasCover: false },
    ],
    albums: [{ _id: "a1", coverPhotoId: "p1" }, { _id: "a2" }],
  };
  it.each([
    [{ kind: "film", id: "f1" }, true],
    [{ kind: "film", id: "f2" }, false],
    [{ kind: "film", id: "weg" }, false],
    [{ kind: "film", id: "a1" }, false],
    [{ kind: "album", id: "a1" }, true],
    [{ kind: "album", id: "a2" }, false],
    [{ kind: "event", id: "f1" }, false],
    [{ kind: "group" }, false],
  ] as const)("%o: %s", (target, expected) => {
    expect(photoPossible(target, lists)).toBe(expected);
  });
});

describe("Tik opent: de lijsten", () => {
  it("films van deze groep, nieuwste jaar eerst, verder de volgorde van de backend", () => {
    const films = [
      { _id: "a", groupId: "g1", year: 2024 },
      { _id: "b", groupId: "g1", year: 2026 },
      { _id: "c", groupId: "g2", year: 2027 },
      { _id: "d", groupId: "g1", year: 2026 },
    ];
    expect(newestFilms(films, "g1").map((f) => f._id)).toEqual(["b", "d", "a"]);
    expect(films[0]!._id).toBe("a");
  });

  it("albums op hun eigen datum, anders op de dag dat ze gemaakt zijn", () => {
    const albums = [
      { _id: "a", createdAt: 300, sortDate: 100 },
      { _id: "b", createdAt: 200 },
      { _id: "c", createdAt: 100, sortDate: 400 },
    ];
    expect(newestAlbums(albums).map((a) => a._id)).toEqual(["c", "b", "a"]);
    expect(albums[0]!._id).toBe("a");
  });

  it("kort: drie, met de gekozene erachter als die er niet bij zit", () => {
    const items = ["a", "b", "c", "d", "e"].map((_id) => ({ _id }));
    const of = (r: { items: { _id: string }[]; more: boolean }) => [r.items.map((i) => i._id).join(""), r.more];
    expect(of(shortList(items, null))).toEqual(["abc", true]);
    expect(of(shortList(items, "b"))).toEqual(["abc", true]);
    expect(of(shortList(items, "e"))).toEqual(["abce", true]);
    expect(of(shortList(items, "weg"))).toEqual(["abc", true]);
    expect(of(shortList(items.slice(0, 4), "d"))).toEqual(["abcd", false]);
    expect(of(shortList(items.slice(0, 3), null))).toEqual(["abc", false]);
    expect(of(shortList([], null))).toEqual(["", false]);
  });
});

describe("sentAtText: Nederlandse tijd", () => {
  const now = Date.UTC(2027, 0, 5, 20, 0);
  it.each([
    ["vandaag", Date.UTC(2027, 0, 5, 19, 15), "Vandaag 20:15"],
    ["net na middernacht hier, gisteren in UTC", Date.UTC(2027, 0, 4, 23, 5), "Vandaag 00:05"],
    ["gisteren", Date.UTC(2027, 0, 4, 19, 15), "Gisteren 20:15"],
    ["eerder", Date.UTC(2027, 0, 3, 19, 15), "3 jan 2027"],
    ["vorig jaar", Date.UTC(2026, 11, 12, 12, 0), "12 dec 2026"],
    ["in maart", Date.UTC(2026, 2, 1, 12, 0), "1 mrt 2026"],
  ])("%s", (_name, sentAt, text) => {
    expect(sentAtText(sentAt, now)).toBe(text);
  });

  it("in de zomer een uur later", () => {
    expect(sentAtText(Date.UTC(2027, 6, 1, 18, 15), Date.UTC(2027, 6, 1, 19, 0))).toBe("Vandaag 20:15");
  });
});

describe("outcomeParts (invariant 9)", () => {
  type Message = Parameters<typeof outcomeParts>[0];
  const message = (m: Partial<Message>) =>
    ({ status: "done", total: 0, accepted: 0, failed: 0, unknown: 0, problem: null, ...m }) as Message;
  const shown = (m: Partial<Message>) => outcomeParts(message(m)).map((p) => `${p.tone}: ${p.text}`);

  it("bezig", () => {
    expect(shown({ status: "sending", total: 14 })).toEqual(["muted: Bezig met versturen"]);
    expect(shown({ status: "checking", total: 14 })).toEqual(["muted: Onderweg naar 14 telefoons"]);
    expect(shown({ status: "checking", total: 4, accepted: 1, failed: 1, unknown: 2 })).toEqual([
      "muted: Onderweg naar 1 telefoon",
      "danger: 1 mislukt",
      "muted: 2 onbekend",
    ]);
  });

  it("klaar", () => {
    expect(shown({ total: 14, accepted: 14 })).toEqual(["success: Verstuurd naar 14 telefoons"]);
    expect(shown({ total: 1, accepted: 1 })).toEqual(["success: Verstuurd naar 1 telefoon"]);
    expect(shown({ total: 16, accepted: 13, failed: 1, unknown: 2 })).toEqual([
      "success: Verstuurd naar 13 telefoons",
      "danger: 1 mislukt",
      "muted: 2 onbekend",
    ]);
  });

  it("niets aangenomen is nooit groen, en onbekend is niet hetzelfde als niet aangekomen", () => {
    expect(shown({ total: 3, failed: 3, problem: "NONE_ACCEPTED" })).toEqual(["danger: Niet aangekomen", "danger: 3 mislukt"]);
    expect(shown({ total: 5, failed: 3, unknown: 2, problem: "NONE_ACCEPTED" })).toEqual(["danger: 3 mislukt", "muted: 2 onbekend"]);
    expect(shown({ total: 2, unknown: 2, problem: "NONE_ACCEPTED" })).toEqual(["muted: 2 onbekend"]);
  });

  it("niemand meer over", () => {
    expect(shown({ total: 0 })).toEqual(["muted: Niemand was nog te bereiken"]);
  });

  it("de sleutel werkt niet, ook al tijdens het versturen", () => {
    const text = "danger: Versturen lukt niet. Meld dit bij de beheerder.";
    expect(shown({ total: 3, failed: 3, problem: "NOT_CONFIGURED" })).toEqual([text, "danger: 3 mislukt"]);
    expect(shown({ status: "sending", total: 3, problem: "NOT_CONFIGURED" })[0]).toBe(text);
  });
});

describe("pushRefusal (invariant 10)", () => {
  const refused = (code: string) => new ConvexError({ code });
  it.each([
    ["NOT_MEMBER", "Je bent geen lid meer van deze groep."],
    ["NOT_ALLOWED", "Alleen de oprichter kan berichten sturen."],
    ["TITLE_REQUIRED", "Vul een titel in."],
    ["TITLE_TOO_LONG", "De titel is te lang. Gebruik hoogstens 50 tekens."],
    ["TITLE_INVALID", "De titel bevat een teken dat niet mag, zoals een tab of een onzichtbaar teken."],
    ["BODY_REQUIRED", "Vul een bericht in."],
    ["BODY_TOO_LONG", "Het bericht is te lang. Gebruik hoogstens 200 tekens."],
    ["BODY_INVALID", "Het bericht bevat een teken dat niet mag, zoals een tab of een onzichtbaar teken."],
    ["TARGET_NOT_FOUND", "Wat je koos bij Tik opent, is er niet meer. Kies iets anders."],
    ["REQUEST_INVALID", "Versturen lukt niet. Begin opnieuw."],
    ["IETS_NIEUWS", "Versturen lukt niet. Begin opnieuw."],
  ])("%s", (code, text) => {
    expect(pushRefusal(refused(code), "send")).toBe(text);
    expect(pushRefusal(refused(code), "test")).toBe(text);
  });

  it("niemand bereikbaar en de daggrens: anders bij een proef", () => {
    expect(pushRefusal(refused("NO_RECIPIENTS"), "send")).toBe("Niemand krijgt dit: geen lid heeft meldingen aan.");
    expect(pushRefusal(refused("NO_RECIPIENTS"), "test")).toBe("Zet eerst bij Instellingen je meldingen aan.");
    expect(pushRefusal(refused("DAILY_LIMIT"), "send")).toBe(
      "Je hebt vandaag het maximum aantal berichten verstuurd. Probeer het morgen opnieuw.",
    );
    expect(pushRefusal(refused("DAILY_LIMIT"), "test")).toBe(
      "Je hebt vandaag het maximum aantal proeven verstuurd. Probeer het morgen opnieuw.",
    );
  });

  it("geen weigering van de backend: onbekend, dus geen tekst", () => {
    expect(pushRefusal(new Error("Connection lost while mutation was in flight"), "send")).toBeNull();
    expect(pushRefusal(new ConvexError("tekst"), "send")).toBeNull();
    expect(pushRefusal({ data: { code: "NOT_ALLOWED" } }, "send")).toBeNull();
    expect(pushRefusal(undefined, "test")).toBeNull();
  });
});
