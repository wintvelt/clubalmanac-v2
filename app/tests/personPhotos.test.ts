import { describe, expect, it } from "vitest";

// WP57: "Foto's van …" met alle foto's, via `faces.photosOfPage`. De keten
// van pagina's, de foto in het detail en het aantal. Spec:
// docs/work-packages/WP57-gezichten-app-na-wp56.md §Spec-criticus aanvullingen
// (A1–A5, testcontract). De schermen zelf toetst de gate. Id's en cursors
// zijn verzonnen.

// Elke test faalt op zijn eigen expect zolang een functie ontbreekt
// (afspraak WP41c), niet op het laden van het bestand. Het contract staat
// hier, zodat de typecheck niet afhangt van de vorm die B kiest.
type Item = { photo: { _id: string } };
type Value = { page: Item[]; isDone: boolean; continueCursor: string };
type Answer = { cursor: string | null; value: Value };
type List = { items: Item[]; isDone: boolean };
type Step = { kind: "show"; photoId: string } | { kind: "more" } | { kind: "back" };

type Contract = {
  photosOfPages(input: { pages: readonly (Answer | undefined)[]; limit: number }): {
    cursors: (string | null)[];
    list: List | null;
  };
  photosOfCountText(list: { items: readonly unknown[]; isDone: boolean } | null | undefined): string | null;
  personDetailStep(input: {
    ids: readonly string[];
    previous: readonly string[] | null;
    isDone: boolean;
    current: string;
  }): Step;
};

const LIB_PATH = "../src/lib/faces";
const lib = (await import(/* @vite-ignore */ LIB_PATH).catch(() => ({}))) as Partial<Contract>;

function need<K extends keyof Contract>(name: K): Contract[K] {
  expect(lib[name], `${String(name)} ontbreekt in src/lib/faces.ts`).toBeDefined();
  return lib[name] as Contract[K];
}

const item = (id: string): Item => ({ photo: { _id: id } });
const items = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => item(`${prefix}${i}`));
const ids = (list: List | null) => list?.items.map((i) => i.photo._id);
const answer = (cursor: string | null, page: Item[], isDone: boolean, continueCursor: string): Answer => ({
  cursor,
  value: { page, isDone, continueCursor },
});

// --- De keten (A1–A3) ---------------------------------------------------------------------

describe("photosOfPages: de keten van pagina's (A1)", () => {
  it("nog niets binnen: alleen de eerste pagina, vanaf het begin, en nog geen lijst", () => {
    expect(need("photosOfPages")({ pages: [], limit: 100 })).toEqual({ cursors: [null], list: null });
  });

  it("één pagina die klaar is: de lijst, klaar", () => {
    const out = need("photosOfPages")({ pages: [answer(null, [item("a"), item("b")], true, "c0")], limit: 100 });
    expect(out.cursors).toEqual([null]);
    expect(out.list).toEqual({ items: [item("a"), item("b")], isDone: true });
  });

  it("geen foto's: een lege lijst, klaar", () => {
    const out = need("photosOfPages")({ pages: [answer(null, [], true, "")], limit: 100 });
    expect(out.list).toEqual({ items: [], isDone: true });
  });

  it("de volgende pagina begint bij de cursor waar de vorige nu eindigt", () => {
    const out = need("photosOfPages")({ pages: [answer(null, items("p", 100), false, "c0")], limit: 200 });
    expect(out.cursors).toEqual([null, "c0"]);
  });

  it("verschuift de vorige pagina, dan schuift de cursor van de volgende mee", () => {
    const out = need("photosOfPages")({
      pages: [answer(null, items("p", 100), false, "c0-nieuw"), answer("c0", items("q", 100), false, "c1")],
      limit: 300,
    });
    expect(out.cursors.slice(0, 2)).toEqual([null, "c0-nieuw"]);
  });

  it("na een pagina die klaar is geen pagina meer, ook niet een die al geladen was", () => {
    const out = need("photosOfPages")({
      pages: [answer(null, items("p", 80), true, "c0"), answer("c0", items("q", 20), true, "c1")],
      limit: 200,
    });
    expect(out.cursors).toEqual([null]);
    expect(ids(out.list)).toEqual(items("p", 80).map((i) => i.photo._id));
    expect(out.list?.isDone).toBe(true);
  });

  it("een cursor die al in de keten staat, geeft geen nieuwe pagina, en de lijst is klaar", () => {
    const out = need("photosOfPages")({
      pages: [answer(null, [item("a")], false, "c0"), answer("c0", [item("b")], false, "c0")],
      limit: 100,
    });
    expect(out.cursors).toEqual([null, "c0"]);
    // De keten kan niet verder: de lijst telt als klaar.
    expect(out.list).toEqual({ items: [item("a"), item("b")], isDone: true });
  });

  it("een lege cursor na de eerste pagina geeft geen nieuwe pagina, en de lijst is klaar", () => {
    const out = need("photosOfPages")({ pages: [answer(null, [item("a")], false, "")], limit: 100 });
    expect(out.cursors).toEqual([null]);
    expect(out.list).toEqual({ items: [item("a")], isDone: true });
  });
});

