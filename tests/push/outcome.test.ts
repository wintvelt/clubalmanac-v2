import { describe, expect, it, vi } from "vitest";
import { api } from "../../convex/_generated/api";
import { withUser } from "../_helpers/auth";
import {
  as,
  BODY,
  counts,
  getMessage,
  HOUR,
  loseScheduled,
  MINUTE,
  Net,
  newT,
  P,
  phone,
  pushApi,
  register,
  rowsOf,
  runFor,
  runSending,
  runToEnd,
  runToEndAfterCrash,
  seedPhones,
  seedWorld,
  send,
  sendArgs,
  sweep,
  testArgs,
  TITLE,
  usePushEnv,
  WEBMASTER,
  type MessageId,
  type R,
  type SendBehaviour,
  type T,
} from "./_push";

// WP59 invariant 7, 8, 9 en 13, §A6 — wat Expo antwoordt, wat de oprichter
// dan ziet, wanneer een telefoon verdwijnt en wanneer de webmaster mail krijgt.

usePushEnv();

const tokensLeft = async (t: T) => (await rowsOf(t, "pushDevices")).length;

/** Een bericht met de vier standaardtelefoons, tot het klaar is. */
async function full(setup: (net: Net) => void) {
  const t = newT();
  const w = await seedWorld(t);
  await seedPhones(t);
  const net = new Net();
  setup(net);
  const messageId = await send(t, w);
  await runToEnd(t, net);
  return { t, w, net, messageId, message: await getMessage(t, messageId) };
}

describe("de stand van een bericht (invariant 8, 9)", () => {
  it("sending, dan checking, dan done; 'aangenomen' pas na het ontvangstbewijs", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await seedPhones(t);
    const net = new Net();
    const id = await send(t, w);
    expect(await getMessage(t, id)).toMatchObject({ status: "sending", total: 4, accepted: 0 });
    await runSending(t, net);
    expect(await getMessage(t, id)).toMatchObject({ status: "checking", total: 4, accepted: 0, failed: 0, unknown: 0 });
    await runFor(t, 12 * MINUTE, net);
    expect(net.requests("getReceipts")).toHaveLength(0);
    await runFor(t, 10 * MINUTE, net);
    expect(await getMessage(t, id)).toMatchObject({ status: "done", total: 4, accepted: 4, problem: null });
    expect(net.mails).toEqual([]);
  });

  it("alles door elkaar: elk antwoord in zijn eigen teller, samen het totaal", async () => {
    const { net, message } = await full((n) => {
      n.on(P.adam, { ticket: "DeviceNotRegistered" });
      n.on(P.lea, { http: 503 });
      n.receipt(P.lea2, { error: "MessageRateExceeded" });
    });
    expect(message).toMatchObject({ status: "done", total: 4, accepted: 1, failed: 2, unknown: 1, problem: null });
    expect(net.mails).toEqual([]); // er kwam iets aan, en het is geen fout van ons
  });

  it("na afloop staat er per telefoon niets meer", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await seedPhones(t);
    const net = new Net();
    await send(t, w);
    await runSending(t, net);
    expect((await rowsOf(t, "pushDeliveries")).length).toBeGreaterThan(0);
    await runToEnd(t, net);
    expect(await rowsOf(t, "pushDeliveries")).toEqual([]);
    expect(await tokensLeft(t)).toBe(5);
  });
});

