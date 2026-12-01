import { describe, expect, it } from "vitest";

// WP57 invariant 4: wie op Acties tikt voordat de gezichtsactie vaststaat,
// krijgt nooit een menu zonder die actie, en hoeft nooit twee keer te tikken.
// Spec: docs/work-packages/WP57-gezichten-app-na-wp56.md §Spec-criticus
// aanvullingen (A6, A7, testcontract). Het menu zelf en "bezig" in de knop
// toetst de gate. Id's zijn verzonnen.

// Elke test faalt op zijn eigen expect zolang een functie ontbreekt
// (afspraak WP41c). Het contract staat hier, zodat de typecheck niet afhangt
// van de vorm die B kiest.
type FaceMenuItem = "thisIsMe" | "whoIsOn";
type MyGroup = { _id: string; faceRecognition?: boolean; createdBy: string };

type Contract = {
  faceMenuNow(input: {
    isVideo: boolean;
    readOnly: boolean;
    me: string;
    routeGroupId: string | null;
    photoGroups: readonly { groupId: string }[] | undefined;
    myGroups: readonly MyGroup[] | undefined;
    people: readonly { _id: string }[] | undefined;
    consent: boolean | undefined;
  }): FaceMenuItem[] | null;
  actionsMenu(input: {
    waiting: string | null;
    tap: boolean;
    photoId: string | undefined;
    items: FaceMenuItem[] | null;
    inView: boolean;
  }): { waiting: string | null; open: FaceMenuItem[] | null };
};

const LIB_PATH = "../src/lib/faces";
const lib = (await import(/* @vite-ignore */ LIB_PATH).catch(() => ({}))) as Partial<Contract>;

function need<K extends keyof Contract>(name: K): Contract[K] {
  expect(lib[name], `${String(name)} ontbreekt in src/lib/faces.ts`).toBeDefined();
  return lib[name] as Contract[K];
}

const ME = "u-me";
const OTHER = "u-other";
const ON_MINE: MyGroup = { _id: "g-mine-on", faceRecognition: true, createdBy: ME };
const ON_THEIRS: MyGroup = { _id: "g-theirs-on", faceRecognition: true, createdBy: OTHER };
const OFF: MyGroup = { _id: "g-off", faceRecognition: false, createdBy: OTHER };

// Een gewoon lid bij een foto die meedoet, met alles geladen.
const member = {
  isVideo: false,
  readOnly: false,
  me: ME,
  routeGroupId: null,
  photoGroups: [{ groupId: ON_THEIRS._id }],
  myGroups: [ON_THEIRS, OFF],
  people: [{ _id: OTHER }],
  consent: true,
};

// --- Vast of niet (A6) --------------------------------------------------------------------

describe("faceMenuNow: meteen vast", () => {
  it("een filmpje: geen gezichtsactie, ook als er nog niets geladen is", () => {
    expect(
      need("faceMenuNow")({
        ...member,
        isVideo: true,
        photoGroups: undefined,
        myGroups: undefined,
        people: undefined,
        consent: undefined,
      }),
    ).toEqual([]);
  });

  it("op het web: geen gezichtsactie, ook als er nog niets geladen is", () => {
    expect(
      need("faceMenuNow")({
        ...member,
        readOnly: true,
        photoGroups: undefined,
        myGroups: undefined,
        people: undefined,
        consent: undefined,
      }),
    ).toEqual([]);
  });

  it("geen eigen groep met de schakelaar aan: geen gezichtsactie, zonder te wachten op de groepen van de foto", () => {
    expect(
      need("faceMenuNow")({ ...member, myGroups: [OFF], photoGroups: undefined, people: undefined, consent: undefined }),
    ).toEqual([]);
    expect(
      need("faceMenuNow")({ ...member, myGroups: [], photoGroups: undefined, people: undefined, consent: undefined }),
    ).toEqual([]);
  });
});

describe("faceMenuNow: nog niet vast (null)", () => {
  it("de eigen groepen laden nog", () => {
    expect(need("faceMenuNow")({ ...member, myGroups: undefined })).toBeNull();
  });

  it("een eigen groep heeft de schakelaar aan, en de groepen van de foto laden nog", () => {
    expect(need("faceMenuNow")({ ...member, photoGroups: undefined })).toBeNull();
  });

  it("de foto doet mee, en onPhoto laadt nog", () => {
    expect(need("faceMenuNow")({ ...member, people: undefined })).toBeNull();
  });

  it("de foto doet mee, een gewoon lid, en myConsent laadt nog", () => {
    expect(need("faceMenuNow")({ ...member, consent: undefined })).toBeNull();
  });
});

