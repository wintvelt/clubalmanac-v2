import { afterEach, describe, expect, it, vi } from "vitest";
import { STEP_WAIT_MS, stopButtonShown, stopOtherDevices, stopResultNotice } from "../src/lib/otherDevices";

// WP60 §A8, invariant 11: de andere toestellen uitloggen. Nooit deze telefoon,
// en geen half werk zonder dat je het ziet.

const OWN = "sess_eigen";
const needsCode = () => ({ errors: [{ code: "session_reverification_required" }] });

function world(others: string[]) {
  const w = {
    open: new Set([OWN, ...others]),
    calls: [] as string[],
    fresh: { ok: true, registrationId: "reg1" } as { ok: true; registrationId: string | null } | { ok: false },
    // Het aanmeld-id van deze telefoon op dit moment.
    now: "reg1" as string | null,
    // Hier blijft de stap hangen, tot `release`.
    hang: null as string | null,
    release: (_late: "ok" | "error") => {},
    verified: true,
    code: true as boolean,
    // Per sessie wat er misgaat: een fout, een antwoord zonder gevolg, of een
    // fout omdat hij net al weg was.
    trouble: new Map<string, "error" | "silent" | "gone">(),
    lists: [] as ("ok" | "empty" | "error")[],
    phonesFail: false,
  };
  const wait = (step: string) =>
    w.hang === step
      ? new Promise<void>((resolve, reject) => {
          w.release = (late) => (late === "ok" ? resolve() : reject(new Error("te laat")));
        })
      : Promise.resolve();
  const run = () =>
    stopOtherDevices({
      ownSessionId: OWN,
      async fresh() {
        w.calls.push("fresh");
        await wait("fresh");
        return w.fresh;
      },
      async sessions() {
        w.calls.push("sessions");
        await wait("sessions");
        const trouble = w.lists.shift();
        if (trouble === "error") throw new Error("geen verbinding");
        return trouble === "empty" ? [] : [...w.open].map((id) => ({ id }));
      },
      async revoke(id: string) {
        w.calls.push(`revoke ${id}`);
        await wait(`revoke ${id}`);
        if (!w.verified) throw needsCode();
        const trouble = w.trouble.get(id);
        if (trouble === "gone") w.open.delete(id);
        if (trouble === "error" || trouble === "gone") throw new Error("storing");
        if (trouble !== "silent") w.open.delete(id);
      },
      async verify() {
        w.calls.push("verify");
        await wait("verify");
        w.verified = w.code;
        return w.code;
      },
      registrationId: () => w.now,
      async stopPhones(id: string | null) {
        w.calls.push(`stopPhones ${id}`);
        await wait("stopPhones");
        if (w.phonesFail) throw new Error("geen verbinding");
      },
    });
  return { w, run };
}
const made = (calls: string[], name: string) => calls.filter((c) => c.startsWith(name));