describe("onduidelijk: nooit opnieuw (invariant 7)", () => {
  const cases: Array<[string, SendBehaviour]> = [
    ["500", { http: 500 }],
    ["503", { http: 503 }],
    ["504", { http: 504 }],
    ["een netwerkfout", "network"],
    ["geen antwoord (time-out)", "hang"],
    ["200 met onleesbare inhoud", "garbage"],
    ["een ticket zonder id", "no-id"],
  ];
  for (const [label, behaviour] of cases) {
    it(`${label}: één poging, geteld als onbekend; de andere telefoons gaan gewoon door`, async () => {
      const { net, message, t } = await full((n) => n.on(P.lea, behaviour));
      expect(net.sends.filter((m) => m.to === P.lea)).toHaveLength(1);
      expect(counts(message)).toEqual({ total: 4, accepted: 3, failed: 0, unknown: 1 });
      expect(message.status).toBe("done");
      expect(await tokensLeft(t)).toBe(5);
    });
  }

  it("alles onbekend: NONE_ACCEPTED, met een mail", async () => {
    const { net, message } = await full((n) => {
      for (const p of [P.adam, P.lea, P.lea2, P.max]) n.on(p, "network");
    });
    expect(net.sends).toHaveLength(4);
    expect(message).toMatchObject({ status: "done", accepted: 0, failed: 0, unknown: 4, problem: "NONE_ACCEPTED" });
    expect(net.mails).toHaveLength(1);
  });
});

describe("429: zeker geweigerd, dus opnieuw", () => {
  it("twee keer 429, dan ok: drie pogingen met oplopende wachttijd, één keer aangenomen", async () => {
    const { net, message } = await full((n) => n.on(P.lea, { http: 429 }, { http: 429 }, "ok"));
    expect(net.sends.filter((m) => m.to === P.lea)).toHaveLength(3);
    expect(net.sends).toHaveLength(6);
    expect(counts(message)).toEqual({ total: 4, accepted: 4, failed: 0, unknown: 0 });
  });

  it("de wachttijd loopt op", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await register(t, "max", P.max);
    const net = new Net();
    net.on(P.max, { http: 429 });
    await send(t, w);
    await runToEnd(t, net);
    const at = net.requests("send").map((r) => r.at);
    const gaps = at.slice(1).map((x, i) => x - at[i]!);
    expect(gaps.length).toBeGreaterThan(0);
    expect(gaps[0]).toBeGreaterThanOrEqual(1000);
    for (let i = 1; i < gaps.length; i++) expect(gaps[i]).toBeGreaterThan(gaps[i - 1]!);
  });

  it("blijft 429: hooguit 4 pogingen binnen een uur, dan mislukt", async () => {
    const start = Date.now();
    const { net, message } = await full((n) => n.on(P.lea, { http: 429 }));
    const tries = net.sends.filter((m) => m.to === P.lea);
    expect(tries.length).toBeGreaterThan(1);
    expect(tries.length).toBeLessThanOrEqual(4);
    expect(Math.max(...net.requests("send").map((r) => r.at)) - start).toBeLessThanOrEqual(HOUR);
    expect(counts(message)).toEqual({ total: 4, accepted: 3, failed: 1, unknown: 0 });
  });

  it("429 en dan een 5xx: onbekend, en dan niet opnieuw", async () => {
    const { net, message } = await full((n) => n.on(P.lea, { http: 429 }, { http: 502 }, "ok"));
    expect(net.sends.filter((m) => m.to === P.lea)).toHaveLength(2);
    expect(counts(message)).toEqual({ total: 4, accepted: 3, failed: 0, unknown: 1 });
  });
});

describe("zeker mislukt", () => {
  it("400: één poging, mislukt", async () => {
    const { net, message } = await full((n) => n.on(P.lea, { http: 400, code: "VALIDATION_ERROR" }));
    expect(net.sends).toHaveLength(4);
    expect(counts(message)).toEqual({ total: 4, accepted: 3, failed: 1, unknown: 0 });
  });

  it("een token van een ander project houdt de andere telefoons niet tegen (A1.2)", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await seedPhones(t);
    await register(t, "nora", phone("vreemd"));
    const net = new Net();
    net.foreign.add(phone("vreemd"));
    const id = await send(t, w);
    await runToEnd(t, net);
    expect(counts(await getMessage(t, id))).toEqual({ total: 5, accepted: 4, failed: 1, unknown: 0 });
  });
});

