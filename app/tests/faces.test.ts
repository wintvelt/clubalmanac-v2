import { ConvexError } from "convex/values";
import { describe, expect, it } from "vitest";

// WP50: gezichtsherkenning in de app, de pure logica. Spec:
// docs/work-packages/WP50-gezichten-app.md §Spec-criticus aanvullingen
// (antwoorden 1, 3, 6; A-invarianten 1-5, 7-9, 12; testcontract). De schermen
// zelf toetst de gate. Namen en id's zijn verzonnen.

// Elke test faalt op zijn eigen expect zolang de module of een functie
// ontbreekt (afspraak WP41c), niet op het laden van het bestand.
type Lib = typeof import("../src/lib/faces");

const LIB_PATH = "../src/lib/faces";
const lib: Partial<Lib> = await import(/* @vite-ignore */ LIB_PATH).catch(() => ({}));

function need<K extends keyof Lib>(name: K): Lib[K] {
  expect(lib[name], `${String(name)} ontbreekt in src/lib/faces.ts`).toBeDefined();
  return lib[name] as Lib[K];
}

type Box = { x: number; y: number; w: number; h: number };

const near = (actual: number, expected: number) => expect(actual).toBeCloseTo(expected, 6);

function expectBox(actual: Box, expected: Box) {
  near(actual.x, expected.x);
  near(actual.y, expected.y);
  near(actual.w, expected.w);
  near(actual.h, expected.h);
}

function expectRect(
  actual: { left: number; top: number; width: number; height: number },
  expected: { left: number; top: number; width: number; height: number },
) {
  near(actual.left, expected.left);
  near(actual.top, expected.top);
  near(actual.width, expected.width);
  near(actual.height, expected.height);
}

// --- Wanneer een foto meedoet (antwoord 1, A-invariant 1) --------------------------

const ME = "u-me";

const myGroups = [
  { _id: "g-on", faceRecognition: true, createdBy: "u-other" },
  { _id: "g-off", faceRecognition: false, createdBy: ME },
  { _id: "g-mine-on", faceRecognition: true, createdBy: ME },
  { _id: "g-mine-on-2", faceRecognition: true, createdBy: ME },
];

const inGroups = (...ids: string[]) => ids.map((groupId) => ({ groupId }));

describe("facesOn: doet deze foto mee", () => {
  it("nog niet geladen (een van beide): nee, zodat niets verschijnt en weer verdwijnt", () => {
    expect(need("facesOn")({ photoGroups: undefined, myGroups })).toBe(false);
    expect(need("facesOn")({ photoGroups: inGroups("g-on"), myGroups: undefined })).toBe(false);
  });

  it("in een album van een groep met de schakelaar aan: ja", () => {
    expect(need("facesOn")({ photoGroups: inGroups("g-on"), myGroups })).toBe(true);
  });

  it("alleen in groepen met de schakelaar uit: nee", () => {
    expect(need("facesOn")({ photoGroups: inGroups("g-off"), myGroups })).toBe(false);
  });

  it("de foto beslist, niet de route: ook in een groep met de schakelaar uit, als hij ook in een groep met de schakelaar aan staat", () => {
    expect(need("facesOn")({ photoGroups: inGroups("g-off", "g-on"), myGroups })).toBe(true);
  });

  it("geen album (Mijn foto's, nergens in gezet): nee", () => {
    expect(need("facesOn")({ photoGroups: [], myGroups })).toBe(false);
  });

  it("een groep die niet bij de eigen groepen staat, telt niet", () => {
    expect(need("facesOn")({ photoGroups: inGroups("g-unknown"), myGroups })).toBe(false);
  });
});

describe("founderFaceGroup: de groep voor de opties van de oprichter", () => {
  it("de groep van de route, als de caller daar oprichter is en de schakelaar aan staat", () => {
    expect(
      need("founderFaceGroup")({ me: ME, routeGroupId: "g-mine-on-2", photoGroups: inGroups("g-mine-on", "g-mine-on-2"), myGroups }),
    ).toBe("g-mine-on-2");
  });

  it("telt de route niet mee, dan de eerste groep van de foto die meetelt", () => {
    expect(
      need("founderFaceGroup")({ me: ME, routeGroupId: "g-off", photoGroups: inGroups("g-off", "g-on", "g-mine-on"), myGroups }),
    ).toBe("g-mine-on");
  });

  it("Mijn foto's (geen route): de eerste groep van de foto die meetelt", () => {
    expect(
      need("founderFaceGroup")({ me: ME, routeGroupId: null, photoGroups: inGroups("g-mine-on-2", "g-mine-on"), myGroups }),
    ).toBe("g-mine-on-2");
  });

  it("oprichter met de schakelaar uit: geen", () => {
    expect(need("founderFaceGroup")({ me: ME, routeGroupId: "g-off", photoGroups: inGroups("g-off"), myGroups })).toBeNull();
  });

  it("schakelaar aan, maar een ander is oprichter (ook als de caller admin is): geen", () => {
    expect(need("founderFaceGroup")({ me: ME, routeGroupId: "g-on", photoGroups: inGroups("g-on"), myGroups })).toBeNull();
  });

  it("oprichter van een groep met de schakelaar aan waar de foto niet in staat: geen", () => {
    expect(need("founderFaceGroup")({ me: ME, routeGroupId: null, photoGroups: inGroups("g-on"), myGroups })).toBeNull();
  });

  it("nog niet geladen: geen", () => {
    expect(need("founderFaceGroup")({ me: ME, routeGroupId: "g-mine-on", photoGroups: undefined, myGroups })).toBeNull();
    expect(
      need("founderFaceGroup")({ me: ME, routeGroupId: "g-mine-on", photoGroups: inGroups("g-mine-on"), myGroups: undefined }),
    ).toBeNull();
  });
});

