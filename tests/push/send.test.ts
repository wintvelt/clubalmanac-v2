import { describe, expect, it, vi } from "vitest";
import { api } from "../../convex/_generated/api";
import { seedMember } from "../_helpers/membership";
import {
  ALL_OTHERS,
  as,
  BODY,
  counts,
  EXPO_KEY,
  getMessage,
  HOUR,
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
  seedPhones,
  seedWorld,
  send,
  sendArgs,
  testArgs,
  TITLE,
  usePushEnv,
  type Target,
} from "./_push";

// WP59 invariant 2, 3, 6, 7 en 10, §A5 en §A6 — wat er naar Expo gaat, naar
// wie, en hooguit één keer.

usePushEnv();

describe("wat er naar Expo gaat (§A5, invariant 6)", () => {
  it("per soort doel precies deze velden, en niets anders", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await register(t, "max", P.max);
    const cases: Array<[Target, string | null]> = [
      [{ kind: "film", id: w.film }, w.film],
      [{ kind: "film", id: w.trailer }, w.trailer],
      [{ kind: "album", id: w.album }, w.album],
      [{ kind: "event", id: w.event }, w.event],
      [{ kind: "group" }, null],
    ];
    for (const [target, id] of cases) {
      const net = new Net();
      const messageId = await send(t, w, { target });
      await runSending(t, net);
      expect(net.sends).toEqual([
        {
          to: P.max,
          title: TITLE,
          body: BODY,
          data: { kind: target.kind, groupId: w.groups.club, id },
          sound: "default",
          priority: "high",
          ttl: 3 * 24 * 60 * 60,
          collapseId: messageId,
          tag: messageId,
        },
      ]);
    }
  });

  it("elk verzoek heeft de sleutel, ook dat voor de ontvangstbewijzen; één telefoon per verzoek (A-keuze 1)", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await seedPhones(t);
    const net = new Net();
    await send(t, w);
    await runToEnd(t, net);
    expect(net.requests("send").map((r) => r.count)).toEqual([1, 1, 1, 1]);
    expect(net.requests("getReceipts").length).toBeGreaterThan(0);
    expect(new Set(net.expo.map((r) => r.auth))).toEqual(new Set([`Bearer ${EXPO_KEY}`]));
  });

  for (const stage of ["dev", undefined]) {
    it(`CLUBALMANAC_STAGE ${stage ?? "ontbreekt"}: de titel begint met [dev], de lijst toont hem zonder`, async () => {
      const t = newT();
      const w = await seedWorld(t);
      await register(t, "max", P.max);
      if (stage === undefined) delete process.env.CLUBALMANAC_STAGE;
      else process.env.CLUBALMANAC_STAGE = stage;
      const net = new Net();
      const messageId = await send(t, w);
      await runSending(t, net);
      expect(net.sends.map((m) => m.title)).toEqual([`[dev] ${TITLE}`]);
      expect((await getMessage(t, messageId)).title).toBe(TITLE);
    });
  }
});

describe("naar wie (invariant 2, 3)", () => {
  it("elk lid op al zijn telefoons, één keer; niet de afzender en niet een andere groep", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await seedPhones(t);
    await register(t, "piet", phone("piet"));
    await register(t, "carol", phone("carol"));
    const net = new Net();
    const messageId = await send(t, w);
    await runToEnd(t, net);
    expect(net.sentTo).toEqual(ALL_OTHERS);
    expect(counts(await getMessage(t, messageId))).toEqual({ total: 4, accepted: 4, failed: 0, unknown: 0 });
  });

  it("wie na de tik lid wordt of zich aanmeldt, krijgt het niet", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await register(t, "max", P.max);
    await register(t, "carol", phone("carol"));
    const net = new Net();
    await send(t, w);
    await seedMember(t, { groupId: w.groups.club, userId: w.users.carol });
    await register(t, "nora", phone("nora"));
    await runToEnd(t, net);
    expect(net.sentTo).toEqual([P.max]);
  });
});