describe("een telefoon die niet meer bestaat (invariant 13)", () => {
  it("volgens het ticket: meteen weg, geteld als mislukt", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await seedPhones(t);
    const net = new Net();
    net.on(P.lea, { ticket: "DeviceNotRegistered" });
    await send(t, w);
    await runSending(t, net);
    expect(await tokensLeft(t)).toBe(4);
    await send(t, w);
    await runSending(t, net);
    expect(net.sends.filter((m) => m.to === P.lea)).toHaveLength(1);
  });

  it("volgens het ontvangstbewijs: weg, geteld als mislukt", async () => {
    const { t, message } = await full((n) => n.receipt(P.lea, { error: "DeviceNotRegistered" }));
    expect(counts(message)).toEqual({ total: 4, accepted: 3, failed: 1, unknown: 0 });
    expect(await tokensLeft(t)).toBe(4);
  });

  it("na het versturen opnieuw aangemeld (app opnieuw geïnstalleerd, zelfde token): de aanmelding blijft (A1.11)", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await register(t, "lea", P.lea);
    const net = new Net();
    net.receipt(P.lea, { error: "DeviceNotRegistered" });
    const id = await send(t, w);
    await runSending(t, net);
    await register(t, "lea", P.lea);
    await runToEnd(t, net);
    expect(await getMessage(t, id)).toMatchObject({ status: "done", failed: 1 });
    expect(await tokensLeft(t)).toBe(1);
  });

  it("een andere fout laat de telefoon staan", async () => {
    const { t } = await full((n) => {
      n.on(P.lea, { ticket: "MessageTooBig" });
      n.receipt(P.max, { error: "MessageRateExceeded" });
    });
    expect(await tokensLeft(t)).toBe(5);
  });

  it("afgemeld tussen versturen en ontvangstbewijs: telt gewoon mee", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const reg = await seedPhones(t);
    const net = new Net();
    const id = await send(t, w);
    await runSending(t, net);
    await t.mutation(pushApi.unregister, { registrationId: reg.max });
    await runToEnd(t, net);
    expect(counts(await getMessage(t, id))).toEqual({ total: 4, accepted: 4, failed: 0, unknown: 0 });
  });
});

describe("ontvangstbewijzen", () => {
  it("een storing bij het ophalen: later opnieuw, zonder opnieuw te versturen", async () => {
    const { net, message } = await full((n) => {
      n.receiptsHttp = [500, 429];
    });
    expect(net.sends).toHaveLength(4);
    expect(counts(message)).toEqual({ total: 4, accepted: 4, failed: 0, unknown: 0 });
  });

  it("nooit een bewijs: na 24 uur onbekend, met hooguit 10 aanroepen", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await seedPhones(t);
    const net = new Net();
    net.receipt(P.lea, "missing");
    const id = await send(t, w);
    await runFor(t, 20 * HOUR, net);
    expect(await getMessage(t, id)).toMatchObject({ status: "checking", accepted: 3, unknown: 0 });
    await runToEnd(t, net);
    expect(await getMessage(t, id)).toMatchObject({ status: "done", accepted: 3, failed: 0, unknown: 1 });
    expect(net.requests("getReceipts").length).toBeLessThanOrEqual(10);
    expect(net.sends).toHaveLength(4);
  });
});

