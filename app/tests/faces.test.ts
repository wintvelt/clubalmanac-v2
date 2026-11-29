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

describe("faceMenuItems: de gezichtsacties onder Acties", () => {
  const base = { on: true, me: ME, people: [], founderGroupId: null, isVideo: false };

  it("de foto doet niet mee: geen", () => {
    expect(need("faceMenuItems")({ ...base, on: false, people: [{ _id: ME }], founderGroupId: "g-mine-on" })).toEqual([]);
  });

  it("onPhoto laadt nog: geen, zodat niet eerst het verkeerde item staat", () => {
    expect(need("faceMenuItems")({ ...base, people: undefined })).toEqual([]);
  });

  it("de caller staat er niet op (ook zonder toestemming): Dit ben ik…", () => {
    expect(need("faceMenuItems")({ ...base, people: [{ _id: "u-other" }] })).toEqual(["thisIsMe"]);
  });

  it("de caller staat erop: Ik sta hier niet op", () => {
    expect(need("faceMenuItems")({ ...base, people: [{ _id: "u-other" }, { _id: ME }] })).toEqual(["notOnIt"]);
  });

  it("oprichter: daarna Wie staat erop…", () => {
    expect(need("faceMenuItems")({ ...base, founderGroupId: "g-mine-on" })).toEqual(["thisIsMe", "whoIsOn"]);
    expect(need("faceMenuItems")({ ...base, people: [{ _id: ME }], founderGroupId: "g-mine-on" })).toEqual([
      "notOnIt",
      "whoIsOn",
    ]);
  });

  it("een filmpje: geen (C8)", () => {
    expect(need("faceMenuItems")({ ...base, isVideo: true, founderGroupId: "g-mine-on" })).toEqual([]);
  });

  it("de teksten", () => {
    expect(need("faceMenuLabel")("thisIsMe")).toBe("Dit ben ik…");
    expect(need("faceMenuLabel")("notOnIt")).toBe("Ik sta hier niet op");
    expect(need("faceMenuLabel")("whoIsOn")).toBe("Wie staat erop…");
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

// --- Kiezen in de stap (A-invarianten 5, 7, 8) -----------------------------------------

describe("faceChoices: welk gezicht te kiezen is", () => {
  const faces = [
    { _id: "f1", box: { x: 0.7, y: 0.3, w: 0.1, h: 0.1 }, userId: null },
    { _id: "f2", box: { x: 0.1, y: 0.3, w: 0.1, h: 0.1 }, userId: "u-roos" },
    { _id: "f3", box: { x: 0.4, y: 0.3, w: 0.1, h: 0.1 }, userId: "u-pim" },
  ];

  it("onbekend: te kiezen; van het doel: huidig; van een ander: niet te kiezen; van links naar rechts", () => {
    expect(need("faceChoices")({ faces, target: "u-pim", exifOrientation: 1 })).toEqual([
      { faceId: "f2", state: "taken" },
      { faceId: "f3", state: "current" },
      { faceId: "f1", state: "pick" },
    ]);
  });

  it("de leesvolgorde volgt de getoonde foto (gespiegeld)", () => {
    expect(need("faceChoices")({ faces, target: ME, exifOrientation: 2 }).map((c) => c.faceId)).toEqual(["f1", "f3", "f2"]);
  });

  it("voor de caller zelf: elk gezicht van een ander is niet te kiezen", () => {
    expect(need("faceChoices")({ faces, target: ME, exifOrientation: 1 }).map((c) => c.state)).toEqual(["taken", "taken", "pick"]);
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

// --- Kaarten bij Gezichten indelen (A-invariant 12) ------------------------------------

describe("clusterCard: een kaart per groepje", () => {
  const f = (id: string, photoId: string) => ({ _id: id, photoId, box: { x: 0.1, y: 0.1, w: 0.1, h: 0.1 } });
  const cluster = {
    clusterId: "c1",
    faces: [f("f1", "p1"), f("f2", "p1"), f("f3", "p2"), f("f4", "p3"), f("f5", "p4")],
  };

  it("het aantal verschillende foto's", () => {
    expect(need("clusterCard")(cluster, 3).photos).toBe(4);
  });

  it("hooguit max gezichten, elk van een andere foto, in de volgorde van de backend", () => {
    expect(need("clusterCard")(cluster, 3).sample.map((x) => x._id)).toEqual(["f1", "f3", "f4"]);
  });

  it("minder foto's dan max: zoveel gezichten als foto's", () => {
    const two = { clusterId: "c2", faces: [f("f1", "p1"), f("f2", "p1"), f("f3", "p2")] };
    expect(need("clusterCard")(two, 3)).toEqual({ photos: 2, sample: [two.faces[0], two.faces[2]] });
  });
});