// --- De acties (A-invariant 4) -------------------------------------------------------

describe("faceMenuItems: één item onder Acties (G2)", () => {
  const base = { on: true, me: ME, people: [], founderGroupId: null, isVideo: false };

  it("de foto doet niet mee: geen", () => {
    expect(need("faceMenuItems")({ ...base, on: false, people: [{ _id: ME }], founderGroupId: "g-mine-on" })).toEqual([]);
  });

  it("onPhoto laadt nog: geen", () => {
    expect(need("faceMenuItems")({ ...base, people: undefined })).toEqual([]);
  });

  it("een gewoon lid: alleen Dit ben ik…, ook als hij al op de foto staat (geen los Ik sta hier niet op)", () => {
    expect(need("faceMenuItems")({ ...base, people: [{ _id: "u-other" }] })).toEqual(["thisIsMe"]);
    expect(need("faceMenuItems")({ ...base, people: [{ _id: "u-other" }, { _id: ME }] })).toEqual(["thisIsMe"]);
  });

  it("de oprichter: alleen Wie staat erop…, ook als hij zelf op de foto staat", () => {
    expect(need("faceMenuItems")({ ...base, founderGroupId: "g-mine-on" })).toEqual(["whoIsOn"]);
    expect(need("faceMenuItems")({ ...base, people: [{ _id: ME }], founderGroupId: "g-mine-on" })).toEqual(["whoIsOn"]);
  });

  it("een filmpje: geen (C8)", () => {
    expect(need("faceMenuItems")({ ...base, isVideo: true, founderGroupId: "g-mine-on" })).toEqual([]);
    expect(need("faceMenuItems")({ ...base, isVideo: true })).toEqual([]);
  });

  it("de teksten, met de sleutel als emoji bij de oprichter (C4)", () => {
    expect(need("faceMenuLabel")("thisIsMe")).toBe("Dit ben ik…");
    expect(need("faceMenuLabel")("whoIsOn")).toBe("Wie staat erop… 🔑");
  });
});

// --- Per groep (A-invariant 2) -------------------------------------------------------

describe("groupFaceView: Leden en Bewerk groep", () => {
  it("oprichter, schakelaar aan: schakelaar, Gezichten indelen, foto's per lid", () => {
    expect(need("groupFaceView")({ me: ME, group: { createdBy: ME, faceRecognition: true } })).toEqual({
      faceSwitch: true,
      sortFaces: true,
      memberPhotos: true,
    });
  });

  it("oprichter, schakelaar uit: alleen de schakelaar", () => {
    expect(need("groupFaceView")({ me: ME, group: { createdBy: ME, faceRecognition: false } })).toEqual({
      faceSwitch: true,
      sortFaces: false,
      memberPhotos: false,
    });
  });

  it("geen oprichter (ook een admin), schakelaar aan: alleen de foto's per lid", () => {
    expect(need("groupFaceView")({ me: ME, group: { createdBy: "u-other", faceRecognition: true } })).toEqual({
      faceSwitch: false,
      sortFaces: false,
      memberPhotos: true,
    });
  });

  it("geen oprichter, schakelaar uit: niets", () => {
    expect(need("groupFaceView")({ me: ME, group: { createdBy: "u-other", faceRecognition: false } })).toEqual({
      faceSwitch: false,
      sortFaces: false,
      memberPhotos: false,
    });
  });
});

// --- De rij in Profiel (antwoord 6) --------------------------------------------------

