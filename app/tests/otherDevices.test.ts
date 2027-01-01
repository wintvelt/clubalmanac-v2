import { describe, expect, it } from "vitest";
import { stopButtonShown, stopOtherDevices, stopResultNotice } from "../src/lib/otherDevices";

// WP60 §A8, invariant 11: de andere toestellen uitloggen. Nooit deze telefoon,
// en geen half werk zonder dat je het ziet.

const OWN = "sess_eigen";
const needsCode = () => ({ errors: [{ code: "session_reverification_required" }] });

function world(others: string[]) {
  const w = {
    open: new Set([OWN, ...others]),
    calls: [] as string[],
    fresh: { ok: true, registrationId: "reg1" } as { ok: true; registrationId: string | null } | { ok: false },
    verified: true,
    code: true as boolean,
    // Per sessie wat er misgaat: een fout, een antwoord zonder gevolg, of een
    // fout omdat hij net al weg was.
    trouble: new Map<string, "error" | "silent" | "gone">(),
    lists: [] as ("ok" | "empty" | "error")[],
    phonesFail: false,
  };
  const run = () =>
    stopOtherDevices({
      ownSessionId: OWN,
      async fresh() {
        w.calls.push("fresh");
        return w.fresh;
      },
      async sessions() {
        w.calls.push("sessions");
        const trouble = w.lists.shift();
        if (trouble === "error") throw new Error("geen verbinding");
        return trouble === "empty" ? [] : [...w.open].map((id) => ({ id }));
      },
      async revoke(id: string) {
        w.calls.push(`revoke ${id}`);
        if (!w.verified) throw needsCode();
        const trouble = w.trouble.get(id);
        if (trouble === "gone") w.open.delete(id);
        if (trouble === "error" || trouble === "gone") throw new Error("storing");
        if (trouble !== "silent") w.open.delete(id);
      },
      async verify() {
        w.calls.push("verify");
        w.verified = w.code;
        return w.code;
      },
      async stopPhones(id: string | null) {
        w.calls.push(`stopPhones ${id}`);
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

  it("geen andere sessie meer, wel een telefoon met meldingen", async () => {
    const { w, run } = world([]);
    expect(await run()).toEqual({ kind: "done" });
    expect(w.calls).toContain("stopPhones reg1");
  });

  it("meldingen hier uit: null, zodat alle aanmeldingen stoppen", async () => {
    const { w, run } = world(["s1"]);
    w.fresh = { ok: true, registrationId: null };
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
