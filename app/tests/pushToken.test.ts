import { describe, expect, it } from "vitest";
import { createPushToken } from "../src/lib/pushToken";

// WP60 FC23 — het token vragen en het toestel stil zetten, met een afmelding bij
// het systeem die lang kan blijven lopen. Spec: §Fix-cyclus 4.
//
// Het systeem hieronder doet wat Google doet: een gelukte afmelding haalt het
// token weg dat er op dat moment is, ook als dat intussen een nieuw token is.
// Elke afmelding loopt tot de test hem afrondt.

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function phone(options: { platform?: "android" | "ios"; receiving?: boolean } = {}) {
  const { platform = "android", receiving = true } = options;
  let issued = 0;
  const p = {
    // Het token dat nu bij het systeem geldt.
    valid: "oud" as string | null,
    receiving,
    // Berichten die wachten voor het oude token, en wat daarvan in beeld kwam.
    waiting: [] as string[],
    shown: [] as string[],
    running: [] as { ok(): void; fail(): void }[],
    beforeDismiss: undefined as undefined | (() => Promise<void>),
    beforeExpo: undefined as undefined | (() => Promise<void>),
    /** Rondt de afmeldingen één voor één af, ook die er daardoor bij komen. */
    async finish(how: "ok" | "fail" = "ok") {
      await settle();
      while (p.running.length > 0) {
        p.running.shift()![how]();
        await settle();
      }
    },
  };
  const push = createPushToken<string>({
    channel: async () => {},
    gate:
      platform === "ios"
        ? null
        : {
            isReceiving: async () => p.receiving,
            setReceiving: async (next) => {
              p.receiving = next;
              if (next) p.shown.push(...p.waiting.splice(0));
            },
          },
    dismiss: async () => p.beforeDismiss?.(),
    forget: () =>
      new Promise<void>((resolve, reject) => {
        p.running.push({
          ok: () => {
            p.valid = null;
            p.waiting = [];
            resolve();
          },
          fail: () => reject(new Error("geen verbinding")),
        });
      }),
    deviceToken: async () => (p.valid ??= `nieuw${++issued}`),
    expoToken: async (token) => {
      await p.beforeExpo?.();
      return token;
    },
  });
  /** Uitloggen; of het lukte, maakt hier niet uit. */
  const stop = () => void push.stop().catch(() => {});
  /** Een vraag om het token, met de uitkomst zodra die er is. */
  const ask = () => {
    const asked = { token: undefined as string | undefined, failed: false };
    push.token().then(
      (token) => (asked.token = token),
      () => (asked.failed = true),
    );
    return asked;
  };
  return { p, stop, ask };
}

describe.each(["android", "ios"] as const)("een late afmelding haalt het nieuwe token niet weg (%s)", (platform) => {
  it("één vraag, terwijl de afmelding nog loopt", async () => {
    const { p, stop, ask } = phone({ platform });
    stop();
    await settle();
    const asked = ask();
    await settle();
    expect(asked.token).toBeUndefined();
    await p.finish();
    expect(asked.token).toMatch(/^nieuw/);
    expect(p.valid).toBe(asked.token);
    expect(p.receiving).toBe(true);
  });

  it("twee vragen tegelijk", async () => {
    const { p, stop, ask } = phone({ platform });
    stop();
    await settle();
    const first = ask();
    const second = ask();
    await p.finish();
    expect(first.token).toMatch(/^nieuw/);
    expect(second.token).toBe(first.token);
    expect(p.valid).toBe(first.token);
  });

  it("twee keer uitgelogd: ook de eerste afmelding moet klaar zijn", async () => {
    const { p, stop, ask } = phone({ platform });
    stop();
    await settle();
    const [slow] = p.running.splice(0);
    stop();
    const asked = ask();
    await p.finish();
    expect(asked.token).toBeUndefined();
    slow!.ok();
    await p.finish();
    expect(asked.token).toMatch(/^nieuw/);
    expect(p.valid).toBe(asked.token);
  });

  it("idem, als de eerste nog niet eens bij het systeem was", async () => {
    const { p, stop, ask } = phone({ platform });
    let release = () => {};
    p.beforeDismiss = () => new Promise<void>((resolve) => (release = resolve));
    stop();
    await settle();
    p.beforeDismiss = undefined;
    stop();
    const asked = ask();
    await p.finish();
    release();
    await p.finish();
    expect(asked.token).toMatch(/^nieuw/);
    expect(p.valid).toBe(asked.token);
  });
});