describe("consentRow: de rij Gezichtsherkenning in Profiel", () => {
  const on = [{ faceRecognition: false }, { faceRecognition: true }];
  const off = [{ faceRecognition: false }];

  it("een groep met de schakelaar aan, toestemming uit: zichtbaar, Uit", () => {
    expect(need("consentRow")({ myGroups: on, consent: false })).toEqual({ visible: true, value: "Uit" });
  });

  it("geen groep met de schakelaar aan, toestemming aan: zichtbaar, Aan (om hem uit te kunnen zetten)", () => {
    expect(need("consentRow")({ myGroups: off, consent: true })).toEqual({ visible: true, value: "Aan" });
  });

  it("geen groep met de schakelaar aan, toestemming uit: weg", () => {
    expect(need("consentRow")({ myGroups: off, consent: false }).visible).toBe(false);
    expect(need("consentRow")({ myGroups: [], consent: false }).visible).toBe(false);
  });

  it("toestemming laadt nog, een groep heeft de schakelaar aan: zichtbaar, nog zonder stand", () => {
    expect(need("consentRow")({ myGroups: on, consent: undefined })).toEqual({ visible: true, value: null });
  });

  it("niets geladen: weg", () => {
    expect(need("consentRow")({ myGroups: undefined, consent: undefined }).visible).toBe(false);
  });
});

// --- De plek in de getoonde foto (A-invariant 8) ---------------------------------------
//
// Orakel met de hand, uit de EXIF-standen (0x0112), op het vak
// x 0,1-0,4 en y 0,2-0,6 van de ruwe pixels:
//   1 zoals opgeslagen            (x, y)
//   2 gespiegeld                  (1-x, y)
//   3 180°                        (1-x, 1-y)
//   4 180° en gespiegeld          (x, 1-y)
//   5 gespiegeld langs de diagonaal (y, x)
//   6 90° met de klok mee         (1-y, x)
//   7 de andere diagonaal         (1-y, 1-x)
//   8 90° tegen de klok in        (y, 1-x)

const RAW: Box = { x: 0.1, y: 0.2, w: 0.3, h: 0.4 };

describe("displayedBox: de plek in de rechtop gezette foto", () => {
  it.each<[number, Box]>([
    [1, { x: 0.1, y: 0.2, w: 0.3, h: 0.4 }],
    [2, { x: 0.6, y: 0.2, w: 0.3, h: 0.4 }],
    [3, { x: 0.6, y: 0.4, w: 0.3, h: 0.4 }],
    [4, { x: 0.1, y: 0.4, w: 0.3, h: 0.4 }],
    [5, { x: 0.2, y: 0.1, w: 0.4, h: 0.3 }],
    [6, { x: 0.4, y: 0.1, w: 0.4, h: 0.3 }],
    [7, { x: 0.4, y: 0.6, w: 0.4, h: 0.3 }],
    [8, { x: 0.2, y: 0.6, w: 0.4, h: 0.3 }],
  ])("stand %i", (tag, expected) => {
    expectBox(need("displayedBox")(RAW, tag), expected);
  });

  it("geen stand (een HEIC, WP25) of een ongeldige: zoals opgeslagen", () => {
    for (const tag of [undefined, 0, 9, 6.5, Number.NaN]) {
      expectBox(need("displayedBox")(RAW, tag), RAW);
    }
  });

  it("blijft binnen het beeld", () => {
    const edge: Box = { x: 0, y: 0.7, w: 0.25, h: 0.3 };
    for (let tag = 1; tag <= 8; tag++) {
      const b = need("displayedBox")(edge, tag);
      expect(b.x).toBeGreaterThanOrEqual(-1e-9);
      expect(b.y).toBeGreaterThanOrEqual(-1e-9);
      expect(b.x + b.w).toBeLessThanOrEqual(1 + 1e-9);
      expect(b.y + b.h).toBeLessThanOrEqual(1 + 1e-9);
    }
  });
});

describe("faceFrame: het kader in punten, de foto passend in het vak", () => {
  it("rechtop, liggende foto in een vierkant vak: balken boven en onder", () => {
    // 1600 × 1200 in 400 × 400: 400 × 300, 50 vanaf boven.
    expectRect(
      need("faceFrame")({ x: 0.25, y: 0.5, w: 0.25, h: 0.25 }, { exifOrientation: 1, image: { width: 1600, height: 1200 }, frame: { width: 400, height: 400 } }),
      { left: 100, top: 200, width: 100, height: 75 },
    );
  });

  it("een HEIC zonder stand: als rechtop", () => {
    expectRect(
      need("faceFrame")({ x: 0.25, y: 0.5, w: 0.25, h: 0.25 }, { exifOrientation: undefined, image: { width: 1600, height: 1200 }, frame: { width: 400, height: 400 } }),
      { left: 100, top: 200, width: 100, height: 75 },
    );
  });

  it("stand 6: de ruwe pixels liggen, de foto staat; breedte en hoogte wisselen", () => {
    // Rechtop 1200 × 1600 in 400 × 400: 300 × 400, 50 vanaf links.
    // De plek wordt x 0,4 y 0,1 b 0,4 h 0,3 (zie het orakel).
    expectRect(
      need("faceFrame")(RAW, { exifOrientation: 6, image: { width: 1600, height: 1200 }, frame: { width: 400, height: 400 } }),
      { left: 170, top: 40, width: 120, height: 120 },
    );
  });

  it("stand 2 (gespiegeld) in een hoog vak: balken boven en onder, links en rechts omgedraaid", () => {
    // 1000 × 1000 in 300 × 600: 300 × 300, 150 vanaf boven.
    expectRect(
      need("faceFrame")({ x: 0.1, y: 0.1, w: 0.2, h: 0.2 }, { exifOrientation: 2, image: { width: 1000, height: 1000 }, frame: { width: 300, height: 600 } }),
      { left: 210, top: 180, width: 60, height: 60 },
    );
  });
});

