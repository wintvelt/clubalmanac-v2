import { describe, expect, it } from "vitest";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { seedMember } from "../_helpers/membership";
import {
  as,
  codeOf,
  DAY,
  expectCode,
  getMessage,
  HOUR,
  MINUTE,
  Net,
  newT,
  P,
  pushApi,
  register,
  rowsOf,
  runFor,
  runSending,
  seedPhones,
  seedWorld,
  send,
  sendArgs,
  sweep,
  testArgs,
  TITLE,
  BODY,
  usePushEnv,
  type MessageId,
  type T,
  type Target,
  type Who,
  type World,
} from "./_push";

// WP59 invariant 1, 5, 11, 12 en §A2, §A4, §A8 — wie mag wat, het doel, de
// tekst, de grenzen, het aantal bereikbare leden en de lijst.

usePushEnv();

/** Elke functie met een groep of bericht, aangeroepen door `who`. */
function calls(t: T, w: World, messageId: MessageId, who: Who): Record<string, () => Promise<unknown>> {
  const c = as[who](t);
  return {
    reach: () => c.query(pushApi.reach, { groupId: w.groups.club }),
    list: () => c.query(pushApi.list, { groupId: w.groups.club }),
    get: () => c.query(pushApi.get, { messageId }),
    send: () => c.mutation(pushApi.send, sendArgs(w)),
    sendTest: () => c.mutation(pushApi.sendTest, testArgs(w)),
  };
}

describe("alleen de oprichter (invariant 1)", () => {
  for (const [who, code] of [
    ["adam", "NOT_ALLOWED"], // admin
    ["lea", "NOT_ALLOWED"], // lid
    ["carol", "NOT_MEMBER"],
    ["piet", "NOT_MEMBER"], // oprichter van een andere groep
    ["wm", "NOT_MEMBER"], // de webmaster is geen uitzondering
  ] as const) {
    it(`${who}: ${code} op reach, list, get, send en sendTest; er gaat niets weg`, async () => {
      const t = newT();
      const w = await seedWorld(t);
      await seedPhones(t);
      await register(t, "piet", "ExponentPushToken[piet]");
      const net = new Net();
      const messageId = await send(t, w);
      await runSending(t, net);
      const before = net.sends.length;
      for (const [name, call] of Object.entries(calls(t, w, messageId, who))) {
        expect(await codeOf(call()), name).toBe(code);
      }
      await runSending(t, net);
      expect(net.sends).toHaveLength(before);
      expect(await rowsOf(t, "pushMessages")).toHaveLength(1);
    });
  }

  it("uitgelogd: een fout op alles", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await seedPhones(t);
    const messageId = await send(t, w);
    await expect(t.query(pushApi.reach, { groupId: w.groups.club })).rejects.toThrow(/ingelogd/i);
    await expect(t.query(pushApi.list, { groupId: w.groups.club })).rejects.toThrow(/ingelogd/i);
    await expect(t.query(pushApi.get, { messageId })).rejects.toThrow(/ingelogd/i);
    await expect(t.mutation(pushApi.send, sendArgs(w))).rejects.toThrow(/ingelogd/i);
    await expect(t.mutation(pushApi.sendTest, testArgs(w))).rejects.toThrow(/ingelogd/i);
  });

  it("een groep of bericht dat niet (meer) bestaat: NOT_MEMBER", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await seedPhones(t);
    const messageId = await send(t, w);
    await as.olga(t).mutation(api.groups.remove, { groupId: w.groups.club });
    for (const [name, call] of Object.entries(calls(t, w, messageId, "olga"))) {
      expect(await codeOf(call()), name).toBe("NOT_MEMBER");
    }
  });

  it("na overdragen: de nieuwe oprichter ziet en stuurt, de oude niet meer", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await seedPhones(t);
    const messageId = await send(t, w);
    await as.olga(t).mutation(api.groups.transferFounder, { groupId: w.groups.club, userId: w.users.lea });
    for (const [name, call] of Object.entries(calls(t, w, messageId, "olga"))) {
      expect(await codeOf(call()), name).toBe("NOT_ALLOWED");
    }
    expect((await as.lea(t).query(pushApi.list, { groupId: w.groups.club })).map((m) => m._id)).toEqual([messageId]);
    expect((await as.lea(t).query(pushApi.get, { messageId }))._id).toBe(messageId);
    await as.lea(t).mutation(pushApi.send, sendArgs(w));
  });
});