describe("faceMenuNow: vast na het laden", () => {
  it("de foto doet niet mee (geen groep van de foto met de schakelaar aan): geen gezichtsactie", () => {
    expect(
      need("faceMenuNow")({ ...member, photoGroups: [{ groupId: OFF._id }], people: undefined, consent: undefined }),
    ).toEqual([]);
  });

  it("een gewoon lid: Dit ben ik…, met en zonder toestemming", () => {
    expect(need("faceMenuNow")({ ...member, consent: true })).toEqual(["thisIsMe"]);
    expect(need("faceMenuNow")({ ...member, consent: false })).toEqual(["thisIsMe"]);
  });

  it("de oprichter: Wie staat erop…, zonder te wachten op myConsent", () => {
    expect(
      need("faceMenuNow")({
        ...member,
        routeGroupId: ON_MINE._id,
        photoGroups: [{ groupId: ON_MINE._id }],
        myGroups: [ON_MINE],
        consent: undefined,
      }),
    ).toEqual(["whoIsOn"]);
  });

  it("de oprichter van een andere groep van de foto: ook Wie staat erop…", () => {
    expect(
      need("faceMenuNow")({
        ...member,
        routeGroupId: ON_THEIRS._id,
        photoGroups: [{ groupId: ON_THEIRS._id }, { groupId: ON_MINE._id }],
        myGroups: [ON_THEIRS, ON_MINE],
      }),
    ).toEqual(["whoIsOn"]);
  });
});

// --- Wachten op Acties (A7) ---------------------------------------------------------------

describe("actionsMenu: een tik op Acties", () => {
  it("de gezichtsactie staat vast: het menu meteen, met de gezichtsactie", () => {
    expect(
      need("actionsMenu")({ waiting: null, tap: true, photoId: "p1", items: ["whoIsOn"], inView: true }),
    ).toEqual({ waiting: null, open: ["whoIsOn"] });
  });

  it("vast zonder gezichtsactie: het menu meteen, zoals nu", () => {
    expect(need("actionsMenu")({ waiting: null, tap: true, photoId: "p1", items: [], inView: true })).toEqual({
      waiting: null,
      open: [],
    });
  });

  it("nog niet vast: geen menu, wachten op deze foto", () => {
    expect(need("actionsMenu")({ waiting: null, tap: true, photoId: "p1", items: null, inView: true })).toEqual({
      waiting: "p1",
      open: null,
    });
  });

  it("een tweede tik tijdens het wachten: nog steeds geen menu, nog steeds wachten", () => {
    expect(need("actionsMenu")({ waiting: "p1", tap: true, photoId: "p1", items: null, inView: true })).toEqual({
      waiting: "p1",
      open: null,
    });
  });

  it("nog geen foto: niets", () => {
    expect(need("actionsMenu")({ waiting: null, tap: true, photoId: undefined, items: null, inView: true })).toEqual({
      waiting: null,
      open: null,
    });
  });
});

describe("actionsMenu: een nieuwe stand terwijl er gewacht wordt", () => {
  it("de gezichtsactie staat nu vast: het menu één keer, met de gezichtsactie", () => {
    const run = need("actionsMenu");
    const first = run({ waiting: "p1", tap: false, photoId: "p1", items: ["thisIsMe"], inView: true });
    expect(first).toEqual({ waiting: null, open: ["thisIsMe"] });
    // De volgende stand opent niet nog eens.
    expect(run({ waiting: first.waiting, tap: false, photoId: "p1", items: ["thisIsMe"], inView: true })).toEqual({
      waiting: null,
      open: null,
    });
  });

  it("vast zonder gezichtsactie: het menu één keer, zoals nu", () => {
    expect(need("actionsMenu")({ waiting: "p1", tap: false, photoId: "p1", items: [], inView: true })).toEqual({
      waiting: null,
      open: [],
    });
  });

  it("nog steeds niet vast: blijven wachten", () => {
    expect(need("actionsMenu")({ waiting: "p1", tap: false, photoId: "p1", items: null, inView: true })).toEqual({
      waiting: "p1",
      open: null,
    });
  });

  it("een andere foto in beeld: het wachten vervalt, ook als die foto al vaststaat", () => {
    expect(
      need("actionsMenu")({ waiting: "p1", tap: false, photoId: "p2", items: ["thisIsMe"], inView: true }),
    ).toEqual({ waiting: null, open: null });
  });

  it("het scherm uit beeld of de app op de achtergrond: het wachten vervalt", () => {
    expect(
      need("actionsMenu")({ waiting: "p1", tap: false, photoId: "p1", items: ["thisIsMe"], inView: false }),
    ).toEqual({ waiting: null, open: null });
    expect(need("actionsMenu")({ waiting: "p1", tap: false, photoId: "p1", items: null, inView: false })).toEqual({
      waiting: null,
      open: null,
    });
  });

  it("niemand wacht: geen menu", () => {
    expect(need("actionsMenu")({ waiting: null, tap: false, photoId: "p1", items: ["whoIsOn"], inView: true })).toEqual({
      waiting: null,
      open: null,
    });
  });
});