// --- Uitsneden (antwoord 3, A-invariant 12) ------------------------------------------

describe("faceCrop: een gezicht in een vierkante uitsnede", () => {
  // De plek in de rechtop gezette foto komt uit het orakel hierboven, niet uit
  // displayedBox.
  const cases: { name: string; box: Box; tag: number | undefined; image: { width: number; height: number }; upright: Box; aspect: number }[] = [
    { name: "rechtop", box: { x: 0.25, y: 0.5, w: 0.25, h: 0.25 }, tag: 1, image: { width: 1600, height: 1200 }, upright: { x: 0.25, y: 0.5, w: 0.25, h: 0.25 }, aspect: 1600 / 1200 },
    { name: "stand 6", box: RAW, tag: 6, image: { width: 1600, height: 1200 }, upright: { x: 0.4, y: 0.1, w: 0.4, h: 0.3 }, aspect: 1200 / 1600 },
    { name: "stand 8, gezicht aan de rand", box: { x: 0.6, y: 0.05, w: 0.1, h: 0.1 }, tag: 8, image: { width: 1600, height: 1200 }, upright: { x: 0.05, y: 0.3, w: 0.1, h: 0.1 }, aspect: 1200 / 1600 },
    { name: "HEIC zonder stand", box: { x: 0.7, y: 0.1, w: 0.2, h: 0.15 }, tag: undefined, image: { width: 1200, height: 1600 }, upright: { x: 0.7, y: 0.1, w: 0.2, h: 0.15 }, aspect: 1200 / 1600 },
  ];
  const SIZE = 120;

  it.each(cases)("$name: het gezicht staat in het midden, helemaal in beeld, en vult minstens de helft", ({ box, tag, image, upright, aspect }) => {
    const img = need("faceCrop")(box, { exifOrientation: tag, image, size: SIZE });
    // De foto houdt zijn vorm (rechtop).
    near(img.width / img.height, aspect);
    const face = {
      left: img.left + upright.x * img.width,
      top: img.top + upright.y * img.height,
      width: upright.w * img.width,
      height: upright.h * img.height,
    };
    expect(face.left + face.width / 2).toBeCloseTo(SIZE / 2, 3);
    expect(face.top + face.height / 2).toBeCloseTo(SIZE / 2, 3);
    expect(face.left).toBeGreaterThanOrEqual(-1e-6);
    expect(face.top).toBeGreaterThanOrEqual(-1e-6);
    expect(face.left + face.width).toBeLessThanOrEqual(SIZE + 1e-6);
    expect(face.top + face.height).toBeLessThanOrEqual(SIZE + 1e-6);
    expect(Math.max(face.width, face.height)).toBeGreaterThanOrEqual(SIZE / 2);
  });
});

describe("cropFormat: klein of groot voor een uitsnede", () => {
  // Klein heeft een langste zijde van hooguit 512 (WP25).
  it("een groot gezicht: klein", () => {
    expect(need("cropFormat")({ x: 0.2, y: 0.2, w: 0.5, h: 0.5 }, 120)).toBe("klein");
  });

  it("een klein gezicht op een groepsfoto: groot", () => {
    expect(need("cropFormat")({ x: 0.5, y: 0.5, w: 0.05, h: 0.06 }, 120)).toBe("groot");
  });

  it("de grens: de grootste zijde van het gezicht in klein telt", () => {
    expect(need("cropFormat")({ x: 0, y: 0, w: 0.1, h: 0.25 }, 120)).toBe("klein"); // 128 px
    expect(need("cropFormat")({ x: 0, y: 0, w: 0.2, h: 0.1 }, 120)).toBe("groot"); // 102 px
  });
});

// --- "Op deze foto" (A-invariant 3) ----------------------------------------------------

