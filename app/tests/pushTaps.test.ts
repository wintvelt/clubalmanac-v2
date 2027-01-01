import { describe, expect, it } from "vitest";
import { DEFAULT_TAP, TAP_KEEP_MS } from "../src/lib/pushTap";
import { createTapFlow, createTaps, TAPS_KEPT } from "../src/lib/pushTaps";

// WP60 fix-cyclus 1, punt 4, 6, 11 en 15: welke tik er wacht, welke al klaar
// zijn, en wanneer er één opent. `restart()` is een nieuwe start op dezelfde
// opslag: Android kan de tik die de app ooit opende, dan nog eens geven.

const NOW = Date.UTC(2027, 0, 5, 19, 0);
const ANNA = "user_anna";
const VALID_KEY = /^clubalmanac\.push\.[\w.-]+$/;

const response = (identifier: string, id = identifier) => ({
  actionIdentifier: DEFAULT_TAP,
  notification: { date: NOW - 60_000, request: { identifier, content: { data: { kind: "film", groupId: "g1", id } } } },
});
const pathOf = (id: string) => `/groep/g1/film/${id}`;

function world() {
  const data = new Map<string, string>();
  const w = { data, now: NOW, owner: ANNA as string | null, failDeletes: false, failReads: false, failWrites: false };
  const store = {
    async getItem(key: string) {
      expect(key).toMatch(VALID_KEY);
      if (w.failReads) throw new Error("lezen mislukt");
      return data.get(key) ?? null;
    },
    async setItem(key: string, value: string) {
      expect(key).toMatch(VALID_KEY);
      if (w.failWrites) throw new Error("schrijven mislukt");
      if (Buffer.byteLength(value, "utf8") > 2048) throw new Error("te groot");
      data.set(key, value);
    },
    async deleteItem(key: string) {
      if (w.failDeletes) throw new Error("wissen mislukt");
      data.delete(key);
    },
  };
  return { w, restart: () => createTaps({ store, owner: async () => w.owner, now: () => w.now }) };
}

describe("createTaps: wat er wacht", () => {
  it("bewaart de tik met zijn account, ook over een herstart", async () => {
    const { restart } = world();
    const taps = restart();
    await taps.receive(response("m1"));
    expect(taps.current()).toMatchObject({ path: pathOf("m1"), at: NOW, userId: ANNA });
    const next = restart();
    await next.loaded();
    expect(next.current()).toEqual(taps.current());
  });

  it("dezelfde tik langs twee wegen is er één", async () => {
    const { w, restart } = world();
    const taps = restart();
    await taps.receive(response("m1"));
    const first = taps.current();
    w.now += 1_000;
    await taps.receive(response("m1"));
    expect(taps.current()).toBe(first);
  });

  it("zonder account vervalt hij", async () => {
    const { w, restart } = world();
    w.owner = null;
    const taps = restart();
    await taps.receive(response("m1"));
    expect(taps.current()).toBeNull();
  });

  it("vertelt het scherm dat er iets veranderde", async () => {
    const { restart } = world();
    const taps = restart();
    let changes = 0;
    const stop = taps.onChange(() => changes++);
    await taps.receive(response("m1"));
    expect(changes).toBe(1);
    stop();
    await taps.forget();
    expect(changes).toBe(1);
  });

  it("een onleesbare opslag houdt een nieuwe tik niet tegen", async () => {
    const { w, restart } = world();
    w.failReads = true;
    const taps = restart();
    await taps.receive(response("m1"));
    expect(taps.current()?.path).toBe(pathOf("m1"));
  });
});