describe("Android: een toestel dat nog stil staat na een herstart", () => {
  it("twee vragen tegelijk, of kort na elkaar: beide krijgen een token dat blijft gelden", async () => {
    for (const between of [async () => {}, settle]) {
      const { p, ask } = phone({ receiving: false });
      const first = ask();
      await between();
      const second = ask();
      await p.finish();
      expect(first.token).toMatch(/^nieuw/);
      expect(second.token).toBe(first.token);
      expect(p.valid).toBe(first.token);
      expect(p.receiving).toBe(true);
    }
  });
});

describe("uitloggen en weer inloggen terwijl een eerdere vraag nog loopt", () => {
  it("de eerdere vraag wacht op een afmelding", async () => {
    const { p, stop, ask } = phone({ receiving: false });
    ask();
    await settle();
    expect(p.running).toHaveLength(1);
    stop();
    const again = ask();
    await p.finish();
    expect(again.token).toMatch(/^nieuw/);
    expect(p.valid).toBe(again.token);
    expect(p.receiving).toBe(true);
  });

  it("idem, en juist die afmelding duurt het langst", async () => {
    const { p, stop, ask } = phone({ receiving: false });
    ask();
    await settle();
    const [slow] = p.running.splice(0);
    stop();
    const again = ask();
    await p.finish();
    expect(again.token).toBeUndefined();
    slow!.ok();
    await p.finish();
    expect(again.token).toMatch(/^nieuw/);
    expect(p.valid).toBe(again.token);
  });

  it.each(["android", "ios"] as const)("de eerdere vraag wacht op Expo (%s)", async (platform) => {
    const { p, stop, ask } = phone({ platform });
    let release = () => {};
    p.beforeExpo = () => new Promise<void>((resolve) => (release = resolve));
    ask();
    await settle();
    p.beforeExpo = undefined;
    stop();
    const again = ask();
    await p.finish();
    release();
    await p.finish();
    expect(again.token).toMatch(/^nieuw/);
    expect(p.valid).toBe(again.token);
  });

  it("zonder opnieuw inloggen blijft het toestel stil", async () => {
    const { p, stop, ask } = phone({ receiving: false });
    p.waiting = ["voor de vorige"];
    ask();
    await settle();
    stop();
    await p.finish();
    expect(p.receiving).toBe(false);
    expect(p.shown).toEqual([]);
  });
});

describe("Android: een mislukte afmelding", () => {
  it("laat het toestel stil, ook met een wachtend bericht; de volgende poging lukt", async () => {
    const { p, stop, ask } = phone();
    p.waiting = ["voor de vorige"];
    stop();
    await p.finish("fail");
    expect(p.receiving).toBe(false);

    const offline = ask();
    await p.finish("fail");
    expect(offline).toEqual({ token: undefined, failed: true });
    expect(p.receiving).toBe(false);

    const online = ask();
    await p.finish();
    expect(online.token).toMatch(/^nieuw/);
    expect(p.valid).toBe(online.token);
    expect(p.receiving).toBe(true);
    expect(p.shown).toEqual([]);
  });

  it("twee vragen tegelijk mislukken allebei, en houden de volgende niet tegen", async () => {
    const { p, ask } = phone({ receiving: false });
    const both = [ask(), ask()];
    await p.finish("fail");
    expect(both.map((a) => a.failed)).toEqual([true, true]);
    expect(p.receiving).toBe(false);
    const next = ask();
    await p.finish();
    expect(next.token).toMatch(/^nieuw/);
    expect(p.valid).toBe(next.token);
  });
});