describe("peopleLine: de namen onder de foto", () => {
  const face = (x: number, userId: string | null) => ({ box: { x, y: 0.3, w: 0.1, h: 0.1 }, userId });
  const people = [
    { _id: "u-roos", name: "Roos" },
    { _id: ME, name: "Mijn naam" },
    { _id: "u-pim", name: "Pim" },
    { _id: "u-noname" },
    { _id: "u-zeger", name: "Zeger" },
    { _id: "u-anouk", name: "Anouk" },
    { _id: "u-blank", name: "   " },
  ];
  const faces = [face(0.6, "u-roos"), face(0.3, null), face(0.8, ME), face(0.1, "u-pim"), face(0.45, "u-unseen")];

  const labels = (exifOrientation: number | undefined) =>
    need("peopleLine")({ me: ME, people, faces, exifOrientation }).map((p) => p.label);

  it("Jij vooraan, dan van links naar rechts, dan wie niet in beeld is op naam, zonder naam onderaan", () => {
    expect(labels(1)).toEqual(["Jij", "Pim", "Roos", "Anouk", "Zeger", "Naam onbekend", "Naam onbekend"]);
  });

  it("links en rechts zoals je de foto ziet: bij 180° omgekeerd", () => {
    expect(labels(3)).toEqual(["Jij", "Roos", "Pim", "Anouk", "Zeger", "Naam onbekend", "Naam onbekend"]);
  });

  it("een gezicht zonder lid, of van iemand die niet in people staat, geeft geen naam", () => {
    const line = need("peopleLine")({ me: ME, people, faces, exifOrientation: 1 });
    expect(line.map((p) => p.userId)).not.toContain("u-unseen");
    expect(line.map((p) => p.userId)).not.toContain(null);
    expect(line).toHaveLength(people.length);
  });

  it("elk item verwijst naar de persoon", () => {
    const line = need("peopleLine")({ me: ME, people, faces, exifOrientation: 1 });
    expect(line[0]).toEqual({ userId: ME, label: "Jij" });
    expect(line[1]).toEqual({ userId: "u-pim", label: "Pim" });
  });

  it("niemand: leeg (dan geen regel)", () => {
    expect(need("peopleLine")({ me: ME, people: [], faces: [face(0.2, null)], exifOrientation: 1 })).toEqual([]);
  });
});

// --- Weigeringen (A-invariant 9) -------------------------------------------------------

describe("faceRefusal: de melding bij een weigering", () => {
  const refused = (code: string) => new ConvexError({ code });
  const text = (r: { title: string; message: string }) => `${r.title} ${r.message}`;
  const self = { action: "assign", by: "self", withFace: true, name: null } as const;
  const founder = { action: "assign", by: "founder", withFace: false, name: "Roos" } as const;

  it("NO_CONSENT: naar het toestemmingsscherm", () => {
    expect(need("faceRefusal")(refused("NO_CONSENT"), self).toConsent).toBe(true);
  });

  it("andere codes leiden niet naar het toestemmingsscherm", () => {
    for (const code of ["MEMBER_DECIDED", "NOT_MEMBER", "CONSENT_WIPING", "NOT_ALLOWED"]) {
      expect(need("faceRefusal")(refused(code), self).toConsent).toBe(false);
    }
  });

  it("MEMBER_DECIDED bij de oprichter noemt het lid", () => {
    expect(text(need("faceRefusal")(refused("MEMBER_DECIDED"), founder))).toContain("Roos");
  });

  it("MEMBER_DECIDED bij jezelf met een gezicht: over het gezicht, zonder naam, en anders dan bij de oprichter", () => {
    const mine = need("faceRefusal")(refused("MEMBER_DECIDED"), self);
    expect(text(mine)).toMatch(/gezicht/i);
    // G3: de weg zonder gezicht heet "zonder smoeltje".
    expect(text(mine)).toMatch(/zonder smoeltje/);
    expect(text(mine)).not.toContain("Roos");
    expect(text(mine)).not.toEqual(text(need("faceRefusal")(refused("MEMBER_DECIDED"), founder)));
  });

  it("CONSENT_WIPING: een eigen melding, niet de algemene", () => {
    const wiping = need("faceRefusal")(refused("CONSENT_WIPING"), { action: "setConsent", by: "self", withFace: false, name: null });
    const general = need("faceRefusal")(new Error("x"), { action: "setConsent", by: "self", withFace: false, name: null });
    expect(text(wiping)).not.toEqual(text(general));
  });

  it("NOT_ALLOWED: alleen de oprichter", () => {
    const r = need("faceRefusal")(refused("NOT_ALLOWED"), { action: "assignCluster", by: "founder", withFace: false, name: "Roos" });
    expect(text(r)).toMatch(/oprichter/);
  });

  it("NOT_MEMBER en een onbekende code: een melding, en de onbekende is de algemene", () => {
    const notMember = need("faceRefusal")(refused("NOT_MEMBER"), self);
    expect(notMember.title.length).toBeGreaterThan(0);
    expect(text(need("faceRefusal")(refused("PHOTO_LIMIT_REACHED"), self))).toEqual(text(need("faceRefusal")(new Error("y"), self)));
  });

  it("nooit de tekst van de fout zelf", () => {
    const r = need("faceRefusal")(new Error("Server Error: geheim-123"), self);
    expect(r.title.length).toBeGreaterThan(0);
    expect(text(r)).not.toContain("geheim-123");
    expect(text(r)).not.toContain("Server Error");
  });
});