describe("wat er tussen de tik en het verzoek verandert (invariant 2, 4)", () => {
  it("zelf vertrokken, eruit gezet, afgemeld: die telefoon valt af en telt niet mee", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const reg = await seedPhones(t);
    const net = new Net();
    const messageId = await send(t, w);
    await as.max(t).mutation(api.groups.removeMember, { groupId: w.groups.club, userId: w.users.max });
    await as.olga(t).mutation(api.groups.removeMember, { groupId: w.groups.club, userId: w.users.adam });
    await t.mutation(pushApi.unregister, { registrationId: reg.lea });
    await runToEnd(t, net);
    expect(net.sentTo).toEqual([P.lea2]);
    expect(counts(await getMessage(t, messageId))).toEqual({ total: 1, accepted: 1, failed: 0, unknown: 0 });
  });

  it("een account dat wordt verwijderd: niets meer, ook vóór de opruimstappen", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await seedPhones(t);
    const net = new Net();
    await send(t, w);
    // Alleen het merk van stap 1: lidmaatschap en telefoons staan er nog.
    await t.run((ctx) => ctx.db.patch(w.users.lea, { deletion: { startedAt: Date.now() } }));
    await runSending(t, net);
    expect(net.sentTo).toEqual([P.adam, P.max].sort());
  });

  it("een ander logt in op de telefoon: hij krijgt het bericht van de vorige niet", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await seedPhones(t);
    const net = new Net();
    await send(t, w);
    await register(t, "carol", P.max);
    await runSending(t, net);
    expect(net.sentTo).toEqual([P.adam, P.lea, P.lea2].sort());
  });

  it("ook vóór een herhaling na 429 kijkt de server opnieuw", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await seedPhones(t);
    const net = new Net();
    net.on(P.max, { http: 429, code: "TOO_MANY_REQUESTS" });
    net.beforeSend = async (m) => {
      if (m.to !== P.max) return;
      net.beforeSend = null;
      await t.run(async (ctx) => {
        const row = (await ctx.db.query("memberships").collect()).find((r) => r.userId === w.users.max);
        await ctx.db.delete(row!._id);
      });
    };
    await send(t, w);
    await runToEnd(t, net);
    expect(net.sends.filter((m) => m.to === P.max)).toHaveLength(1);
  });

  it("de groep verwijderd vóór het versturen: er gaat niets weg en er blijft niets achter", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await seedPhones(t);
    const net = new Net();
    await send(t, w);
    await as.olga(t).mutation(api.groups.remove, { groupId: w.groups.club });
    await runToEnd(t, net);
    expect(net.sends).toEqual([]);
    expect(await rowsOf(t, "pushMessages")).toEqual([]);
    expect(await rowsOf(t, "pushDeliveries")).toEqual([]);
  });

  it("de groep wisselt van oprichter: het bericht loopt door naar dezelfde telefoons", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await seedPhones(t);
    const net = new Net();
    const messageId = await send(t, w);
    await as.olga(t).mutation(api.groups.transferFounder, { groupId: w.groups.club, userId: w.users.max });
    await runToEnd(t, net);
    expect(net.sentTo).toEqual(ALL_OTHERS);
    expect((await as.max(t).query(pushApi.get, { messageId })).accepted).toBe(4);
  });

  it("het doel verwijderd: het bericht gaat gewoon weg", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await register(t, "max", P.max);
    const net = new Net();
    await send(t, w, { target: { kind: "album", id: w.album } });
    await as.olga(t).mutation(api.albums.remove, { albumId: w.album });
    await runSending(t, net);
    expect(net.sentTo).toEqual([P.max]);
  });
});

describe("hooguit één keer (invariant 7)", () => {
  it("dezelfde requestId, ook tegelijk en ook na afloop: hetzelfde bericht, één melding per telefoon", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await seedPhones(t);
    const net = new Net();
    const args = sendArgs(w);
    const [a, b] = await Promise.all([
      as.olga(t).mutation(pushApi.send, args),
      as.olga(t).mutation(pushApi.send, args),
    ]);
    expect(b).toBe(a);
    await runToEnd(t, net);
    expect(await as.olga(t).mutation(pushApi.send, args)).toBe(a);
    await runToEnd(t, net);
    expect(net.sentTo).toEqual(ALL_OTHERS);
    expect(await as.olga(t).query(pushApi.list, { groupId: w.groups.club })).toHaveLength(1);
  });

  it("dezelfde requestId met een andere of ongeldige inhoud, of boven de daggrens: het eerste bericht, niets nieuws", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await register(t, "max", P.max);
    const net = new Net();
    const args = sendArgs(w);
    const first = await as.olga(t).mutation(pushApi.send, args);
    for (let i = 0; i < 4; i++) await send(t, w);
    expect(await as.olga(t).mutation(pushApi.send, { ...args, title: "Iets anders" })).toBe(first);
    expect(await as.olga(t).mutation(pushApi.send, { ...args, title: "" })).toBe(first);
    await runSending(t, net);
    expect(net.sends).toHaveLength(5);
    expect(net.sends.map((m) => m.title)).toEqual(Array(5).fill(TITLE));
  });

  it("dezelfde requestId geeft een niet-oprichter niets, en botst niet met een andere groep", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await seedPhones(t);
    const args = sendArgs(w);
    const first = await as.olga(t).mutation(pushApi.send, args);
    await expect(as.lea(t).mutation(pushApi.send, args)).rejects.toThrow();
    const other = await as.piet(t).mutation(pushApi.send, { ...args, groupId: w.groups.other });
    expect(other).not.toBe(first);
  });

  it("een andere requestId is een nieuw bericht", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await register(t, "max", P.max);
    const net = new Net();
    expect(await send(t, w)).not.toBe(await send(t, w));
    await runSending(t, net);
    expect(net.sends).toHaveLength(2);
    expect(net.sends[0]!.tag).not.toBe(net.sends[1]!.tag);
  });

  it("een server die pas ruim een uur na de tik begint, stuurt niets meer", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await seedPhones(t);
    const net = new Net();
    const messageId = await send(t, w);
    // De klok springt vooruit zonder dat de geplande functies liepen.
    vi.setSystemTime(Date.now() + HOUR + MINUTE);
    await runFor(t, MINUTE, net);
    await runToEnd(t, net);
    expect(net.sends).toEqual([]);
    expect(await getMessage(t, messageId)).toMatchObject({
      status: "done", total: 4, accepted: 0, failed: 4, unknown: 0, problem: "NONE_ACCEPTED",
    });
  });
});

