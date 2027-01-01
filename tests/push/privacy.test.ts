import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TableNames } from "../../convex/_generated/dataModel";
import schema from "../../convex/schema";
import {
  as,
  BODY,
  EXPO_KEY,
  getMessage,
  Net,
  newT,
  P,
  phone,
  pushApi,
  register,
  runFor,
  runSending,
  runToEnd,
  MINUTE,
  seedPhones,
  seedWorld,
  send,
  testArgs,
  TITLE,
  usePushEnv,
  type T,
} from "./_push";

// WP59 invariant 15, §A1.3 en §A8 — een token staat alleen in pushDevices. De
// nagebootste Expo zet het token in elke fouttekst, zoals de echte.

usePushEnv();

let logged: string[] = [];
beforeEach(() => {
  logged = [];
  for (const level of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      logged.push(args.map((a) => (a instanceof Error ? `${a.message} ${a.stack}` : (JSON.stringify(a) ?? ""))).join(" "));
    });
  }
});

/** Het deel tussen de haken: ook zonder omhulsel mag het nergens staan. */
const cores = [...Object.values(P), phone("vreemd")].map((p) => p.slice(p.indexOf("[") + 1, -1));

function expectClean(what: string, text: string): void {
  for (const core of cores) expect(text, `${what} bevat een token`).not.toContain(core);
  expect(text, `${what} bevat de sleutel van Expo`).not.toContain(EXPO_KEY);
}

async function everythingElse(t: T): Promise<string> {
  const out: unknown[] = [];
  for (const table of Object.keys(schema.tables) as TableNames[]) {
    if ((table as string) === "pushDevices") continue;
    out.push(await t.run(async (ctx) => await ctx.db.query(table).collect()));
  }
  out.push(await t.run(async (ctx) => await ctx.db.system.query("_scheduled_functions").collect()));
  return JSON.stringify(out);
}

describe("het token verlaat de server alleen naar Expo", () => {
  it("met elke soort fout: niet in een log, mail, antwoord, andere tabel of geplande functie", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await seedPhones(t);
    await register(t, "nora", phone("vreemd"));
    const net = new Net();
    net.foreign.add(phone("vreemd"));
    net.on(P.adam, { ticket: "DeviceNotRegistered" });
    net.on(P.lea, { http: 429 });
    net.on(P.lea2, { http: 500 });
    net.receipt(P.max, { error: "InvalidCredentials" });
    const id = await send(t, w);
    await as.olga(t).mutation(pushApi.sendTest, testArgs(w));
    expectClean("de database bij het begin", await everythingElse(t));
    await runSending(t, net);
    expectClean("de database onderweg", await everythingElse(t));
    await runFor(t, 30 * MINUTE, net);
    await runToEnd(t, net);
    expectClean("de database na afloop", await everythingElse(t));
    expect(net.sends.length).toBeGreaterThan(5);
    expect(net.mails).toHaveLength(1);
    expectClean("de mail", JSON.stringify(net.mails));
    expectClean(
      "een antwoord",
      JSON.stringify([await getMessage(t, id), await as.olga(t).query(pushApi.list, { groupId: w.groups.club })]),
    );
    expectClean("een log", logged.join("\n"));
    // De tekst van het bericht hoort ook niet in een log.
    expect(logged.join("\n")).not.toContain(TITLE);
    expect(logged.join("\n")).not.toContain(BODY);
  });

  it("een geweigerde aanmelding noemt het token niet, en het antwoord van register ook niet", async () => {
    const t = newT();
    await seedWorld(t);
    let text = "";
    try {
      await register(t, "lea", `${P.lea}x`);
    } catch (e) {
      text = `${String(e)} ${JSON.stringify((e as { data?: unknown }).data)}`;
    }
    expect(text).toContain("TOKEN_INVALID");
    expectClean("de fout", text);
    expectClean("het aanmeld-id", await register(t, "lea", P.lea));
    expectClean("een log", logged.join("\n"));
  });

  it("afmelden met een token in plaats van een aanmeld-id doet niets", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await seedPhones(t);
    expect(await t.mutation(pushApi.unregister, { registrationId: P.lea })).toBeNull();
    expect((await as.olga(t).query(pushApi.reach, { groupId: w.groups.club })).reachable).toBe(3);
  });

  it("een netwerkfout of een ontbrekende sleutel: geen sleutel en geen token in een log of mail", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await seedPhones(t);
    const net = new Net();
    for (const p of Object.values(P)) net.on(p, "network");
    await send(t, w);
    await runToEnd(t, net);
    for (const p of Object.values(P)) net.on(p, { http: 401, code: "UNAUTHORIZED" });
    await send(t, w);
    await runToEnd(t, net);
    expect(net.mails).toHaveLength(2);
    expectClean("een mail", JSON.stringify(net.mails));
    expectClean("een log", logged.join("\n"));
  });
});