// --- De bewerkstand "Wie staat erop?" (G2, A-invarianten 5-7) --------------------------
//
// Eén foto, verzonnen. De groep van de oprichter: ik, Roos, Pim, Daan, Eva,
// Koen (geen toestemming), Gijs en een lid zonder naam. Iris en Joost staan op
// de foto via een andere groep. Van links naar rechts: Roos, ik, Pim, een vrij
// gezicht, Iris. Zonder smoeltje: Daan, Joost en het lid zonder naam.

const box = (x: number) => ({ x, y: 0.3, w: 0.1, h: 0.1 });
const EDIT_FACES = [
  { _id: "f1", box: box(0.7), userId: null },
  { _id: "f2", box: box(0.1), userId: "u-roos" },
  { _id: "f3", box: box(0.4), userId: ME },
  { _id: "f4", box: box(0.55), userId: "u-pim" },
  { _id: "f5", box: box(0.85), userId: "u-iris" },
];
const EDIT_PEOPLE = [
  { _id: ME, name: "Mijn naam" },
  { _id: "u-roos", name: "Roos" },
  { _id: "u-pim", name: "Pim" },
  { _id: "u-iris", name: "Iris" },
  { _id: "u-daan", name: "Daan" },
  { _id: "u-nameless" },
  { _id: "u-joost", name: "Joost" },
];
const GROUP_MEMBERS = [
  { _id: ME, name: "Mijn naam" },
  { _id: "u-roos", name: "Roos" },
  { _id: "u-pim", name: "Pim" },
  { _id: "u-daan", name: "Daan" },
  { _id: "u-eva", name: "Eva" },
  { _id: "u-koen", name: "Koen" },
  { _id: "u-gijs", name: "Gijs" },
  { _id: "u-nameless" },
];
const MEMBER_IDS = GROUP_MEMBERS.map((m) => m._id);
const CONSENTING = MEMBER_IDS.filter((id) => id !== "u-koen");

describe("editMode: Klaar of één handeling", () => {
  it("de oprichter: Klaar sluit, een handeling niet; de sleutel in de kop", () => {
    expect(need("editMode")("founder")).toEqual({ done: true, closeAfterAction: false, key: true });
  });

  it("een gewoon lid: geen Klaar, één handeling sluit de stand, geen sleutel", () => {
    expect(need("editMode")("member")).toEqual({ done: false, closeAfterAction: true, key: false });
  });
});

describe("editFaces: labels en wat een tik op een kader doet", () => {
  const edit = (role: "founder" | "member", exifOrientation: number | undefined = 1) =>
    need("editFaces")({ role, me: ME, faces: EDIT_FACES, people: EDIT_PEOPLE, members: MEMBER_IDS, exifOrientation });
  const shape = (rows: ReturnType<typeof edit>) =>
    rows.map(({ faceId, label, remove, tap, dimmed }) => ({ faceId, label, remove, tap, dimmed }));

  it("de oprichter: elk kader van zijn groep opent Wie is dit?; ✕ bij elke naam uit zijn groep; buiten zijn groep gedimd", () => {
    expect(shape(edit("founder"))).toEqual([
      { faceId: "f2", label: "Roos", remove: true, tap: "whoIsThis", dimmed: false },
      { faceId: "f3", label: "Jij", remove: true, tap: "whoIsThis", dimmed: false },
      { faceId: "f4", label: "Pim", remove: true, tap: "whoIsThis", dimmed: false },
      { faceId: "f1", label: "?", remove: false, tap: "whoIsThis", dimmed: false },
      { faceId: "f5", label: "Iris", remove: false, tap: null, dimmed: true },
    ]);
  });

  it("een gewoon lid: een vrij kader maakt het Jij; ✕ alleen bij Jij; kaders van anderen gedimd en niet te kiezen (besluit 18)", () => {
    expect(shape(edit("member"))).toEqual([
      { faceId: "f2", label: "Roos", remove: false, tap: null, dimmed: true },
      { faceId: "f3", label: "Jij", remove: true, tap: null, dimmed: false },
      { faceId: "f4", label: "Pim", remove: false, tap: null, dimmed: true },
      { faceId: "f1", label: "?", remove: false, tap: "assignMe", dimmed: false },
      { faceId: "f5", label: "Iris", remove: false, tap: null, dimmed: true },
    ]);
  });

  it("VoiceOver: een kader van een ander dat niet te kiezen is, zegt dat", () => {
    const byFace = new Map(edit("member").map((r) => [r.faceId, r.a11y]));
    expect(byFace.get("f2")).toBe("Roos, niet te kiezen");
    expect(byFace.get("f5")).toBe("Iris, niet te kiezen");
    const founder = new Map(edit("founder").map((r) => [r.faceId, r.a11y]));
    expect(founder.get("f5")).toBe("Iris, niet te kiezen");
    expect(founder.get("f2")).not.toMatch(/niet te kiezen/);
  });

  it("een vrij kader noemt geen naam, ook niet voor VoiceOver", () => {
    for (const role of ["founder", "member"] as const) {
      const free = edit(role).find((r) => r.faceId === "f1")!;
      for (const p of EDIT_PEOPLE) if (p.name) expect(free.a11y).not.toContain(p.name);
    }
  });

  it("leesvolgorde zoals de foto getoond wordt (gespiegeld)", () => {
    expect(edit("member", 2).map((r) => r.faceId)).toEqual(["f5", "f1", "f4", "f3", "f2"]);
  });

  it("zonder naam: Naam onbekend", () => {
    const rows = need("editFaces")({
      role: "member",
      me: ME,
      faces: [{ _id: "f9", box: box(0.2), userId: "u-nameless" }],
      people: [{ _id: "u-nameless" }],
      members: MEMBER_IDS,
      exifOrientation: 1,
    });
    expect(rows[0]).toMatchObject({ label: "Naam onbekend", a11y: "Naam onbekend, niet te kiezen" });
  });
});