describe("de sleutel van Expo", () => {
  for (const value of [undefined, "", "   "]) {
    it(`EXPO_ACCESS_TOKEN ${value === undefined ? "ontbreekt" : JSON.stringify(value)}: geen verzoek aan Expo, NOT_CONFIGURED, één mail`, async () => {
      const t = newT();
      const w = await seedWorld(t);
      await seedPhones(t);
      if (value === undefined) delete process.env.EXPO_ACCESS_TOKEN;
      else process.env.EXPO_ACCESS_TOKEN = value;
      const net = new Net();
      const id = await send(t, w);
      await runSending(t, net);
      expect(await getMessage(t, id)).toMatchObject({ status: "done", total: 4, failed: 4, problem: "NOT_CONFIGURED" });
      await runToEnd(t, net);
      expect(net.expo).toEqual([]);
      expect(net.mails).toHaveLength(1);
    });
  }

  for (const [label, reply] of [
    ["401", { http: 401, code: "UNAUTHORIZED" }],
    ["403", { http: 403, code: "FORBIDDEN" }],
    ["400 met UNAUTHORIZED", { http: 400, code: "UNAUTHORIZED" }],
  ] as const) {
    it(`Expo weigert hem (${label}): mislukt, NOT_CONFIGURED, één mail, geen herhaling`, async () => {
      const { net, message } = await full((n) => {
        for (const p of [P.adam, P.lea, P.lea2, P.max]) n.on(p, reply);
      });
      expect(message).toMatchObject({ status: "done", total: 4, failed: 4, problem: "NOT_CONFIGURED" });
      expect(net.sends.length).toBeLessThanOrEqual(4);
      expect(net.mails).toHaveLength(1);
    });
  }
});

describe("mail aan de webmaster (invariant 8)", () => {
  const recipients = (m: R) => (m.To as Array<{ Email: string }>).map((x) => x.Email);

  it("geen enkele telefoon aangenomen: één mail, zonder titel, tekst, naam, groep of token", async () => {
    const { net, messageId, message } = await full((n) => {
      for (const p of [P.adam, P.lea, P.lea2, P.max]) n.receipt(p, { error: "DeviceNotRegistered" });
    });
    expect(message.problem).toBe("NONE_ACCEPTED");
    expect(net.mails).toHaveLength(1);
    expect(recipients(net.mails[0]!)).toEqual([WEBMASTER]);
    const text = JSON.stringify(net.mails[0]);
    expect(text).toContain(messageId);
    expect(text).toContain("DeviceNotRegistered");
    for (const secret of [TITLE, BODY, "De Club", "Naam lea", "PushToken", P.lea]) expect(text).not.toContain(secret);
  });

  for (const error of ["InvalidCredentials", "MismatchSenderId"]) {
    it(`${error} bij één telefoon: een mail, ook al kwam de rest aan`, async () => {
      const { net, message } = await full((n) => n.receipt(P.max, { error }));
      expect(message).toMatchObject({ accepted: 3, failed: 1, problem: null });
      expect(net.mails).toHaveLength(1);
      expect(JSON.stringify(net.mails[0])).toContain(error);
    });
  }

  it("alles aangekomen, of één telefoon weg: geen mail", async () => {
    expect((await full(() => {})).net.mails).toEqual([]);
    expect((await full((n) => n.receipt(P.max, { error: "DeviceNotRegistered" }))).net.mails).toEqual([]);
  });

  it("een proef die mislukt: geen mail, wel de uitkomst", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await seedPhones(t);
    delete process.env.EXPO_ACCESS_TOKEN;
    const net = new Net();
    const id = await as.olga(t).mutation(pushApi.sendTest, testArgs(w));
    await runToEnd(t, net);
    expect(await getMessage(t, id)).toMatchObject({ status: "done", failed: 1, problem: "NOT_CONFIGURED" });
    expect(net.mails).toEqual([]);
  });

  it("geen WEBMASTER_EMAILS, of Mailjet niet ingesteld: de uitkomst klopt toch", async () => {
    for (const name of ["WEBMASTER_EMAILS", "MAILJET_API_KEY"]) {
      const t = newT();
      const w = await seedWorld(t);
      await seedPhones(t);
      const kept = process.env[name];
      delete process.env[name];
      delete process.env.EXPO_ACCESS_TOKEN;
      const net = new Net();
      const id = await send(t, w);
      await runToEnd(t, net);
      expect(await getMessage(t, id)).toMatchObject({ status: "done", problem: "NOT_CONFIGURED" });
      process.env[name] = kept;
    }
  });
});