describe("een proef (invariant 10)", () => {
  it("alleen naar de telefoons van de oprichter, met dezelfde inhoud en hetzelfde doel als het bericht", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await seedPhones(t);
    const over = { target: { kind: "album", id: w.album } as Target };
    const test = new Net();
    const testId = await as.olga(t).mutation(pushApi.sendTest, testArgs(w, over));
    await runToEnd(t, test);
    expect(test.sentTo).toEqual([P.olga]);
    expect(await getMessage(t, testId)).toMatchObject({ status: "done", total: 1, accepted: 1 });

    const real = new Net();
    await send(t, w, over);
    await runSending(t, real);
    const strip = (m: Record<string, unknown>) => ({ ...m, to: "", tag: "", collapseId: "" });
    expect(strip(test.sends[0]!)).toEqual(strip(real.sends[0]!));
  });
});

describe("opnieuw inloggen terwijl een bericht loopt (fix-cyclus 1, F5)", () => {
  it("zelfde telefoon en account, nieuwe sessie, vóór het verzoek: het bericht komt één keer aan", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await register(t, "max", P.max);
    const net = new Net();
    const id = await send(t, w);
    await register(t, "max", P.max, "sess_max_2");
    await runToEnd(t, net);
    expect(net.sentTo).toEqual([P.max]);
    expect(counts(await getMessage(t, id))).toEqual({ total: 1, accepted: 1, failed: 0, unknown: 0 });
  });

  it("ook met de andere schrijfwijze van hetzelfde token", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await register(t, "max", P.max);
    const net = new Net();
    await send(t, w);
    const other = P.max.replace("ExponentPushToken", "ExpoPushToken");
    await register(t, "max", other);
    await runToEnd(t, net);
    expect(net.sentTo).toEqual([other]);
  });

  it("een afmelding van de vorige login, die daarna pas binnenkomt, houdt het niet tegen", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const old = await register(t, "max", P.max);
    const net = new Net();
    await send(t, w);
    await register(t, "max", P.max, "sess_max_2");
    await t.mutation(pushApi.unregister, { registrationId: old });
    await runToEnd(t, net);
    expect(net.sentTo).toEqual([P.max]);
  });

  for (const moment of ["tijdens het verzoek", "tijdens de wachttijd"] as const) {
    it(`${moment} dat 429 gaf: de herhaling gaat naar de nieuwe aanmelding, één keer aangenomen`, async () => {
      const t = newT();
      const w = await seedWorld(t);
      await register(t, "max", P.max);
      const net = new Net();
      net.on(P.max, { http: 429 }, "ok");
      if (moment === "tijdens het verzoek") {
        net.beforeSend = async () => {
          net.beforeSend = null;
          await register(t, "max", P.max, "sess_max_2");
        };
      }
      const id = await send(t, w);
      await runFor(t, 1, net);
      if (moment === "tijdens de wachttijd") await register(t, "max", P.max, "sess_max_2");
      await runToEnd(t, net);
      expect(net.sends).toHaveLength(2);
      expect(counts(await getMessage(t, id))).toEqual({ total: 1, accepted: 1, failed: 0, unknown: 0 });
    });
  }

  it("na het verzoek: niet nog een keer, en een bewijs 'bestaat niet meer' raakt de nieuwe aanmelding niet", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await register(t, "max", P.max);
    const net = new Net();
    net.receipt(P.max, { error: "DeviceNotRegistered" });
    const id = await send(t, w);
    await runSending(t, net);
    await register(t, "max", P.max, "sess_max_2");
    await runToEnd(t, net);
    expect(net.sends).toHaveLength(1);
    expect(counts(await getMessage(t, id))).toEqual({ total: 1, accepted: 0, failed: 1, unknown: 0 });
    expect(await rowsOf(t, "pushDevices")).toHaveLength(1);
  });

  it("een ander account ertussen, of eerst afgemeld: hij valt af, ook als hij daarna terugkomt", async () => {
    for (const between of ["ander account", "afgemeld"]) {
      const t = newT();
      const w = await seedWorld(t);
      const reg = await seedPhones(t);
      const net = new Net();
      const id = await send(t, w);
      if (between === "afgemeld") await t.mutation(pushApi.unregister, { registrationId: reg.max });
      else await register(t, "carol", P.max);
      await register(t, "max", P.max, "sess_max_2");
      await runToEnd(t, net);
      expect(net.sentTo, between).toEqual([P.adam, P.lea, P.lea2].sort());
      expect((await getMessage(t, id)).total, between).toBe(3);
    }
  });
});