describe("whoIsThis: de lijst Wie is dit? (oprichter)", () => {
  const who = (faceUserId: string | null, consenting: readonly string[] = CONSENTING, people = EDIT_PEOPLE, faces = EDIT_FACES) =>
    need("whoIsThis")({ me: ME, faceUserId, members: GROUP_MEMBERS, consenting, people, faces });

  it("op een gezicht met een naam: die persoon bovenaan; dan vrij, dan al op deze foto, dan geen toestemming", () => {
    expect(who("u-pim")).toEqual({
      current: { userId: "u-pim", label: "Pim" },
      rows: [
        { userId: "u-eva", label: "Eva", note: null, enabled: true },
        { userId: "u-gijs", label: "Gijs", note: null, enabled: true },
        { userId: ME, label: "Jij", note: "al op deze foto", enabled: true },
        { userId: "u-daan", label: "Daan", note: "al op deze foto", enabled: true },
        { userId: "u-roos", label: "Roos", note: "al op deze foto", enabled: true },
        { userId: "u-nameless", label: "Naam onbekend", note: "al op deze foto", enabled: true },
        { userId: "u-koen", label: "Koen", note: "geen toestemming", enabled: false },
      ],
    });
  });

  it("op een vrij gezicht: niemand bovenaan, en de persoon van een ander gezicht staat bij al op deze foto", () => {
    const list = who(null);
    expect(list.current).toBeNull();
    expect(list.rows.find((r) => r.userId === "u-pim")).toEqual({ userId: "u-pim", label: "Pim", note: "al op deze foto", enabled: true });
  });

  it("alleen leden van de groep: wie via een andere groep op de foto staat, komt niet in de lijst", () => {
    const ids = who(null).rows.map((r) => r.userId);
    expect(ids).not.toContain("u-iris");
    expect(ids).not.toContain("u-joost");
  });

  it("Jij vooraan bij wie vrij is; zonder eigen toestemming grijs", () => {
    const facesWithoutMe = EDIT_FACES.filter((f) => f.userId !== ME);
    const peopleWithoutMe = EDIT_PEOPLE.filter((p) => p._id !== ME);
    expect(who(null, CONSENTING, peopleWithoutMe, facesWithoutMe).rows[0]).toEqual({ userId: ME, label: "Jij", note: null, enabled: true });
    const noOwnConsent = who(null, CONSENTING.filter((id) => id !== ME), peopleWithoutMe, facesWithoutMe);
    expect(noOwnConsent.rows.find((r) => r.userId === ME)).toEqual({ userId: ME, label: "Jij", note: "geen toestemming", enabled: false });
  });
});

describe("chooseWho: de aanroepen na een keuze in Wie is dit?", () => {
  it("vrij gezicht: toewijzen met dat gezicht", () => {
    expect(need("chooseWho")({ faceId: "f1", current: null, chosen: "u-eva" })).toEqual([
      { call: "assign", userId: "u-eva", faceId: "f1" },
    ]);
  });

  it("gezicht met een naam: eerst die persoon eraf, dan de keuze erop (besluit 18, D2)", () => {
    expect(need("chooseWho")({ faceId: "f4", current: "u-pim", chosen: "u-eva" })).toEqual([
      { call: "unassign", userId: "u-pim" },
      { call: "assign", userId: "u-eva", faceId: "f4" },
    ]);
  });

  it("dezelfde persoon nog eens: niets", () => {
    expect(need("chooseWho")({ faceId: "f4", current: "u-pim", chosen: "u-pim" })).toEqual([]);
  });

  it("✕ bovenaan: alleen weghalen", () => {
    expect(need("chooseWho")({ faceId: "f4", current: "u-pim", chosen: null })).toEqual([{ call: "unassign", userId: "u-pim" }]);
    expect(need("chooseWho")({ faceId: "f1", current: null, chosen: null })).toEqual([]);
  });
});