describe("het vangnet: niets blijft hangen en niets gaat dubbel (§A6, PB1)", () => {
  async function lost(before: (t: T, net: Net) => Promise<void>): Promise<{ t: T; net: Net; id: MessageId }> {
    const t = newT();
    const w = await seedWorld(t);
    await seedPhones(t);
    const net = new Net();
    const id = await send(t, w);
    await before(t, net);
    await loseScheduled(t);
    return { t, net, id };
  }

  it("de server viel uit vóór het versturen: na een uur mislukt, niet alsnog verstuurd", async () => {
    const { t, net, id } = await lost(async () => {});
    await runFor(t, 30 * MINUTE, net);
    await sweep(t);
    expect((await getMessage(t, id)).status).toBe("sending");
    await runToEnd(t, net);
    expect(net.sends).toEqual([]);
    expect(await getMessage(t, id)).toMatchObject({ status: "done", total: 4, failed: 4, problem: "NONE_ACCEPTED" });
    expect(net.mails).toHaveLength(1);
  });

  it("de server viel uit na het versturen: binnen 26 uur klaar, zonder tweede melding", async () => {
    const { t, net, id } = await lost((t, net) => runSending(t, net));
    await runToEnd(t, net);
    const message = await getMessage(t, id);
    expect(message.status).toBe("done");
    expect(message.failed).toBe(0);
    expect(message.accepted + message.unknown).toBe(4);
    expect(net.sends).toHaveLength(4);
    expect(await rowsOf(t, "pushDeliveries")).toEqual([]);
  });

  it("de server stopt midden in een verzoek: onbekend en niet mislukt, want Expo kan het hebben", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await register(t, "max", P.max);
    const net = new Net();
    net.on(P.max, "crash");
    const id = await send(t, w);
    await runToEndAfterCrash(t, net);
    expect(net.sends).toHaveLength(1);
    expect(await getMessage(t, id)).toMatchObject({ status: "done", total: 1, accepted: 0, failed: 0, unknown: 1 });
  });

  it("de server viel uit tijdens een wachttijd na 429: niet later dan een uur alsnog verstuurd", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await register(t, "max", P.max);
    const net = new Net();
    net.on(P.max, { http: 429 }, "ok");
    const id = await send(t, w);
    await runFor(t, 1, net);
    await loseScheduled(t);
    await runToEnd(t, net);
    const at = net.requests("send").map((r) => r.at);
    expect(Math.max(...at) - at[0]!).toBeLessThanOrEqual(HOUR);
    expect((await getMessage(t, id)).status).toBe("done");
  });

  it("het vangnet raakt een bericht dat gewoon loopt niet aan", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await seedPhones(t);
    const net = new Net();
    const id = await send(t, w);
    await sweep(t);
    await runSending(t, net);
    await sweep(t);
    expect(await getMessage(t, id)).toMatchObject({ status: "checking", total: 4, failed: 0, unknown: 0 });
    await runToEnd(t, net);
    expect(await getMessage(t, id)).toMatchObject({ status: "done", accepted: 4 });
    expect(net.sends).toHaveLength(4);
  });
});