describe("stopOtherDevices", () => {
  it("meldt eerst deze telefoon vers aan, logt de rest uit en stopt dan de meldingen", async () => {
    const { w, run } = world(["s1", "s2"]);
    expect(await run()).toEqual({ kind: "done" });
    expect(w.calls[0]).toBe("fresh");
    expect(w.calls.at(-1)).toBe("stopPhones reg1");
    expect([...w.open]).toEqual([OWN]);
    expect(made(w.calls, "stopPhones")).toHaveLength(1);
    expect(made(w.calls, "verify")).toEqual([]);
  });

  it("beëindigt nooit de eigen sessie", async () => {
    const { w, run } = world(["s1"]);
    await run();
    expect(w.calls).not.toContain(`revoke ${OWN}`);
  });

  // Fix-cyclus 2, FC17: bv. een oude iPhone die via een reservekopie dezelfde
  // sessie deelt. Die is niet uitgelogd.
  it("geen andere sessie, wel een telefoon met meldingen: een eigen uitkomst", async () => {
    const { w, run } = world([]);
    expect(await run()).toEqual({ kind: "phonesStopped" });
    expect(w.calls).toContain("stopPhones reg1");
    w.phonesFail = true;
    expect(await run()).toEqual({ kind: "phonesFailed" });
  });

  it("opnieuw na phonesLeft: dan is er geen andere sessie meer", async () => {
    const { w, run } = world(["s1"]);
    w.phonesFail = true;
    expect(await run()).toEqual({ kind: "phonesLeft" });
    w.phonesFail = false;
    expect(await run()).toEqual({ kind: "phonesStopped" });
  });

  it("meldingen hier uit: null, zodat alle aanmeldingen stoppen", async () => {
    const { w, run } = world(["s1"]);
    w.fresh = { ok: true, registrationId: null };
    w.now = null;
    expect(await run()).toEqual({ kind: "done" });
    expect(w.calls.at(-1)).toBe("stopPhones null");
  });

  it("vers aanmelden lukt niet: niets veranderd", async () => {
    const { w, run } = world(["s1"]);
    w.fresh = { ok: false };
    expect(await run()).toEqual({ kind: "nothing" });
    expect(w.calls).toEqual(["fresh"]);
  });

  it.each(["empty", "error"] as const)("een sessielijst die niet klopt (%s): niets veranderd (A1.2)", async (trouble) => {
    const { w, run } = world(["s1"]);
    w.lists = [trouble];
    expect(await run()).toEqual({ kind: "nothing" });
    expect(made(w.calls, "revoke")).toEqual([]);
    expect(made(w.calls, "stopPhones")).toEqual([]);
  });

  it("vraagt één keer de code, en gaat dan verder", async () => {
    const { w, run } = world(["s1", "s2"]);
    w.verified = false;
    expect(await run()).toEqual({ kind: "done" });
    expect(made(w.calls, "verify")).toHaveLength(1);
    expect([...w.open]).toEqual([OWN]);
  });

  it("gestopt bij de code: niets veranderd", async () => {
    const { w, run } = world(["s1", "s2"]);
    w.verified = false;
    w.code = false;
    expect(await run()).toEqual({ kind: "cancelled" });
    expect(w.open.size).toBe(3);
    expect(made(w.calls, "verify")).toHaveLength(1);
    expect(made(w.calls, "stopPhones")).toEqual([]);
  });

  it.each(["error", "silent"] as const)("één toestel lukt niet (%s): de rest wel, en de meldingen stoppen nog niet", async (trouble) => {
    const { w, run } = world(["s1", "s2", "s3"]);
    w.trouble.set("s1", trouble);
    expect(await run()).toEqual({ kind: "partly", signedOut: 2, left: 1 });
    expect(made(w.calls, "stopPhones")).toEqual([]);
    // Opnieuw drukken maakt het af.
    w.trouble.clear();
    expect(await run()).toEqual({ kind: "done" });
  });

  it("een sessie die net zelf wegging, is geen fout", async () => {
    const { w, run } = world(["s1", "s2"]);
    w.trouble.set("s1", "gone");
    expect(await run()).toEqual({ kind: "done" });
  });

  it("de controle achteraf lukt niet: niets telt als gelukt", async () => {
    const { w, run } = world(["s1", "s2"]);
    w.lists = ["ok", "empty"];
    expect(await run()).toEqual({ kind: "partly", signedOut: 0, left: 2 });
    expect(made(w.calls, "stopPhones")).toEqual([]);
  });

  it("alleen de meldingen stoppen mislukt", async () => {
    const { w, run } = world(["s1"]);
    w.phonesFail = true;
    expect(await run()).toEqual({ kind: "phonesLeft" });
  });
});

// Fix-cyclus 1, punt 9: tijdens de codestap kan de telefoon een nieuw id krijgen.
it("leest het aanmeld-id vlak vóór de laatste stap opnieuw", async () => {
  const { w, run } = world(["s1"]);
  w.verified = false;
  w.hang = "verify";
  const result = run();
  await vi.waitFor(() => expect(w.calls).toContain("verify"));
  w.now = "reg2";
  w.release("ok");
  expect(await result).toEqual({ kind: "done" });
  expect(made(w.calls, "stopPhones")).toEqual(["stopPhones reg2"]);
});

