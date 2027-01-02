import { describe, expect, it } from "vitest";
import { groupPath, groupTabPath } from "../src/lib/groupRoutes";
import { pushTargetPath } from "../src/lib/pushTap";
import { backTabFrom, resolveBackTab, tapSteps } from "../src/lib/tapRoute";

// WP60 fix-cyclus 3 (FC20, FC21): na een tik op een melding gaat terug naar de
// groep, op de tab van het doel.

const INDEX = { name: "index" };
const group = (groupId: string) => ({ name: "groep/[groupId]/index", params: { groupId } });
const screen = (name: string, params: object = {}) => ({ name: `groep/[groupId]/${name}`, params: { groupId: "g1", ...params } });

const path = (kind: string, id: string | null) => pushTargetPath({ kind, groupId: "g1", id })!;
const TARGETS = [
  ["film", path("film", "f1"), "films"],
  ["evenement", path("event", "s1"), "geld"],
  ["album", path("album", "a1"), "albums"],
] as const;

it("groupTabPath", () => {
  expect(groupTabPath("g1", "films")).toBe("/groep/g1?tab=films");
  expect(groupTabPath("g1", "geld")).toBe("/groep/g1?tab=geld");
  expect(groupTabPath("g/1", "albums")).toBe("/groep/g%2F1?tab=albums");
});

describe.each(TARGETS)("tapSteps: een %s", (_name, target, tab) => {
  const fresh = [
    { do: "push", path: groupTabPath("g1", tab) },
    { do: "push", path: target },
  ];
  const reuse = [
    { do: "switchTab", groupId: "g1", tab },
    { do: "push", path: target },
  ];

  it("koude start of Mijn groepen: de groep eronder", () => {
    expect(tapSteps(target, [])).toEqual(fresh);
    expect(tapSteps(target, [INDEX])).toEqual(fresh);
  });

  it("de groep ligt al bovenop: die wisselt van tab, zonder tweede", () => {
    expect(tapSteps(target, [INDEX, group("g1")])).toEqual(reuse);
  });

  it("een andere groep bovenop: een nieuwe groepspagina", () => {
    expect(tapSteps(target, [INDEX, group("g2")])).toEqual(fresh);
  });

  it("de groep ligt dieper: wat erboven ligt blijft, met een nieuwe groepspagina erop", () => {
    expect(tapSteps(target, [INDEX, group("g1"), screen("bericht/index")])).toEqual(fresh);
    expect(tapSteps(target, [INDEX, group("g1"), screen("bewerken")])).toEqual(fresh);
    expect(tapSteps(target, [INDEX, group("g1"), screen("film/[filmId]", { filmId: "f9" })])).toEqual(fresh);
  });

  it("een modaal scherm bovenop sluit eerst en telt niet mee", () => {
    expect(tapSteps(target, [INDEX, group("g1"), screen("nieuw-album")])).toEqual(reuse);
    expect(tapSteps(target, [INDEX, group("g1"), screen("nieuwe-declaratie")])).toEqual(reuse);
    expect(tapSteps(target, [INDEX, { name: "nieuwe-groep" }])).toEqual(fresh);
  });
});

it("de groep als doel opent zoals altijd", () => {
  for (const stack of [[], [INDEX], [INDEX, group("g1"), screen("bericht/index")]]) {
    expect(tapSteps(path("group", null), stack)).toEqual([{ do: "push", path: groupPath("g1") }]);
  }
});

describe("backTabFrom: de waarde uit de route is niet te vertrouwen", () => {
  it.each(["albums", "films", "geld"] as const)("%s", (tab) => {
    expect(backTabFrom(tab)).toBe(tab);
  });

  it.each([undefined, null, "", "leden", "Films", "films ", "constructor", "__proto__", 1, ["films"], ["films", "geld"], { tab: "films" }])(
    "geen tab: %o",
    (value) => {
      expect(backTabFrom(value)).toBeNull();
    },
  );
});

describe("resolveBackTab", () => {
  const LOADING = { hasFilms: undefined, hasSettlements: undefined, hasClaims: undefined };

  it("Albums is er altijd", () => {
    expect(resolveBackTab({ requested: "albums", ...LOADING })).toEqual({ tab: "albums", moneyTab: null });
  });

  it("Films: wachten op de filmlijst, niet op Geld", () => {
    expect(resolveBackTab({ requested: "films", ...LOADING, hasSettlements: true, hasClaims: true })).toBeNull();
    expect(resolveBackTab({ requested: "films", ...LOADING, hasFilms: true })).toEqual({ tab: "films", moneyTab: null });
    expect(resolveBackTab({ requested: "films", ...LOADING, hasFilms: false })).toEqual({ tab: "albums", moneyTab: null });
  });

  it("Geld: pas als beide lijsten er zijn, anders valt de keuze voor Afrekeningen weg", () => {
    expect(resolveBackTab({ requested: "geld", ...LOADING, hasFilms: true })).toBeNull();
    expect(resolveBackTab({ requested: "geld", ...LOADING, hasSettlements: true })).toBeNull();
    expect(resolveBackTab({ requested: "geld", ...LOADING, hasClaims: true })).toBeNull();
  });

  it.each([
    [true, true, { tab: "geld", moneyTab: "afrekeningen" }],
    [true, false, { tab: "geld", moneyTab: null }],
    [false, true, { tab: "geld", moneyTab: null }],
    [false, false, { tab: "albums", moneyTab: null }],
  ] as const)("Geld: afrekeningen %s, declaraties %s", (hasSettlements, hasClaims, expected) => {
    expect(resolveBackTab({ requested: "geld", hasFilms: undefined, hasSettlements, hasClaims })).toEqual(expected);
  });
});
