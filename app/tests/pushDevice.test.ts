import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createPushDevice,
  pushAvailable,
  SERVER_WAIT_MS,
  SIGN_OUT_WAIT_MS,
  type PushDevice,
  type PushPermission,
} from "../src/lib/pushDevice";

// WP60 — aanmelden en afmelden van deze telefoon. Spec:
// docs/work-packages/WP60-pushberichten-app.md §A3, §A4; invarianten 2–5, 12.
//
// De opslag overleeft een herstart van de app: `restart()` maakt een nieuw
// PushDevice op dezelfde opslag, zoals na afsluiten.

const TOKEN = "ExponentPushToken[geheim-token]";
const ANNA = { userId: "user_anna", sessionId: "sess_a1" };
const ANNA_LATER = { userId: "user_anna", sessionId: "sess_a2" };
const BERT = { userId: "user_bert", sessionId: "sess_b1" };
const VALID_KEY = /^clubalmanac\.push\.[\w.-]+$/;

const never = <T>() => new Promise<T>(() => {});

function world(options: { permission?: PushPermission; answer?: PushPermission } = {}) {
  const data = new Map<string, string>();
  const calls: string[] = [];
  // Wat de backend nu aan aanmeldingen heeft: id → sessie.
  const registered = new Map<string, string>();
  const ids = new Map<string, string>();
  let issued = 0;
  const w = {
    data,
    calls,
    registered,
    permission: options.permission ?? ("ask" as PushPermission),
    answer: options.answer ?? ("granted" as PushPermission),
    online: true,
    failWrites: false,
    failReads: false,
    token: TOKEN,
    beforeToken: undefined as undefined | (() => Promise<void>),
    beforeRegister: undefined as undefined | (() => Promise<void>),
    beforeUnregister: undefined as undefined | (() => Promise<void>),
    onStop: undefined as undefined | (() => Promise<void>),
    calledWith: (name: string) => calls.filter((c) => c.startsWith(name)),
  };
  const deps = {
    store: {
      async getItem(key: string) {
        expect(key).toMatch(VALID_KEY);
        if (w.failReads) throw new Error("lezen mislukt");
        return data.get(key) ?? null;
      },
      async setItem(key: string, value: string) {
        expect(key).toMatch(VALID_KEY);
        if (w.failWrites) throw new Error("schrijven mislukt");
        data.set(key, value);
      },
      async deleteItem(key: string) {
        expect(key).toMatch(VALID_KEY);
        if (w.failWrites) throw new Error("schrijven mislukt");
        data.delete(key);
      },
    },
    server: {
      async register(pushToken: string, sessionId: string) {
        calls.push(`register ${sessionId}`);
        await w.beforeRegister?.();
        if (!w.online) throw new Error("geen verbinding");
        // Zoals de backend: zelfde token en sessie, zelfde id.
        const key = `${pushToken}|${sessionId}`;
        let id = ids.get(key);
        if (!id || !registered.has(id)) {
          id = `reg${++issued}`;
          ids.set(key, id);
        }
        registered.set(id, sessionId);
        return id;
      },
      async unregister(registrationId: string) {
        calls.push(`unregister ${registrationId}`);
        await w.beforeUnregister?.();
        if (!w.online) throw new Error("geen verbinding");
        registered.delete(registrationId);
        return null;
      },
    },
    phone: {
      async permission() {
        return w.permission;
      },
      async ask() {
        calls.push("ask");
        w.permission = w.answer;
        return w.permission;
      },
      async token() {
        calls.push("token");
        await w.beforeToken?.();
        if (!w.online) throw new Error(`geen token voor ${w.token}`);
        return w.token;
      },
      async stop() {
        calls.push("stop");
        await w.onStop?.();
      },
    },
  };
  return { w, restart: () => createPushDevice(deps) };
}

async function turnedOn(options?: Parameters<typeof world>[0]) {
  const { w, restart } = world(options);
  const device = restart();
  await device.enter(ANNA);
  expect(await device.turnOn()).toBe("on");
  w.calls.length = 0;
  return { w, restart, device };
}