describe("het doel (invariant 5)", () => {
  it("een film, album of afrekening van een andere groep, ook een waar de oprichter lid van is: TARGET_NOT_FOUND", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await seedPhones(t);
    const targets: Target[] = [
      { kind: "film", id: w.otherFilm },
      { kind: "album", id: w.otherAlbum },
      { kind: "event", id: w.otherEvent },
    ];
    await t.run(async (ctx) => {
      await ctx.db.insert("memberships", {
        userId: w.users.olga, groupId: w.groups.other, role: "member", joinedAt: Date.now(),
      });
    });
    for (const target of targets) {
      await expectCode(send(t, w, { target }), "TARGET_NOT_FOUND");
      await expectCode(as.olga(t).mutation(pushApi.sendTest, testArgs(w, { target })), "TARGET_NOT_FOUND");
    }
    expect(await rowsOf(t, "pushMessages")).toEqual([]);
  });

  it("een doel dat niet meer bestaat: TARGET_NOT_FOUND", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await seedPhones(t);
    await t.run(async (ctx) => {
      for (const id of [w.film, w.album, w.event]) await ctx.db.delete(id);
    });
    await expectCode(send(t, w, { target: { kind: "film", id: w.film } }), "TARGET_NOT_FOUND");
    await expectCode(send(t, w, { target: { kind: "album", id: w.album } }), "TARGET_NOT_FOUND");
    await expectCode(send(t, w, { target: { kind: "event", id: w.event } }), "TARGET_NOT_FOUND");
  });

  it("een id van een andere soort, een vrije link of een extra veld: geweigerd, niets bewaard", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await seedPhones(t);
    const wrong = [
      { kind: "film", id: w.album },
      { kind: "album", id: w.film as string },
      { kind: "url", id: "https://voorbeeld.nl" },
      { kind: "group", url: "https://voorbeeld.nl" },
      { kind: "group", id: w.groups.other },
    ] as unknown as Target[];
    for (const target of wrong) await expect(send(t, w, { target }), JSON.stringify(target)).rejects.toThrow();
    expect(await rowsOf(t, "pushMessages")).toEqual([]);
  });
});

describe("titel en tekst (§A4)", () => {
  const cases: Array<[string, { title?: string; body?: string }, string]> = [
    ["lege titel", { title: "" }, "TITLE_REQUIRED"],
    ["titel met alleen spaties", { title: " \u00a0 " }, "TITLE_REQUIRED"],
    ["titel van 51 tekens", { title: "a".repeat(51) }, "TITLE_TOO_LONG"],
    ["titel van 51 emoji", { title: "\u{1F3AC}".repeat(51) }, "TITLE_TOO_LONG"],
    ["titel met een regeleinde", { title: "een\ntwee" }, "TITLE_INVALID"],
    ["titel die de leesrichting omdraait", { title: "film \u202egpj" }, "TITLE_INVALID"],
    ["titel met een onzichtbaar teken", { title: "fi\u200blm" }, "TITLE_INVALID"],
    ["titel met halve Unicode", { title: "film \ud83c" }, "TITLE_INVALID"],
    ["lege tekst", { body: "" }, "BODY_REQUIRED"],
    ["tekst met alleen regeleinden", { body: "\n\r\n " }, "BODY_REQUIRED"],
    ["tekst van 201 tekens", { body: "a".repeat(201) }, "BODY_TOO_LONG"],
    ["tekst met een tab", { body: "een\ttwee" }, "BODY_INVALID"],
    ["tekst met een losse \\r", { body: "een\rtwee" }, "BODY_INVALID"],
    ["tekst met een onzichtbaar teken op regel twee", { body: "een\ntw\u200bee" }, "BODY_INVALID"],
    ["tekst met halve Unicode", { body: "film \udfac" }, "BODY_INVALID"],
  ];
  for (const [label, over, code] of cases) {
    it(`${label}: ${code}, bij een bericht en bij een proef`, async () => {
      const t = newT();
      const w = await seedWorld(t);
      await seedPhones(t);
      await expectCode(send(t, w, over), code);
      await expectCode(as.olga(t).mutation(pushApi.sendTest, testArgs(w, over)), code);
      expect(await rowsOf(t, "pushMessages")).toEqual([]);
    });
  }

  it("de grens zelf mag, geteld in tekens en niet in bytes; randen eraf; \\r\\n wordt \\n", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await seedPhones(t);
    const net = new Net();
    const title = "\u{1F3AC}".repeat(50);
    await send(t, w, { title: `  ${title} `, body: ` ${"b".repeat(100)}\r\n${"c".repeat(99)}\n` });
    await runSending(t, net);
    expect(net.sends[0]!.title).toBe(title);
    expect(net.sends[0]!.body).toBe(`${"b".repeat(100)}\n${"c".repeat(99)}`);
  });

  it("de langste titel en tekst, met alleen emoji: onder de 4096 bytes van Apple en Google", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await seedPhones(t);
    const net = new Net();
    await send(t, w, {
      title: "\u{1F3AC}".repeat(50),
      body: "\u{1F3AC}".repeat(200),
      target: { kind: "film", id: w.film },
    });
    await runSending(t, net);
    expect(new TextEncoder().encode(JSON.stringify(net.sends[0])).byteLength).toBeLessThan(3000);
  });

  it("een lege of te lange requestId: REQUEST_INVALID", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await seedPhones(t);
    await expectCode(send(t, w, { requestId: "" }), "REQUEST_INVALID");
    await expectCode(send(t, w, { requestId: "r".repeat(101) }), "REQUEST_INVALID");
  });
});