describe("photosOfPages: de lijst (A2)", () => {
  it("de pagina's na elkaar, in de volgorde van de backend (de app sorteert niet)", () => {
    const out = need("photosOfPages")({
      pages: [
        answer(null, [item("z"), item("a"), item("m")], false, "c0"),
        answer("c0", [item("b"), item("y")], true, "c1"),
      ],
      limit: 3,
    });
    expect(ids(out.list)).toEqual(["z", "a", "m", "b", "y"]);
    expect(out.list?.isDone).toBe(true);
  });

  it("elke foto één keer, op zijn eerste plek", () => {
    const out = need("photosOfPages")({
      pages: [answer(null, [item("a"), item("b")], false, "c0"), answer("c0", [item("b"), item("c")], true, "c1")],
      limit: 2,
    });
    expect(ids(out.list)).toEqual(["a", "b", "c"]);
  });

  it("een pagina die nog laadt: nog geen nieuwe lijst (de vorige blijft staan)", () => {
    const out = need("photosOfPages")({
      pages: [answer(null, items("p", 100), false, "c0")],
      limit: 200,
    });
    expect(out.cursors).toEqual([null, "c0"]);
    expect(out.list).toBeNull();
  });

  it("een pagina met een antwoord op een oude cursor: nog geen nieuwe lijst", () => {
    const out = need("photosOfPages")({
      pages: [answer(null, items("p", 100), false, "c0-nieuw"), answer("c0", items("q", 50), true, "c1")],
      limit: 200,
    });
    expect(out.list).toBeNull();
  });

  it("alles binnen op de huidige cursors: de nieuwe lijst, zonder gat op de paginagrens", () => {
    // Bovenaan kwam "n" erbij: p99 schoof naar de tweede pagina.
    const first = [item("n"), ...items("p", 99)];
    const out = need("photosOfPages")({
      pages: [answer(null, first, false, "na-p98"), answer("na-p98", [item("p99"), item("q0")], true, "c1")],
      limit: 200,
    });
    expect(ids(out.list)).toEqual(["n", ...items("p", 100).map((i) => i.photo._id), "q0"]);
  });

  it("de lijst is niet klaar als de laatste pagina in de keten niet klaar is", () => {
    const out = need("photosOfPages")({ pages: [answer(null, items("p", 100), false, "c0")], limit: 100 });
    expect(out.cursors).toEqual([null]);
    expect(out.list).toEqual({ items: items("p", 100), isDone: false });
  });
});

describe("photosOfPages: verder laden (A3)", () => {
  it("een korte pagina die niet klaar is: vanzelf de volgende", () => {
    const out = need("photosOfPages")({ pages: [answer(null, items("p", 37), false, "c0")], limit: 100 });
    expect(out.cursors).toEqual([null, "c0"]);
  });

  it("het doel gehaald: geen pagina erbij", () => {
    const out = need("photosOfPages")({
      pages: [answer(null, items("p", 37), false, "c0"), answer("c0", items("q", 100), false, "c1")],
      limit: 100,
    });
    expect(out.cursors).toEqual([null, "c0"]);
    expect(out.list?.items).toHaveLength(137);
    expect(out.list?.isDone).toBe(false);
  });

  it("een geladen pagina blijft, ook als de pagina's ervoor samen het doel al halen (de lijst krimpt niet)", () => {
    // Eerst 37 + 100 bij doel 100; nu is de eerste pagina vol.
    const out = need("photosOfPages")({
      pages: [answer(null, items("p", 100), false, "c0"), answer("c0", items("q", 100), false, "c1")],
      limit: 100,
    });
    expect(out.cursors).toEqual([null, "c0"]);
    expect(out.list?.items).toHaveLength(200);
  });

  it("een hoger doel: de volgende pagina na de laatste", () => {
    const out = need("photosOfPages")({
      pages: [answer(null, items("p", 100), false, "c0"), answer("c0", items("q", 100), false, "c1")],
      limit: 300,
    });
    expect(out.cursors).toEqual([null, "c0", "c1"]);
    expect(out.list).toBeNull();
  });
});

// --- Het aantal (A5) ----------------------------------------------------------------------