describe("createTaps: wat klaar is, komt niet terug", () => {
  it("een oude tik, na een andere en een herstart", async () => {
    const { restart } = world();
    const taps = restart();
    for (const id of ["m1", "m2", "m3"]) {
      await taps.receive(response(id));
      await taps.finish(taps.current()!);
    }
    for (const id of ["m1", "m2", "m3"]) {
      const next = restart();
      await next.receive(response(id));
      expect(next.current()).toBeNull();
    }
  });

  it("een tik die door een nieuwere is vervangen", async () => {
    const { restart } = world();
    const taps = restart();
    await taps.receive(response("m1"));
    await taps.receive(response("m2"));
    expect(taps.current()?.path).toBe(pathOf("m2"));
    const next = restart();
    await next.receive(response("m1"));
    expect(next.current()?.path).toBe(pathOf("m2"));
  });

  it("een tik die bij uitloggen is vergeten", async () => {
    const { restart } = world();
    const taps = restart();
    await taps.receive(response("m1"));
    await taps.forget();
    expect(taps.current()).toBeNull();
    const next = restart();
    await next.receive(response("m1"));
    expect(next.current()).toBeNull();
  });

  it("ook als het wissen van de wachtende tik mislukte", async () => {
    const { w, restart } = world();
    const taps = restart();
    await taps.receive(response("m1"));
    w.failDeletes = true;
    await taps.finish(taps.current()!);
    const next = restart();
    await next.loaded();
    expect(next.current()).toBeNull();
  });

  // Fix-cyclus 2, FC18. De opslag hapert precies als de tik klaar is.
  describe.each(["failWrites", "failReads"] as const)("'klaar' is niet te bewaren (%s)", (trouble) => {
    async function finished() {
      const { w, restart } = world();
      const taps = restart();
      if (trouble === "failReads") w.failReads = true;
      await taps.receive(response("m1"));
      w[trouble] = true;
      await taps.finish(taps.current()!);
      return { w, restart, taps };
    }

    it("in deze start opent hij niet meer", async () => {
      const { w, taps } = await finished();
      await taps.receive(response("m1"));
      expect(taps.current()).toBeNull();
      w[trouble] = false;
      await taps.loaded();
      expect(taps.current()).toBeNull();
    });

    it.each(["loaded", "een nieuwe tik", "uitloggen"])("lukt het later wel (%s), dan komt hij ook na een herstart niet terug", async (how) => {
      const { w, restart, taps } = await finished();
      w[trouble] = false;
      if (how === "loaded") await taps.loaded();
      else if (how === "uitloggen") await taps.forget();
      else {
        await taps.receive(response("m2"));
        await taps.finish(taps.current()!);
      }
      const next = restart();
      await next.loaded();
      expect(next.current()).toBeNull();
      await next.receive(response("m1"));
      expect(next.current()).toBeNull();
    });

    it("de bekende rand: stopt de app eerder, dan opent hij nog één keer", async () => {
      const { w, restart } = await finished();
      w[trouble] = false;
      const next = restart();
      await next.loaded();
      expect(next.current()?.path).toBe(pathOf("m1"));
      await next.finish(next.current()!);
      const last = restart();
      await last.receive(response("m1"));
      expect(last.current()).toBeNull();
    });
  });

  it("onthoudt de laatste twintig, ook met lange ids", async () => {
    expect(TAPS_KEPT).toBe(20);
    const { w, restart } = world();
    const taps = restart();
    const ids = Array.from({ length: TAPS_KEPT + 5 }, (_, i) => `${"m".repeat(60)}${i}`);
    for (const id of ids) {
      await taps.receive(response(id, "f1"));
      await taps.finish(taps.current()!);
    }
    for (const id of ids.slice(-TAPS_KEPT)) {
      const next = restart();
      await next.receive(response(id, "f1"));
      expect(next.current()).toBeNull();
    }
    const stored = [...w.data.values()].join("\n");
    expect(stored.split("m".repeat(60)).length - 1).toBe(TAPS_KEPT);
  });

  it("een tik afmaken laat een nieuwere staan", async () => {
    const { restart } = world();
    const taps = restart();
    await taps.receive(response("m1"));
    const old = taps.current()!;
    await taps.receive(response("m2"));
    await taps.finish(old);
    expect(taps.current()?.path).toBe(pathOf("m2"));
  });
});