describe("de volgorde van de controles (§A2)", () => {
  it("toegang vóór tekst, tekst vóór doel, doel vóór ontvangers", async () => {
    const t = newT();
    const w = await seedWorld(t); // niemand heeft een telefoon
    const bad: Target = { kind: "film", id: w.otherFilm };
    await expectCode(as.lea(t).mutation(pushApi.send, sendArgs(w, { title: "", target: bad })), "NOT_ALLOWED");
    await expectCode(as.carol(t).mutation(pushApi.send, sendArgs(w, { title: "", target: bad })), "NOT_MEMBER");
    await expectCode(send(t, w, { title: "", target: bad }), "TITLE_REQUIRED");
    await expectCode(send(t, w, { target: bad }), "TARGET_NOT_FOUND");
    await expectCode(send(t, w), "NO_RECIPIENTS");
  });
});

describe("niemand bereikbaar", () => {
  it("alleen de oprichter heeft een telefoon: een bericht geeft NO_RECIPIENTS, een proef lukt", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await register(t, "olga", P.olga);
    await expectCode(send(t, w), "NO_RECIPIENTS");
    expect(await as.olga(t).query(pushApi.list, { groupId: w.groups.club })).toEqual([]);
    await as.olga(t).mutation(pushApi.sendTest, testArgs(w));
  });

  it("de oprichter heeft zelf geen telefoon: een proef geeft NO_RECIPIENTS, een bericht lukt", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await register(t, "lea", P.lea);
    await expectCode(as.olga(t).mutation(pushApi.sendTest, testArgs(w)), "NO_RECIPIENTS");
    await send(t, w);
  });
});

describe("het aantal per dag (invariant 12)", () => {
  it("5 berichten in 24 uur, glijdend; het zesde geeft DAILY_LIMIT en gaat niet weg", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await register(t, "lea", P.lea);
    const net = new Net();
    for (let i = 0; i < 5; i++) {
      await send(t, w);
      await runFor(t, HOUR, net);
    }
    await expectCode(send(t, w), "DAILY_LIMIT");
    await runFor(t, 19 * HOUR - MINUTE, net); // 23 u 59 na het eerste
    await expectCode(send(t, w), "DAILY_LIMIT");
    expect(net.sends).toHaveLength(5);
    await runFor(t, 2 * MINUTE, net);
    await send(t, w);
    await expectCode(send(t, w), "DAILY_LIMIT"); // het tweede telt nog
  });

  it("proeven tellen apart: 20 per dag, en ze kosten geen bericht", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await seedPhones(t);
    new Net();
    for (let i = 0; i < 20; i++) await as.olga(t).mutation(pushApi.sendTest, testArgs(w));
    await expectCode(as.olga(t).mutation(pushApi.sendTest, testArgs(w)), "DAILY_LIMIT");
    for (let i = 0; i < 5; i++) await send(t, w);
    await expectCode(send(t, w), "DAILY_LIMIT");
  });

  it("per groep: een andere groep merkt er niets van; een nieuwe oprichter erft de telling", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await seedPhones(t);
    for (let i = 0; i < 5; i++) await send(t, w);
    await as.piet(t).mutation(pushApi.send, sendArgs(w, { groupId: w.groups.other }));
    await as.olga(t).mutation(api.groups.transferFounder, { groupId: w.groups.club, userId: w.users.lea });
    await expectCode(as.lea(t).mutation(pushApi.send, sendArgs(w)), "DAILY_LIMIT");
  });

  it("een geweigerde aanroep telt niet", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await seedPhones(t);
    for (let i = 0; i < 8; i++) await expectCode(send(t, w, { title: "" }), "TITLE_REQUIRED");
    for (let i = 0; i < 5; i++) await send(t, w);
  });
});