describe("photosOfCountText: Foto's waarop ik sta (A5)", () => {
  it("nog geen lijst: niets", () => {
    expect(need("photosOfCountText")(undefined)).toBeNull();
    expect(need("photosOfCountText")(null)).toBeNull();
  });

  it("klaar: het exacte aantal, ook 0 en precies 100", () => {
    expect(need("photosOfCountText")({ items: items("p", 37), isDone: true })).toBe("37");
    expect(need("photosOfCountText")({ items: [], isDone: true })).toBe("0");
    expect(need("photosOfCountText")({ items: items("p", 100), isDone: true })).toBe("100");
  });

  it("niet klaar: het geladen aantal met een plus, nooit te laag", () => {
    expect(need("photosOfCountText")({ items: items("p", 100), isDone: false })).toBe("100+");
    expect(need("photosOfCountText")({ items: items("p", 137), isDone: false })).toBe("137+");
  });
});

// --- De foto in het detail (A4) -----------------------------------------------------------

describe("personDetailStep: de getikte foto blijft (A4.1)", () => {
  it("in de lijst: die foto", () => {
    expect(need("personDetailStep")({ ids: ["a", "b", "c"], previous: null, isDone: true, current: "b" })).toEqual({
      kind: "show",
      photoId: "b",
    });
  });

  it("de lijst groeit achteraan: dezelfde foto", () => {
    expect(
      need("personDetailStep")({ ids: ["a", "b", "c", "d"], previous: ["a", "b"], isDone: false, current: "b" }),
    ).toEqual({ kind: "show", photoId: "b" });
  });

  it("vooraan komt een foto bij: dezelfde foto", () => {
    expect(
      need("personDetailStep")({ ids: ["n", "a", "b", "c"], previous: ["a", "b", "c"], isDone: true, current: "b" }),
    ).toEqual({ kind: "show", photoId: "b" });
  });
});

describe("personDetailStep: nog niet geladen (A4.3)", () => {
  it("de eerste lijst zonder de foto, niet klaar: doorladen (nooit de eerste foto)", () => {
    expect(need("personDetailStep")({ ids: ["a", "b"], previous: null, isDone: false, current: "x" })).toEqual({
      kind: "more",
    });
  });

  it("na een stap nog steeds niet, niet klaar: doorladen", () => {
    expect(
      need("personDetailStep")({ ids: ["a", "b", "c", "d"], previous: ["a", "b"], isDone: false, current: "x" }),
    ).toEqual({ kind: "more" });
  });

  it("gevonden na doorladen: die foto", () => {
    expect(
      need("personDetailStep")({ ids: ["a", "b", "x", "d"], previous: ["a", "b"], isDone: false, current: "x" }),
    ).toEqual({ kind: "show", photoId: "x" });
  });

  it("alles geladen en hij staat er niet in: terug naar het raster", () => {
    expect(need("personDetailStep")({ ids: ["a", "b"], previous: null, isDone: true, current: "x" })).toEqual({
      kind: "back",
    });
    expect(need("personDetailStep")({ ids: ["a", "b", "c"], previous: ["a", "b"], isDone: true, current: "x" })).toEqual({
      kind: "back",
    });
  });
});

describe("personDetailStep: de foto verdwijnt terwijl je kijkt (A4.2)", () => {
  it("de eerste foto erna die er nog is", () => {
    expect(
      need("personDetailStep")({ ids: ["a", "c", "d"], previous: ["a", "b", "c", "d"], isDone: true, current: "b" }),
    ).toEqual({ kind: "show", photoId: "c" });
  });

  it("de laatste geladen foto: de foto die nu direct na zijn voorganger staat (uit de volgende pagina)", () => {
    expect(
      need("personDetailStep")({ ids: ["a", "b", "d"], previous: ["a", "b", "c"], isDone: false, current: "c" }),
    ).toEqual({ kind: "show", photoId: "d" });
  });

  it("de eerste, met vooraan een nieuwe foto: de foto die erna kwam, niet de nieuwe", () => {
    expect(
      need("personDetailStep")({ ids: ["n", "b", "c"], previous: ["a", "b", "c"], isDone: true, current: "a" }),
    ).toEqual({ kind: "show", photoId: "b" });
  });

  it("geen voorganger en niets erna meer: het begin van de nieuwe lijst", () => {
    expect(need("personDetailStep")({ ids: ["n"], previous: ["a"], isDone: true, current: "a" })).toEqual({
      kind: "show",
      photoId: "n",
    });
  });

  it("de laatste van alles: de foto ervoor", () => {
    expect(
      need("personDetailStep")({ ids: ["a", "b"], previous: ["a", "b", "c"], isDone: true, current: "c" }),
    ).toEqual({ kind: "show", photoId: "b" });
  });

  it("de lijst is leeg: terug als hij klaar is, anders doorladen", () => {
    expect(need("personDetailStep")({ ids: [], previous: ["a"], isDone: true, current: "a" })).toEqual({
      kind: "back",
    });
    expect(need("personDetailStep")({ ids: [], previous: ["a"], isDone: false, current: "a" })).toEqual({
      kind: "more",
    });
  });
});