describe("createTapFlow: openen", () => {
  type Screen = Parameters<ReturnType<typeof createTapFlow>["check"]>[0];
  const HOME: Screen = { gate: "ready", userId: ANNA, pathname: "/", covered: false };
  const WORK: Screen = { ...HOME, pathname: "/toevoegen" };
  const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

  async function flow(...ids: string[]) {
    const { w, restart } = world();
    const taps = restart();
    for (const id of ids) await taps.receive(response(id));
    const opened: string[] = [];
    const questions: ((yes: boolean) => void)[] = [];
    const f = createTapFlow({
      taps,
      ask: () => new Promise<boolean>((resolve) => questions.push(resolve)),
      open: (path) => opened.push(path),
      now: () => w.now,
    });
    const answer = async (yes: boolean) => {
      questions.at(-1)!(yes);
      await settle();
    };
    return { w, taps, opened, questions, answer, check: f.check };
  }

  it("opent één keer, hoe vaak het scherm ook kijkt", async () => {
    const t = await flow("m1");
    t.check({ ...HOME, gate: "loading", userId: null });
    expect(t.opened).toEqual([]);
    t.check(HOME);
    t.check(HOME);
    expect(t.opened).toEqual([pathOf("m1")]);
    expect(t.taps.current()).toBeNull();
    expect(t.questions).toHaveLength(0);
  });

  it("wacht achter een blad of venster, en opent als het dicht is", async () => {
    const t = await flow("m1");
    t.check({ ...HOME, covered: true });
    expect(t.opened).toEqual([]);
    expect(t.taps.current()).not.toBeNull();
    t.check(HOME);
    expect(t.opened).toEqual([pathOf("m1")]);
  });

  it("een ander account: niet geopend, niet gevraagd, en weg", async () => {
    const t = await flow("m1");
    t.check({ ...WORK, userId: "user_bert" });
    expect(t.opened).toEqual([]);
    expect(t.questions).toHaveLength(0);
    expect(t.taps.current()).toBeNull();
  });

  it("vraagt hooguit één keer tegelijk, ook als de verbinding hapert", async () => {
    const t = await flow("m1");
    t.check(WORK);
    t.check({ ...WORK, gate: "reconnecting" });
    t.check(WORK);
    t.check({ ...WORK, pathname: "/nieuwe-groep" });
    expect(t.questions).toHaveLength(1);
    await t.answer(true);
    expect(t.opened).toEqual([pathOf("m1")]);
  });

  it("Annuleren: de tik vervalt", async () => {
    const t = await flow("m1");
    t.check(WORK);
    await t.answer(false);
    t.check(HOME);
    expect(t.opened).toEqual([]);
    expect(t.taps.current()).toBeNull();
    expect(t.questions).toHaveLength(1);
  });

  it("Openen terwijl de verbinding weg is: opent daarna, zonder opnieuw te vragen", async () => {
    const t = await flow("m1");
    t.check(WORK);
    t.check({ ...WORK, gate: "reconnecting" });
    await t.answer(true);
    expect(t.opened).toEqual([]);
    t.check(WORK);
    expect(t.opened).toEqual([pathOf("m1")]);
    expect(t.questions).toHaveLength(1);
  });

  // Fix-cyclus 2, FC16.
  describe("Openen zonder verbinding, en dan naar een ander scherm", () => {
    const OFFLINE: Screen = { ...WORK, gate: "reconnecting" };
    const OTHER_WORK = "/groep/g1/nieuwe-declaratie";
    async function agreed() {
      const t = await flow("m1");
      t.check(WORK);
      t.check(OFFLINE);
      await t.answer(true);
      return t;
    }

    it("met half werk: de vraag komt opnieuw", async () => {
      const t = await agreed();
      t.check({ ...OFFLINE, pathname: OTHER_WORK });
      t.check({ ...HOME, pathname: OTHER_WORK });
      expect(t.opened).toEqual([]);
      expect(t.questions).toHaveLength(2);
      await t.answer(true);
      expect(t.opened).toEqual([pathOf("m1")]);
    });

    it("zonder werk: opent gewoon", async () => {
      const t = await agreed();
      t.check({ ...OFFLINE, pathname: "/" });
      t.check(HOME);
      expect(t.opened).toEqual([pathOf("m1")]);
      expect(t.questions).toHaveLength(1);
    });

    it("weg en weer terug: dat is nieuw werk, dus opnieuw vragen", async () => {
      const t = await agreed();
      t.check({ ...OFFLINE, pathname: "/" });
      t.check(OFFLINE);
      t.check(WORK);
      expect(t.opened).toEqual([]);
      expect(t.questions).toHaveLength(2);
    });
  });

  it("de vraag telt zelf als venster: opent zodra hij dicht is", async () => {
    const t = await flow("m1");
    t.check(WORK);
    t.check({ ...WORK, covered: true });
    await t.answer(true);
    t.check(WORK);
    expect(t.opened).toEqual([pathOf("m1")]);
    expect(t.questions).toHaveLength(1);
  });

  it.each([true, false])("intussen een nieuwere tik: het antwoord (%s) geldt niet voor die tik", async (yes) => {
    const t = await flow("m1");
    t.check(WORK);
    await t.taps.receive(response("m2"));
    t.check(WORK);
    expect(t.questions).toHaveLength(1);
    await t.answer(yes);
    t.check(WORK);
    expect(t.opened).toEqual([]);
    expect(t.taps.current()?.path).toBe(pathOf("m2"));
    expect(t.questions).toHaveLength(2);
    await t.answer(true);
    expect(t.opened).toEqual([pathOf("m2")]);
  });

  it("uitgelogd terwijl de vraag openstond: niets", async () => {
    const t = await flow("m1");
    t.check(WORK);
    await t.taps.forget();
    await t.answer(true);
    t.check(HOME);
    expect(t.opened).toEqual([]);
  });

  it("een antwoord na een uur opent niets meer", async () => {
    const t = await flow("m1");
    t.check(WORK);
    t.w.now += TAP_KEEP_MS + 1;
    await t.answer(true);
    t.check(WORK);
    expect(t.opened).toEqual([]);
    expect(t.taps.current()).toBeNull();
  });
});