describe("het aantal per afzender, over al zijn groepen (fix-cyclus 1, F3)", () => {
  /** Een nieuwe groep van olga met lea als lid, langs de gewone weg gemaakt. */
  async function ownGroup(t: T, w: World, name: string): Promise<Id<"groups">> {
    const groupId = await as.olga(t).mutation(api.groups.create, { name });
    await seedMember(t, { groupId, userId: w.users.lea });
    return groupId;
  }
  const sendIn = (t: T, w: World, groupId: Id<"groups">) => as.olga(t).mutation(pushApi.send, sendArgs(w, { groupId }));
  const testIn = (t: T, w: World, groupId: Id<"groups">) => as.olga(t).mutation(pushApi.sendTest, testArgs(w, { groupId }));

  async function opened() {
    const t = newT();
    const w = await seedWorld(t);
    await seedPhones(t);
    return { t, w, net: new Net(), a: await ownGroup(t, w, "Een"), b: await ownGroup(t, w, "Twee") };
  }

  it("10 berichten in 24 uur, glijdend; in de derde groep is het op, ook na de opruimronde", async () => {
    const { t, w, net, a, b } = await opened();
    await sendIn(t, w, a);
    await runFor(t, HOUR, net);
    for (let i = 0; i < 4; i++) await sendIn(t, w, a);
    for (let i = 0; i < 5; i++) await sendIn(t, w, b);
    await expectCode(send(t, w), "DAILY_LIMIT");
    await runFor(t, 23 * HOUR - MINUTE, net);
    await sweep(t);
    await expectCode(send(t, w), "DAILY_LIMIT");
    await runFor(t, 2 * MINUTE, net);
    await send(t, w); // het eerste telt niet meer
    await expectCode(send(t, w), "DAILY_LIMIT");
    expect(await as.olga(t).query(pushApi.list, { groupId: w.groups.club })).toHaveLength(1);
  });

  it("een groep steeds weggooien en opnieuw maken helpt niet, voor berichten en voor proeven", async () => {
    const { t, w } = await opened();
    for (let i = 0; i < 10; i++) {
      const g = await ownGroup(t, w, `Wegwerp ${i}`);
      await sendIn(t, w, g);
      await testIn(t, w, g);
      await testIn(t, w, g);
      await as.olga(t).mutation(api.groups.remove, { groupId: g });
    }
    const last = await ownGroup(t, w, "Nog een");
    await expectCode(sendIn(t, w, last), "DAILY_LIMIT");
    await expectCode(testIn(t, w, last), "DAILY_LIMIT");
  });

  it("overdragen en vertrekken helpt niet; de opvolger begint met zijn eigen telling", async () => {
    const { t, w, a, b } = await opened();
    for (const g of [a, b]) {
      for (let i = 0; i < 5; i++) await sendIn(t, w, g);
      await as.olga(t).mutation(api.groups.transferFounder, { groupId: g, userId: w.users.lea });
      await as.olga(t).mutation(api.groups.removeMember, { groupId: g, userId: w.users.olga });
    }
    await expectCode(send(t, w), "DAILY_LIMIT");
    // De groep club heeft nog niets verstuurd, en adam ook niet.
    await as.olga(t).mutation(api.groups.transferFounder, { groupId: w.groups.club, userId: w.users.adam });
    await as.adam(t).mutation(pushApi.send, sendArgs(w));
  });

  it("20 proeven over al zijn groepen; ze kosten geen bericht, en andersom", async () => {
    const { t, w, a, b } = await opened();
    for (let i = 0; i < 10; i++) {
      await testIn(t, w, a);
      await testIn(t, w, b);
    }
    await expectCode(as.olga(t).mutation(pushApi.sendTest, testArgs(w)), "DAILY_LIMIT");
    for (let i = 0; i < 5; i++) await sendIn(t, w, a);
    for (let i = 0; i < 5; i++) await sendIn(t, w, b);
    await expectCode(send(t, w), "DAILY_LIMIT");
  });

  it("tegelijk uit drie groepen: precies 10 gaan door", async () => {
    const { t, w, a, b } = await opened();
    const all = await Promise.allSettled([a, b, w.groups.club].flatMap((g) => Array.from({ length: 5 }, () => sendIn(t, w, g))));
    expect(all.filter((r) => r.status === "fulfilled")).toHaveLength(10);
  });

  it("een bericht dat mislukt of waarvan iedereen afvalt telt; een geweigerde of herhaalde aanroep niet", async () => {
    const { t, w, net, a, b } = await opened();
    const again = sendArgs(w, { groupId: a });
    await as.olga(t).mutation(pushApi.send, again);
    await as.olga(t).mutation(api.groups.removeMember, { groupId: a, userId: w.users.lea });
    await runFor(t, MINUTE, net);
    for (let i = 0; i < 12; i++) await as.olga(t).mutation(pushApi.send, again);
    for (let i = 0; i < 12; i++) await expectCode(send(t, w, { title: "" }), "TITLE_REQUIRED");
    delete process.env.EXPO_ACCESS_TOKEN;
    for (let i = 0; i < 5; i++) await sendIn(t, w, b);
    await runFor(t, MINUTE, net);
    for (let i = 0; i < 4; i++) await send(t, w);
    await expectCode(send(t, w), "DAILY_LIMIT");
  });
});