describe("sleutelprobleem alleen als het er een is (fix-cyclus 1, F2)", () => {
  const refused: SendBehaviour = { http: 401, code: "UNAUTHORIZED" };

  it("één weigering tussen geslaagde telefoons: één mislukt, nooit een problem, geen mail", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await seedPhones(t);
    const net = new Net();
    net.on(P.lea, refused);
    const id = await send(t, w);
    await runSending(t, net);
    expect(await getMessage(t, id)).toMatchObject({ status: "checking", failed: 1, problem: null });
    await runToEnd(t, net);
    expect(await getMessage(t, id)).toMatchObject({ status: "done", total: 4, accepted: 3, failed: 1, problem: null });
    expect(net.mails).toEqual([]);
  });

  it("één weigering en de rest daarna niet aangenomen: toch NOT_CONFIGURED, met één mail", async () => {
    const { net, message } = await full((n) => {
      n.on(P.lea, refused);
      for (const p of [P.adam, P.lea2, P.max]) n.receipt(p, { error: "MessageRateExceeded" });
    });
    expect(message).toMatchObject({ status: "done", failed: 4, problem: "NOT_CONFIGURED" });
    expect(net.mails).toHaveLength(1);
  });

  for (const how of ["geweigerd", "weg"] as const) {
    const breakKey = (net: Net) => {
      if (how === "weg") delete process.env.EXPO_ACCESS_TOKEN;
      else net.receiptsHttp = Array<number>(50).fill(401);
    };
    const fixKey = (net: Net) => {
      process.env.EXPO_ACCESS_TOKEN = "expo-nieuw-niet-echt";
      net.receiptsHttp = [];
    };

    it(`de sleutel is ${how} bij de ontvangstbewijzen: binnen een half uur te zien, en na herstel weer weg`, async () => {
      const t = newT();
      const w = await seedWorld(t);
      await seedPhones(t);
      const net = new Net();
      const id = await send(t, w);
      await runSending(t, net);
      breakKey(net);
      await runFor(t, 29 * MINUTE, net);
      expect(await getMessage(t, id)).toMatchObject({ status: "checking", problem: "NOT_CONFIGURED", failed: 0, unknown: 0 });
      expect((await as.olga(t).query(pushApi.list, { groupId: w.groups.club }))[0]!.problem).toBe("NOT_CONFIGURED");
      fixKey(net);
      await runToEnd(t, net);
      expect(await getMessage(t, id)).toMatchObject({ status: "done", accepted: 4, unknown: 0, problem: null });
      expect(net.mails).toEqual([]);
      expect(net.sends).toHaveLength(4);
    });

    it(`de sleutel blijft ${how}: na een dag onbekend, NOT_CONFIGURED, één mail`, async () => {
      const t = newT();
      const w = await seedWorld(t);
      await seedPhones(t);
      const net = new Net();
      const id = await send(t, w);
      await runSending(t, net);
      breakKey(net);
      await runToEnd(t, net);
      expect(await getMessage(t, id)).toMatchObject({ status: "done", unknown: 4, problem: "NOT_CONFIGURED" });
      expect(net.mails).toHaveLength(1);
      expect(net.sends).toHaveLength(4);
    });

    it(`er is al een telefoon aangenomen en dan is de sleutel ${how}: geen problem, geen mail`, async () => {
      const t = newT();
      const w = await seedWorld(t);
      await seedPhones(t);
      const net = new Net();
      net.receipt(P.lea, "missing");
      const id = await send(t, w);
      await runFor(t, 25 * MINUTE, net);
      expect(await getMessage(t, id)).toMatchObject({ accepted: 3 });
      breakKey(net);
      await runFor(t, 2 * HOUR, net);
      expect(await getMessage(t, id)).toMatchObject({ status: "checking", problem: null });
      await runToEnd(t, net);
      expect(await getMessage(t, id)).toMatchObject({ status: "done", accepted: 3, unknown: 1, problem: null });
      expect(net.mails).toEqual([]);
    });
  }
});