const logs = ["log", "info", "warn", "error", "debug"] as const;
beforeEach(() => {
  for (const m of logs) vi.spyOn(console, m).mockImplementation(() => {});
});
afterEach(() => {
  // Invariant 12: niets over de aanmelding in de logs.
  for (const m of logs) expect(vi.mocked(console[m])).not.toHaveBeenCalled();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("aanzetten", () => {
  it("vraagt het systeem, meldt aan en staat aan", async () => {
    const { w, restart } = world();
    const device = restart();
    await device.enter(ANNA);
    expect(device.state().on).toBe(false);
    expect(await device.turnOn()).toBe("on");
    expect(w.calls).toEqual(["ask", "token", `register ${ANNA.sessionId}`]);
    expect(device.state()).toEqual({ ready: true, on: true, permission: "granted", registrationId: [...w.registered.keys()][0] });
  });

  it("vraagt niets als het systeem meldingen al toestaat", async () => {
    const { w, restart } = world({ permission: "granted" });
    const device = restart();
    await device.enter(ANNA);
    expect(await device.turnOn()).toBe("on");
    expect(w.calledWith("ask")).toEqual([]);
  });

  it("nu geweigerd, of al eerder geweigerd", async () => {
    const now = world({ answer: "blocked" });
    const first = now.restart();
    await first.enter(ANNA);
    expect(await first.turnOn()).toBe("refused");
    expect(first.state().on).toBe(false);
    expect(now.w.registered.size).toBe(0);

    const before = world({ permission: "blocked" });
    const second = before.restart();
    await second.enter(ANNA);
    expect(await second.turnOn()).toBe("blocked");
    expect(before.w.calledWith("ask")).toEqual([]);
    expect(before.w.registered.size).toBe(0);
  });

  it("zonder verbinding mislukt het; de volgende keer komt de aanmelding vanzelf", async () => {
    const { w, restart } = world();
    const device = restart();
    await device.enter(ANNA);
    w.online = false;
    expect(await device.turnOn()).toBe("failed");
    expect(device.state().on).toBe(false);
    w.online = true;
    await device.enter(ANNA);
    expect(device.state().on).toBe(true);
    expect(w.registered.size).toBe(1);
  });

  it("een backend die niet antwoordt: na de grens mislukt", async () => {
    vi.useFakeTimers();
    const { w, restart } = world();
    const device = restart();
    await device.enter(ANNA);
    w.beforeRegister = () => never();
    const outcome = vi.fn();
    void device.turnOn().then(outcome);
    await vi.advanceTimersByTimeAsync(SERVER_WAIT_MS + 1);
    expect(outcome).toHaveBeenCalledWith("failed");
  });

  it("vertelt het scherm dat er iets veranderde", async () => {
    const { restart } = world();
    const device = restart();
    await device.enter(ANNA);
    const changed = vi.fn();
    const stop = device.subscribe(changed);
    await device.turnOn();
    expect(changed).toHaveBeenCalled();
    changed.mockClear();
    stop();
    await device.turnOff();
    expect(changed).not.toHaveBeenCalled();
  });
});

describe("starten en terugkomen (enter)", () => {
  it("zonder keuze gebeurt er niets, ook geen vraag van het systeem", async () => {
    for (const permission of ["ask", "granted", "blocked"] as const) {
      const { w, restart } = world({ permission });
      const device = restart();
      expect(device.state().ready).toBe(false);
      await device.enter(ANNA);
      expect(w.calls).toEqual([]);
      expect(device.state()).toMatchObject({ ready: true, on: false, permission, registrationId: null });
    }
  });

  it("ververst de aanmelding bij elke start", async () => {
    const { w, restart } = await turnedOn();
    const device = restart();
    expect(device.state().on).toBe(false);
    await device.enter(ANNA);
    expect(w.calledWith("register")).toEqual([`register ${ANNA.sessionId}`]);
    expect(w.calledWith("unregister")).toEqual([]);
    expect(device.state().on).toBe(true);
  });

  it("is ook klaar als het aanmelden mislukte", async () => {
    const { w, restart } = await turnedOn();
    w.online = false;
    const device = restart();
    await expect(device.enter(ANNA)).resolves.toBeUndefined();
    expect(device.state().ready).toBe(true);
  });

  it("een nieuw push-token: de oude aanmelding gaat weg", async () => {
    const { w, device } = await turnedOn();
    const old = device.state().registrationId;
    w.token = "ExponentPushToken[nieuw]";
    await device.enter(ANNA);
    expect(device.state().registrationId).not.toBe(old);
    await device.flush();
    expect([...w.registered.keys()]).toEqual([device.state().registrationId]);
  });

  it("toestemming ingetrokken in het systeem: afmelden, en vanzelf terug als het weer mag", async () => {
    const { w, device } = await turnedOn();
    w.permission = "blocked";
    await device.enter(ANNA);
    expect(device.state()).toMatchObject({ on: false, permission: "blocked" });
    expect(w.registered.size).toBe(0);
    w.permission = "granted";
    await device.enter(ANNA);
    expect(device.state().on).toBe(true);
    expect(w.registered.size).toBe(1);
    expect(w.calledWith("ask")).toEqual([]);
  });
});

describe("een sessie die vanzelf afliep (invariant 5)", () => {
  it("hetzelfde account logt weer in: één aanmelding, met de nieuwe sessie", async () => {
    const { w, restart } = await turnedOn();
    const device = restart();
    await device.enter(ANNA_LATER);
    await device.flush();
    expect(device.state().on).toBe(true);
    expect([...w.registered.values()]).toEqual([ANNA_LATER.sessionId]);
  });

  it("een ander account logt in: de vorige krijgt hier niets meer", async () => {
    const { w, restart } = await turnedOn();
    const device = restart();
    await device.enter(BERT);
    expect(w.calls[0]).toBe("stop");
    expect(w.registered.size).toBe(0);
    expect(w.calledWith("register")).toEqual([]);
    expect(device.state()).toMatchObject({ ready: true, on: false, registrationId: null });
    expect(await device.asked()).toBe(false);
  });

  it("een ander account, maar afmelden lukt niet: eerst dat, dan pas aanmelden", async () => {
    const { w, restart } = world({ permission: "granted" });
    const first = restart();
    await first.enter(BERT);
    await first.turnOn();
    await first.signOut();
    await first.enter(ANNA);
    await first.turnOn();
    const ofAnna = first.state().registrationId!;

    // Anna's sessie liep af; Bert (keuze aan) logt in terwijl afmelden mislukt.
    const device = restart();
    w.beforeUnregister = async () => {
      throw new Error("storing");
    };
    w.calls.length = 0;
    await device.enter(BERT);
    expect(w.calledWith("register")).toEqual([]);
    expect(device.state().on).toBe(false);
    w.beforeUnregister = undefined;
    await device.enter(BERT);
    expect(w.registered.has(ofAnna)).toBe(false);
    expect([...w.registered.values()]).toEqual([BERT.sessionId]);
  });
});

describe("uitzetten", () => {
  it("meldt af en blijft uit na een herstart", async () => {
    const { w, restart, device } = await turnedOn();
    expect(await device.turnOff()).toBe("off");
    expect(w.calls).toContain("stop");
    expect(w.registered.size).toBe(0);
    expect(device.state()).toMatchObject({ on: false, registrationId: null });
    const next = restart();
    await next.enter(ANNA);
    expect(w.calledWith("register")).toEqual([]);
    expect(next.state().on).toBe(false);
  });

  it("zonder internet: toch uit, en de afmelding volgt", async () => {
    const { w, restart, device } = await turnedOn();
    w.online = false;
    expect(await device.turnOff()).toBe("off");
    expect(device.state().on).toBe(false);
    expect(w.calls).toContain("stop");
    w.online = true;
    await restart().flush();
    expect(w.registered.size).toBe(0);
  });
});

// Fix-cyclus 1, punt 2 en 3.
describe("uitzetten dat niet te bewaren is", () => {
  it("geldt zolang de app draait, ook na opnieuw inloggen", async () => {
    const { w, device } = await turnedOn();
    w.failWrites = true;
    expect(await device.turnOff()).toBe("failed");
    expect(device.state().on).toBe(false);
    expect(w.registered.size).toBe(0);
    await device.enter(ANNA);
    await device.signOut();
    await device.enter(ANNA_LATER);
    expect(device.state().on).toBe(false);
    expect(await device.fresh()).toEqual({ ok: true, registrationId: null });
    expect(w.calledWith("register")).toEqual([]);
  });

  it("wordt alsnog bewaard zodra dat kan", async () => {
    const { w, restart, device } = await turnedOn();
    w.failWrites = true;
    await device.turnOff();
    w.failWrites = false;
    await device.enter(ANNA);
    const next = restart();
    await next.enter(ANNA);
    expect(w.calledWith("register")).toEqual([]);
    expect(next.state().on).toBe(false);
  });

  it("geldt niet voor een ander account, en niet na opnieuw aanzetten", async () => {
    const { w, device } = await turnedOn();
    w.failWrites = true;
    await device.turnOff();
    w.failWrites = false;
    await device.enter(BERT);
    expect(await device.turnOn()).toBe("on");
    await device.enter(ANNA);
    expect(device.state().on).toBe(false);
    expect(await device.turnOn()).toBe("on");
    await device.enter(ANNA);
    expect(device.state().on).toBe(true);
  });
});

it("uitzetten na een mislukte poging: de aanmelding komt niet alsnog", async () => {
  const { w, restart } = world();
  const device = restart();
  await device.enter(ANNA);
  w.online = false;
  expect(await device.turnOn()).toBe("failed");
  expect(await device.turnOff()).toBe("off");
  w.online = true;
  await device.enter(ANNA);
  await restart().enter(ANNA);
  expect(w.registered.size).toBe(0);
});

describe("uitloggen (invariant 4)", () => {
  it("meldt af, zonder de keuze te vergeten", async () => {
    const { w, restart, device } = await turnedOn();
    await device.signOut();
    expect(w.calls).toContain("stop");
    expect(w.registered.size).toBe(0);
    expect(device.state()).toMatchObject({ on: false, registrationId: null });
    const next = restart();
    await next.enter(ANNA_LATER);
    expect(next.state().on).toBe(true);
    expect(w.calledWith("ask")).toEqual([]);
  });

  it("staat op het toestel vóór de afmelding de deur uit gaat", async () => {
    const { w, restart, device } = await turnedOn();
    let atCall: ReadonlyMap<string, string> | undefined;
    w.beforeUnregister = async () => {
      atCall ??= new Map(w.data);
      throw new Error("app gestopt");
    };
    await device.signOut();
    expect(atCall).toBeDefined();
    // De app stopte precies daar: de volgende start maakt het af.
    w.data.clear();
    for (const [k, v] of atCall!) w.data.set(k, v);
    w.beforeUnregister = undefined;
    await restart().flush();
    expect(w.registered.size).toBe(0);
  });

  it("zonder internet: geen fout, en later alsnog afgemeld zonder login", async () => {
    const { w, restart, device } = await turnedOn();
    w.online = false;
    w.onStop = async () => {
      throw new Error("Firebase zonder verbinding");
    };
    await expect(device.signOut()).resolves.toBeUndefined();
    expect(w.registered.size).toBe(1);
    const next = restart();
    await next.flush();
    expect(w.registered.size).toBe(1);
    w.online = true;
    await next.flush();
    expect(w.registered.size).toBe(0);
    w.calls.length = 0;
    await next.flush();
    expect(w.calls).toEqual([]);
  });

  it.each([
    ["de backend", "beforeUnregister"],
    ["het systeem", "onStop"],
  ] as const)("wacht niet eindeloos op %s", async (_name, hook) => {
    vi.useFakeTimers();
    const { w, device } = await turnedOn();
    w[hook] = () => never();
    const done = vi.fn();
    void device.signOut().then(done);
    await vi.advanceTimersByTimeAsync(SIGN_OUT_WAIT_MS + 1);
    expect(done).toHaveBeenCalled();
    // De afmelding is ook dan geprobeerd.
    expect(w.calledWith("unregister")).toHaveLength(1);
  });

  it("gaat door als de opslag niet te schrijven is", async () => {
    const { w, device } = await turnedOn();
    w.failWrites = true;
    await expect(device.signOut()).resolves.toBeUndefined();
    expect(w.registered.size).toBe(0);
  });

  // Fix-cyclus 1, punt 14.
  it("de opslag was niet te lezen: een latere start ruimt de aanmelding op", async () => {
    const { w, restart } = await turnedOn();
    const device = restart();
    w.failReads = true;
    await device.enter(ANNA);
    await device.signOut();
    expect(w.registered.size).toBe(1);
    w.failReads = false;
    const next = restart();
    await next.flush();
    expect(w.registered.size).toBe(0);
    // Eenmalig: wie daarna weer inlogt, blijft aangemeld.
    await next.enter(ANNA_LATER);
    const again = restart();
    await again.flush();
    await again.enter(ANNA_LATER);
    expect(again.state().on).toBe(true);
    expect([...w.registered.values()]).toEqual([ANNA_LATER.sessionId]);
    expect(w.calledWith("unregister")).toHaveLength(1);
  });

  it("idem, en schrijven lukte ook niet: dezelfde start ruimt op zodra het kan", async () => {
    const { w, restart } = await turnedOn();
    const device = restart();
    w.failReads = true;
    w.failWrites = true;
    await device.enter(ANNA);
    await device.signOut();
    w.failReads = false;
    w.failWrites = false;
    await device.flush();
    expect(w.registered.size).toBe(0);
  });

  it("een sessie die vanzelf afliep, ruimt niets op (invariant 5)", async () => {
    const { w, restart } = await turnedOn();
    await restart().flush();
    expect(w.registered.size).toBe(1);
  });

  it("een aanmelding die nog liep, wordt daarna afgemeld", async () => {
    const { w, restart } = world({ permission: "granted" });
    const device = restart();
    await device.enter(ANNA);
    let release = () => {};
    w.beforeRegister = () => new Promise<void>((resolve) => (release = resolve));
    const on = device.turnOn();
    await vi.waitFor(() => expect(w.calledWith("register")).toHaveLength(1));
    const out = device.signOut();
    release();
    await Promise.all([on, out]);
    await vi.waitFor(() => expect(w.registered.size).toBe(0));
    expect(device.state()).toMatchObject({ on: false, registrationId: null });
  });

  it("account verwijderd: ook de keuze is weg, die van een ander blijft", async () => {
    const { w, restart, device } = await turnedOn();
    await device.signOut();
    await device.enter(BERT);
    await device.markAsked();
    await device.signOut();
    await device.enter(ANNA_LATER);
    await device.signOut(ANNA.userId);
    w.calls.length = 0;
    const next = restart();
    await next.enter(ANNA);
    expect(await next.asked()).toBe(false);
    expect(w.calledWith("register")).toEqual([]);
    await next.enter(BERT);
    expect(await next.asked()).toBe(true);
  });
});

describe("de pop-up: gevraagd of niet (invariant 2)", () => {
  it("onthoudt het per account, ook na een herstart", async () => {
    const { restart } = world();
    const device = restart();
    await device.enter(ANNA);
    expect(await device.asked()).toBe(false);
    expect(await device.markAsked()).toBe(true);
    const next = restart();
    await next.enter(ANNA);
    expect(await next.asked()).toBe(true);
    expect(next.state().on).toBe(false);
    await next.enter(BERT);
    expect(await next.asked()).toBe(false);
  });

  it("meldt het als het niet te bewaren is", async () => {
    const { w, restart } = world();
    const device = restart();
    await device.enter(ANNA);
    w.failWrites = true;
    expect(await device.markAsked()).toBe(false);
  });

  it("wie de schakelaar gebruikte, is ook gevraagd", async () => {
    const { device } = await turnedOn();
    expect(await device.asked()).toBe(true);
    await device.turnOff();
    expect(await device.asked()).toBe(true);
  });

  it("zet een keuze aan niet terug op uit", async () => {
    const { w, restart, device } = await turnedOn();
    await device.markAsked();
    const next = restart();
    await next.enter(ANNA);
    expect(next.state().on).toBe(true);
    expect(w.registered.size).toBe(1);
  });
});

// Fix-cyclus 4, FC23.
describe("het token komt te laat of niet: vanzelf opnieuw", () => {
  const HOUR = 3_600_000;
  const MAX_RETRIES = 5;
  const late = () => new Promise<void>((resolve) => setTimeout(resolve, SERVER_WAIT_MS + 1_000));
  const fails = async () => {
    throw new Error("geen token");
  };
  const ways = [
    ["aanzetten", "turnOn"],
    ["inloggen", "enter"],
  ] as const;

  /** Ingelogd of aangezet met `beforeToken`; daarna doet de test niets meer. */
  async function started(how: "turnOn" | "enter", beforeToken: () => Promise<void>) {
    vi.useFakeTimers();
    let { w, restart, device } = await turnedOn();
    if (how === "turnOn") await device.turnOff();
    else {
      await device.signOut();
      device = restart();
    }
    w.calls.length = 0;
    w.beforeToken = beforeToken;
    void (how === "turnOn" ? device.turnOn() : device.enter(ANNA_LATER));
    await vi.advanceTimersByTimeAsync(0);
    expect(w.calledWith("token")).toHaveLength(1);
    return { w, device };
  }

  describe.each(ways)("na %s", (_name, how) => {
    it.each([
      ["te laat", late],
      ["niet", fails],
    ])("het eerste token komt %s, het volgende wel: aangemeld", async (_case, first) => {
      const { w, device } = await started(how, first);
      w.beforeToken = undefined;
      expect(device.state().on).toBe(false);
      await vi.advanceTimersByTimeAsync(HOUR);
      expect(device.state().on).toBe(true);
      expect(w.registered.size).toBe(1);
    });

    it.each([
      ["nooit een token", () => fails],
      ["elke keer net te laat", () => late],
      ["om en om te laat en niet", (n: number) => (n % 2 ? late : fails)],
      ["nooit een antwoord", () => never<void>],
    ])("%s: hooguit 5 nieuwe pogingen", async (_case, answer) => {
      let n = 0;
      const { w } = await started(how, () => answer(++n)());
      await vi.advanceTimersByTimeAsync(HOUR);
      expect(w.calledWith("token").length).toBeLessThanOrEqual(1 + MAX_RETRIES);
    });
  });

  it("een gelukte aanmelding begint weer bij nul", async () => {
    let n = 0;
    // De eerste keer en vier nieuwe pogingen mislukken, de vijfde lukt.
    const { w, device } = await started("enter", async () => {
      if (++n < 1 + MAX_RETRIES) await fails();
    });
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(device.state().on).toBe(true);
    w.calls.length = 0;
    w.beforeToken = fails;
    await device.enter(ANNA_LATER);
    await vi.advanceTimersByTimeAsync(HOUR);
    const again = w.calledWith("token").length;
    // Meer dan die ene die er zonder nieuwe telling over was.
    expect(again).toBeGreaterThan(2);
    expect(again).toBeLessThanOrEqual(1 + MAX_RETRIES);
  });

  it.each([
    ["opnieuw inloggen", async (d: PushDevice) => d.signOut().then(() => d.enter(ANNA))],
    ["uitzetten en weer aanzetten", async (d: PushDevice) => d.turnOff().then(() => d.turnOn())],
    ["nog een keer aanzetten", async (d: PushDevice) => d.turnOn()],
  ])("de pogingen waren op; %s geeft nieuwe", async (_case, again) => {
    const { w, device } = await started("enter", fails);
    await vi.advanceTimersByTimeAsync(HOUR);
    w.calls.length = 0;
    await again(device);
    await vi.advanceTimersByTimeAsync(HOUR);
    const tries = w.calledWith("token").length;
    expect(tries).toBeGreaterThan(1);
    expect(tries).toBeLessThanOrEqual(1 + MAX_RETRIES);
  });

  describe.each([
    ["uitloggen", "signOut"],
    ["uitzetten", "turnOff"],
  ] as const)("na %s volgt geen poging meer", (_name, leave) => {
    it.each([
      ["een nieuwe poging stond klaar", fails, 1],
      ["het token was nog onderweg, binnen de grens", late, 1],
      ["het token was nog onderweg, na de grens", late, SERVER_WAIT_MS + 1],
    ])("%s", async (_case, beforeToken, after) => {
      const { w, device } = await started("enter", beforeToken);
      await vi.advanceTimersByTimeAsync(after);
      // Vanaf hier zou elke poging lukken.
      w.beforeToken = undefined;
      w.calls.length = 0;
      await device[leave]();
      await vi.advanceTimersByTimeAsync(HOUR);
      expect(w.calledWith("token")).toEqual([]);
      expect(w.registered.size).toBe(0);
      expect(device.state().on).toBe(false);
    });
  });
});

describe("vers aanmelden voor de knop (fresh, §A8)", () => {
  it("geeft het aanmeld-id van nu", async () => {
    const { w, device } = await turnedOn();
    expect(await device.fresh()).toEqual({ ok: true, registrationId: [...w.registered.keys()][0] });
    expect(w.calledWith("register")).toHaveLength(1);
  });

  it("meldingen hier uit: geen id, en geen aanmelding", async () => {
    const { w, restart } = world();
    const device = restart();
    await device.enter(ANNA);
    expect(await device.fresh()).toEqual({ ok: true, registrationId: null });
    expect(w.calls).toEqual([]);
  });

  it("aanmelden mislukt: niet verder", async () => {
    const { w, device } = await turnedOn();
    w.online = false;
    expect(await device.fresh()).toEqual({ ok: false });
  });
});

describe("opslag (invariant 12)", () => {
  it("bewaart het push-token niet", async () => {
    const { w, device } = await turnedOn();
    await device.enter(ANNA);
    expect([...w.data.entries()].flat().join("\n")).not.toContain("geheim-token");
  });
});

describe("pushAvailable (invariant 13)", () => {
  it.each([
    ["ios", false, true],
    ["ios", true, true],
    ["android", true, true],
    ["android", false, false],
    ["web", true, false],
  ])("%s, Firebase %s: %s", (platform, firebase, expected) => {
    expect(pushAvailable({ platform, firebase })).toBe(expected);
  });
});