describe("noFaceRow: Zonder smoeltje onder de foto", () => {
  const row = (role: "founder" | "member", people = EDIT_PEOPLE, faces = EDIT_FACES) =>
    need("noFaceRow")({ role, me: ME, people, faces, members: MEMBER_IDS });

  it("de oprichter: wie zonder kader op de foto staat, op naam, zonder naam onderaan; ✕ alleen bij leden van zijn groep; + Lid", () => {
    expect(row("founder")).toEqual({
      chips: [
        { userId: "u-daan", label: "Daan", remove: true },
        { userId: "u-joost", label: "Joost", remove: false },
        { userId: "u-nameless", label: "Naam onbekend", remove: true },
      ],
      add: "+ Lid",
    });
  });

  it("een gewoon lid dat op een kader staat: geen ✕ bij anderen, geen + Ik", () => {
    expect(row("member")).toEqual({
      chips: [
        { userId: "u-daan", label: "Daan", remove: false },
        { userId: "u-joost", label: "Joost", remove: false },
        { userId: "u-nameless", label: "Naam onbekend", remove: false },
      ],
      add: null,
    });
  });

  it("een gewoon lid zonder smoeltje: Jij vooraan met ✕, geen + Ik", () => {
    const faces = EDIT_FACES.filter((f) => f.userId !== ME);
    const r = row("member", EDIT_PEOPLE, faces);
    expect(r.chips[0]).toEqual({ userId: ME, label: "Jij", remove: true });
    expect(r.add).toBeNull();
  });

  it("een gewoon lid dat niet op de foto staat: + Ik", () => {
    const r = row("member", EDIT_PEOPLE.filter((p) => p._id !== ME), EDIT_FACES.filter((f) => f.userId !== ME));
    expect(r.add).toBe("+ Ik");
    expect(r.chips.map((c) => c.userId)).not.toContain(ME);
  });
});

describe("noFaceChoices en noFaceSave: + Lid met vinkjes (oprichter)", () => {
  it("de leden van de groep die niet op een kader staan; wie zonder smoeltje op de foto staat, aangevinkt; zonder toestemming grijs en onderaan", () => {
    expect(
      need("noFaceChoices")({ me: ME, members: GROUP_MEMBERS, consenting: CONSENTING, people: EDIT_PEOPLE, faces: EDIT_FACES }),
    ).toEqual([
      { userId: "u-daan", label: "Daan", checked: true, enabled: true, note: null },
      { userId: "u-eva", label: "Eva", checked: false, enabled: true, note: null },
      { userId: "u-gijs", label: "Gijs", checked: false, enabled: true, note: null },
      { userId: "u-nameless", label: "Naam onbekend", checked: true, enabled: true, note: null },
      { userId: "u-koen", label: "Koen", checked: false, enabled: false, note: "geen toestemming" },
    ]);
  });

  it("Jij vooraan als je niet op een kader staat", () => {
    const rows = need("noFaceChoices")({
      me: ME,
      members: GROUP_MEMBERS,
      consenting: CONSENTING,
      people: EDIT_PEOPLE.filter((p) => p._id !== ME),
      faces: EDIT_FACES.filter((f) => f.userId !== ME),
    });
    expect(rows[0]).toEqual({ userId: ME, label: "Jij", checked: false, enabled: true, note: null });
  });

  it("Opslaan: wie erbij kwam toewijzen, wie uitgevinkt werd weghalen; niets veranderd: niets", () => {
    expect(need("noFaceSave")(["u-daan", "u-nameless"], ["u-nameless", "u-eva", "u-gijs"])).toEqual({
      assign: ["u-eva", "u-gijs"],
      unassign: ["u-daan"],
    });
    expect(need("noFaceSave")(["u-daan"], ["u-daan"])).toEqual({ assign: [], unassign: [] });
  });
});

describe("noFaceText: de zinnen van G3", () => {
  it("jijzelf en een ander", () => {
    expect(need("noFaceText")(null)).toBe("Ik sta erop, maar zonder smoeltje");
    expect(need("noFaceText")("Roos")).toBe("Roos staat erop, maar zonder smoeltje");
  });
});

// --- Gezichten indelen (G1, A-invariant 12) ----------------------------------------------

describe("clusterCountText: het aantal groepjes op de rij in Leden", () => {
  it("het getal, 99+ bij meer, en geen getal bij 0", () => {
    expect(need("clusterCountText")({ count: 4, more: false })).toBe("4");
    expect(need("clusterCountText")({ count: 99, more: true })).toBe("99+");
    expect(need("clusterCountText")({ count: 0, more: false })).toBeNull();
  });
});