describe("de mails (fix-cyclus 1, F3)", () => {
  it("elke telefoon viel af (total 0): done zonder problem en zonder mail", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const reg = await seedPhones(t);
    const net = new Net();
    const id = await send(t, w);
    for (const r of [reg.adam, reg.lea, reg.lea2, reg.max]) await t.mutation(pushApi.unregister, { registrationId: r });
    await runToEnd(t, net);
    expect(await getMessage(t, id)).toMatchObject({ status: "done", total: 0, failed: 0, unknown: 0, problem: null });
    expect(net.sends).toEqual([]);
    expect(net.mails).toEqual([]);
  });

  it("hooguit 3 in 24 uur; de rest staat in het log; een andere groep en een verwijderde groep veranderen dat niet", async () => {
    const logged: string[] = [];
    for (const level of ["log", "info", "warn", "error"] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void logged.push(args.map(String).join(" ")));
    }
    const t = newT();
    const w = await seedWorld(t);
    await seedPhones(t);
    delete process.env.EXPO_ACCESS_TOKEN;
    const net = new Net();
    const ids: MessageId[] = [];
    for (let i = 0; i < 5; i++) ids.push(await send(t, w)); // tegelijk klaar
    await runFor(t, HOUR, net);
    expect(net.mails).toHaveLength(3);
    for (const id of ids) {
      expect(logged.join("\n") + JSON.stringify(net.mails), `bericht ${id} staat nergens`).toContain(id);
    }
    const inLog = ids.filter((id) => !JSON.stringify(net.mails).includes(id));
    expect(inLog).toHaveLength(2);
    for (const id of inLog) expect(logged.join("\n")).toContain(id);
    expect(logged.join("\n")).not.toContain(TITLE);

    await as.olga(t).mutation(api.groups.remove, { groupId: w.groups.club });
    await sweep(t);
    await as.piet(t).mutation(pushApi.send, sendArgs(w, { groupId: w.groups.other }));
    await runFor(t, HOUR, net);
    expect(net.mails).toHaveLength(3);

    await runFor(t, 23 * HOUR, net); // de eerste drie tellen niet meer
    await sweep(t);
    await as.piet(t).mutation(pushApi.send, sendArgs(w, { groupId: w.groups.other }));
    await runFor(t, HOUR, net);
    expect(net.mails).toHaveLength(4);
  });
});

describe("het vangnet met veel open berichten (fix-cyclus 1, F6)", () => {
  it("berichten die nog gewoon wachten houden een later bericht dat hangt niet tegen, en alles komt klaar", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await register(t, "lea", P.lea);
    const net = new Net();
    net.receipt(P.lea, "missing");
    const now = Date.now();
    // 42 groepen met 5 berichten: meer dan één ronde, en ruim boven de grens van één transactie per stuk.
    const groups = await t.run(async (ctx) => {
      const out = [];
      for (let i = 0; i < 42; i++) {
        const founder = await ctx.db.insert("users", {
          subject: `user_o${i}`, email: `o${i}@x.com`, name: `Oprichter ${i}`, photoCount: 0, photoLimit: 100, createdAt: now,
        });
        const groupId = await ctx.db.insert("groups", { name: `Groep ${i}`, createdBy: founder, createdAt: now });
        await ctx.db.insert("memberships", { userId: founder, groupId, role: "admin", joinedAt: now });
        await ctx.db.insert("memberships", { userId: w.users.lea, groupId, role: "member", joinedAt: now });
        out.push({ groupId, founder: `user_o${i}` });
      }
      return out;
    });
    for (const g of groups) {
      for (let i = 0; i < 5; i++) await withUser(t, g.founder).mutation(pushApi.send, sendArgs(w, { groupId: g.groupId }));
    }
    await runSending(t, net);
    expect(net.sends).toHaveLength(210);
    const late = await send(t, w);
    await loseScheduled(t); // ook de rondes voor de ontvangstbewijzen
    await runFor(t, 2 * HOUR, net);
    await sweep(t);
    await runFor(t, MINUTE, net);
    expect(await getMessage(t, late)).toMatchObject({ status: "done", failed: 1 });

    await runFor(t, 23 * HOUR, net);
    await sweep(t);
    await runFor(t, MINUTE, net);
    let open = 0;
    for (const g of groups) {
      const list = await withUser(t, g.founder).query(pushApi.list, { groupId: g.groupId });
      open += list.filter((m) => m.status !== "done").length;
    }
    expect(open).toBe(0);
    expect(net.sends).toHaveLength(210);
    expect(net.mails.length).toBeLessThanOrEqual(3);
  }, 60_000);
});