describe("hoeveel leden bereikbaar zijn (invariant 11)", () => {
  const reach = (t: T, groupId: Id<"groups">) => as.olga(t).query(pushApi.reach, { groupId });

  it("leden, niet telefoons, en zonder de oprichter zelf", async () => {
    const t = newT();
    const w = await seedWorld(t);
    expect(await reach(t, w.groups.club)).toEqual({ members: 4, reachable: 0 });
    await seedPhones(t); // lea heeft er twee
    expect(await reach(t, w.groups.club)).toEqual({ members: 4, reachable: 3 });
  });

  it("een vertrokken lid en een account dat wordt verwijderd tellen niet meer mee", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await seedPhones(t);
    await as.lea(t).mutation(api.groups.removeMember, { groupId: w.groups.club, userId: w.users.lea });
    expect(await reach(t, w.groups.club)).toEqual({ members: 3, reachable: 2 });
    new Net();
    await as.max(t).mutation(api.users.deleteSelf, {}); // de stappen zijn nog niet gelopen
    expect(await reach(t, w.groups.club)).toEqual({ members: 2, reachable: 1 });
  });
});

describe("de lijst en één bericht (§A2)", () => {
  it("precies de velden van het contract, met de naam van het doel", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await seedPhones(t);
    const sentAt = Date.now();
    const expected = (_id: MessageId, target: unknown) => ({
      _id, title: TITLE, body: BODY, target, photo: false, sentAt,
      status: "sending", total: 4, accepted: 0, failed: 0, unknown: 0, problem: null,
    });
    const cases: Array<[Target, unknown]> = [
      [{ kind: "film", id: w.film }, { kind: "film", id: w.film, name: "Proeffilm" }],
      [{ kind: "film", id: w.trailer }, { kind: "film", id: w.trailer, name: "Proeftrailer" }],
      [{ kind: "album", id: w.album }, { kind: "album", id: w.album, name: "Zomer" }],
      [{ kind: "event", id: w.event }, { kind: "event", id: w.event, name: "Clubweekend" }],
      [{ kind: "group" }, { kind: "group", id: null, name: "De Club" }],
    ];
    for (const [target, seen] of cases) {
      const id = await send(t, w, { target });
      expect(await getMessage(t, id)).toEqual(expected(id, seen));
      expect((await as.olga(t).query(pushApi.list, { groupId: w.groups.club })).find((m) => m._id === id)).toEqual(
        expected(id, seen),
      );
    }
  });

  it("nieuwste eerst, hooguit 50, alleen van deze groep, zonder proeven", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await register(t, "lea", P.lea);
    await register(t, "olga", P.olga);
    const net = new Net();
    await as.piet(t).mutation(pushApi.send, sendArgs(w, { groupId: w.groups.other }));
    const ids: MessageId[] = [];
    for (let d = 0; d < 11; d++) {
      await as.olga(t).mutation(pushApi.sendTest, testArgs(w));
      for (let i = 0; i < 5; i++) {
        ids.push(await send(t, w));
        await runFor(t, MINUTE, net);
      }
      await runFor(t, DAY, net);
    }
    const list = await as.olga(t).query(pushApi.list, { groupId: w.groups.club });
    expect(list.map((m) => m._id)).toEqual(ids.reverse().slice(0, 50));
  });

  it("een proef staat niet in de lijst, maar get geeft zijn uitkomst", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await seedPhones(t);
    const messageId = await as.olga(t).mutation(pushApi.sendTest, testArgs(w));
    expect(await as.olga(t).query(pushApi.list, { groupId: w.groups.club })).toEqual([]);
    expect((await getMessage(t, messageId)).total).toBe(1);
  });
});