// Fix-cyclus 1, punt 8.
describe("een stap die te lang duurt, is mislukt", () => {
  afterEach(() => vi.useRealTimers());

  async function late(others: string[], hang: string, then: "ok" | "error") {
    vi.useFakeTimers();
    const { w, run } = world(others);
    w.hang = hang;
    const outcome = vi.fn();
    void run().then(outcome);
    await vi.advanceTimersByTimeAsync(STEP_WAIT_MS - 1);
    expect(outcome).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(STEP_WAIT_MS + 2);
    expect(outcome).toHaveBeenCalledTimes(1);
    const calls = [...w.calls];
    // Het antwoord komt alsnog: er gebeurt niets meer, en de uitkomst blijft.
    w.release(then);
    await vi.advanceTimersByTimeAsync(STEP_WAIT_MS * 5);
    expect(outcome).toHaveBeenCalledTimes(1);
    expect(w.calls).toEqual(calls);
    return { calls, result: outcome.mock.calls[0]![0] };
  }

  it("de grens is 15 seconden", () => {
    expect(STEP_WAIT_MS).toBe(15_000);
  });

  it.each(["ok", "error"] as const)("vers aanmelden of de sessielijst (daarna %s): niets veranderd", async (then) => {
    const fresh = await late(["s1"], "fresh", then);
    expect(fresh).toEqual({ calls: ["fresh"], result: { kind: "nothing" } });
    const sessions = await late(["s1"], "sessions", then);
    expect(sessions).toEqual({ calls: ["fresh", "sessions"], result: { kind: "nothing" } });
  });

  it.each(["ok", "error"] as const)("één toestel (daarna %s): de rest gaat door, de meldingen stoppen niet", async (then) => {
    const { calls, result } = await late(["s1", "s2"], "revoke s1", then);
    expect(result).toEqual({ kind: "partly", signedOut: 1, left: 1 });
    expect(calls).toContain("revoke s2");
    expect(made(calls, "stopPhones")).toEqual([]);
  });

  it.each(["ok", "error"] as const)("de meldingen stoppen (daarna %s)", async (then) => {
    expect((await late(["s1"], "stopPhones", then)).result).toEqual({ kind: "phonesLeft" });
  });

  it("de codestap niet: de code moet nog uit de mail komen", async () => {
    vi.useFakeTimers();
    const { w, run } = world(["s1"]);
    w.verified = false;
    w.hang = "verify";
    const outcome = vi.fn();
    void run().then(outcome);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(outcome).not.toHaveBeenCalled();
    w.release("ok");
    await vi.advanceTimersByTimeAsync(1);
    expect(outcome).toHaveBeenCalledWith({ kind: "done" });
  });
});

describe("stopResultNotice", () => {
  it.each([
    [{ kind: "done" }, "success", "Je andere toestellen zijn uitgelogd en krijgen geen meldingen meer."],
    [{ kind: "nothing" }, "error", "Er is niets veranderd. Controleer je verbinding en probeer het opnieuw."],
    [{ kind: "partly", signedOut: 2, left: 1 }, "error", "2 toestellen uitgelogd, 1 nog niet. Probeer het opnieuw."],
    [{ kind: "partly", signedOut: 1, left: 2 }, "error", "1 toestel uitgelogd, 2 nog niet. Probeer het opnieuw."],
    [
      { kind: "partly", signedOut: 0, left: 2 },
      "error",
      "Uitloggen is niet gelukt. Controleer je verbinding en probeer het opnieuw.",
    ],
    [
      { kind: "phonesLeft" },
      "error",
      "Je andere toestellen zijn uitgelogd, maar de meldingen stoppen lukte niet. Probeer het opnieuw.",
    ],
    [
      { kind: "phonesStopped" },
      "success",
      "De meldingen op je andere telefoons zijn gestopt. Gebruik je zo'n telefoon niet meer, log daar dan zelf uit.",
    ],
    [
      { kind: "phonesFailed" },
      "error",
      "De meldingen op je andere telefoons stoppen is niet gelukt. Controleer je verbinding en probeer het opnieuw.",
    ],
  ] as const)("%o", (result, kind, message) => {
    expect(stopResultNotice(result)).toEqual({ kind, message });
  });

  it("zelf gestopt: geen melding", () => {
    expect(stopResultNotice({ kind: "cancelled" })).toBeNull();
  });
});

describe("stopButtonShown", () => {
  it.each([
    [true, true, false, true],
    [true, false, false, false],
    [true, undefined, false, false],
    // Deze telefoon is nog niet vers aangemeld en zou zichzelf meetellen.
    [false, true, false, false],
    // Half klaar: de knop blijft, ook als er geen telefoon meer over is.
    [true, false, true, true],
  ])("klaar %s, andere %s, half %s: %s", (ready, hasOther, unfinished, expected) => {
    expect(stopButtonShown({ ready, hasOther, unfinished })).toBe(expected);
  });
});
