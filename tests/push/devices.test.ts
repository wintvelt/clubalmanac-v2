import { describe, expect, it } from "vitest";
import { api } from "../../convex/_generated/api";
import { TEST_WEBHOOK_SECRET, eventPayload, signSvixHeaders } from "../_helpers/svix";
import {
  as,
  DAY,
  HOUR,
  expectCode,
  getMessage,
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
  sweep,
  usePushEnv,
  type T,
  type World,
} from "./_push";

// WP59 invariant 3 en 4, §A3 — telefoons aanmelden en afmelden.

usePushEnv();

/** De telefoons die een bericht van olga nu krijgen. */
async function reached(t: T, w: World): Promise<string[]> {
  const net = new Net();
  try {
    await send(t, w);
  } catch {
    return [];
  }
  await runSending(t, net);
  return net.sentTo;
}

describe("aanmelden", () => {
  it("geeft een aanmeld-id; dezelfde telefoon, hetzelfde account en dezelfde sessie: hetzelfde id en één aanmelding", async () => {
    const t = newT();
    await seedWorld(t);
    const first = await register(t, "lea", P.lea);
    expect(typeof first).toBe("string");
    expect(first.length).toBeGreaterThan(0);
    expect(await register(t, "lea", P.lea)).toBe(first);
    expect(await rowsOf(t, "pushDevices")).toHaveLength(1);
  });

  it("zonder login of zonder account: een fout, niets bewaard", async () => {
    const t = newT();
    await seedWorld(t);
    const args = { pushToken: P.lea, sessionId: "sess_1" };
    await expect(t.mutation(pushApi.register, args)).rejects.toThrow(/ingelogd|user/i);
    await expect(
      t.withIdentity({ subject: "user_onbekend" }).mutation(pushApi.register, args),
    ).rejects.toThrow(/user/i);
    expect(await rowsOf(t, "pushDevices")).toEqual([]);
  });

  it("ook de vorm ExpoPushToken[…] is goed", async () => {
    const t = newT();
    await seedWorld(t);
    await register(t, "lea", "ExpoPushToken[abc_DEF-123]");
    expect(await rowsOf(t, "pushDevices")).toHaveLength(1);
  });

  for (const [label, pushToken] of [
    ["leeg", ""],
    ["zonder haken", "ExponentPushTokenabc"],
    ["niets tussen de haken", "ExponentPushToken[]"],
    ["een kaal apparaat-token", "740f4707bebcf74f9b7c25d48e3358945f6aa01da5ddb387462c7eaf61bb78ad"],
    ["tekst erachter", `${phone("lea")}x`],
    ["een regeleinde erachter", `${phone("lea")}\n`],
    ["een spatie erin", "ExponentPushToken[ab cd]"],
    ["een aanhalingsteken erin", 'ExponentPushToken[ab"cd]'],
    ["te lang", `ExponentPushToken[${"a".repeat(101)}]`],
  ] as const) {
    it(`een token dat ${label} is: TOKEN_INVALID, niets bewaard`, async () => {
      const t = newT();
      await seedWorld(t);
      await expectCode(register(t, "lea", pushToken), "TOKEN_INVALID");
      expect(await rowsOf(t, "pushDevices")).toEqual([]);
    });
  }

  it("een lege of te lange sessie: SESSION_INVALID", async () => {
    const t = newT();
    await seedWorld(t);
    await expectCode(register(t, "lea", P.lea, ""), "SESSION_INVALID");
    await expectCode(register(t, "lea", P.lea, "s".repeat(101)), "SESSION_INVALID");
    expect(await rowsOf(t, "pushDevices")).toEqual([]);
  });

  it("hooguit 10 telefoons per account: bij de elfde vervalt de langst niet gebruikte", async () => {
    const t = newT();
    const w = await seedWorld(t);
    for (let i = 0; i < 10; i++) {
      await register(t, "lea", phone(`l${i}x`));
      await runFor(t, MINUTE);
    }
    await register(t, "lea", phone("l0x")); // de oudste wordt weer gebruikt
    await runFor(t, MINUTE);
    await register(t, "lea", phone("nieuw"));
    expect(await rowsOf(t, "pushDevices")).toHaveLength(10);
    const got = await reached(t, w);
    expect(got).toContain(phone("l0x"));
    expect(got).toContain(phone("nieuw"));
    expect(got).not.toContain(phone("l1x"));
  });
});

describe("een telefoon hoort bij wie er het laatst op inlogde", () => {
  it("max logt in op de telefoon van lea: daarna telt hij voor max en niet meer voor lea", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await register(t, "lea", P.lea);
    await register(t, "max", P.lea);
    expect(await rowsOf(t, "pushDevices")).toHaveLength(1);
    expect(await as.olga(t).query(pushApi.reach, { groupId: w.groups.club })).toEqual({ members: 4, reachable: 1 });
    expect(await reached(t, w)).toEqual([P.lea]);
    await as.olga(t).mutation(api.groups.removeMember, { groupId: w.groups.club, userId: w.users.max });
    expect(await reached(t, w)).toEqual([]);
  });

  it("iemand buiten de groep logt in op de telefoon: de groep bereikt die telefoon niet meer", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await seedPhones(t);
    await register(t, "carol", P.max);
    expect(await reached(t, w)).toEqual([P.adam, P.lea, P.lea2].sort());
  });
});

describe("afmelden", () => {
  it("daarna krijgt die telefoon niets meer; de andere telefoon van hetzelfde lid wel", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const reg = await seedPhones(t);
    expect(await as.lea(t).mutation(pushApi.unregister, { registrationId: reg.lea })).toBeNull();
    expect(await reached(t, w)).toEqual([P.adam, P.lea2, P.max].sort());
  });

  it("werkt zonder login: uitgelogd zonder internet, later alsnog afgemeld", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const reg = await seedPhones(t);
    expect(await t.mutation(pushApi.unregister, { registrationId: reg.max })).toBeNull();
    expect(await reached(t, w)).toEqual([P.adam, P.lea, P.lea2].sort());
  });

  it("een late afmelding raakt de volgende gebruiker van de telefoon niet", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const old = await register(t, "lea", P.lea);
    const next = await register(t, "max", P.lea);
    expect(next).not.toBe(old);
    await t.mutation(pushApi.unregister, { registrationId: old });
    expect(await reached(t, w)).toEqual([P.lea]);
  });

  it("een late afmelding raakt ook dezelfde gebruiker niet die opnieuw inlogde", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const old = await register(t, "lea", P.lea, "sess_lea_1");
    const next = await register(t, "lea", P.lea, "sess_lea_9");
    expect(next).not.toBe(old);
    expect(await rowsOf(t, "pushDevices")).toHaveLength(1);
    await t.mutation(pushApi.unregister, { registrationId: old });
    expect(await reached(t, w)).toEqual([P.lea]);
  });

  it("onbekend, kapot, een id van iets anders, of twee keer: steeds null, niets anders verandert", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const reg = await seedPhones(t);
    await t.mutation(pushApi.unregister, { registrationId: reg.adam });
    const before = await rowsOf(t, "pushDevices");
    for (const registrationId of [reg.adam, "", "onzin", "a".repeat(5000), w.users.lea, w.groups.club, P.lea]) {
      expect(await t.mutation(pushApi.unregister, { registrationId })).toBeNull();
    }
    expect(await rowsOf(t, "pushDevices")).toEqual(before);
    expect(await t.run((ctx) => ctx.db.get(w.groups.club))).not.toBeNull();
  });
});

describe("sessies van Clerk", () => {
  async function clerkEvent(t: T, type: string, subject: string, sessionId: string, opts: { secret?: string } = {}) {
    const payload = JSON.parse(eventPayload({ type, subject, email: "x@x.com" }));
    payload.data.id = sessionId;
    const body = JSON.stringify(payload);
    process.env.CLERK_WEBHOOK_SECRET = TEST_WEBHOOK_SECRET;
    try {
      const headers = signSvixHeaders({ body, ...(opts.secret ? { secret: opts.secret } : {}) });
      return (await t.fetch("/clerk-webhook", { method: "POST", body, headers })).status;
    } finally {
      delete process.env.CLERK_WEBHOOK_SECRET;
    }
  }

  for (const type of ["session.removed", "session.revoked"]) {
    it(`${type}: alleen de telefoon van die sessie stopt`, async () => {
      const t = newT();
      const w = await seedWorld(t);
      await seedPhones(t);
      expect(await clerkEvent(t, type, "user_lea", "sess_lea_2")).toBe(200);
      expect(await reached(t, w)).toEqual([P.adam, P.lea, P.max].sort());
    });
  }

  it("de sessie van een ander: alleen de gebruiker uit het bericht van Clerk telt", async () => {
    const t = newT();
    await seedWorld(t);
    // lea meldt zich aan met het sessie-id van max.
    await register(t, "lea", P.lea, "sess_max_1");
    await register(t, "max", P.max, "sess_max_1");
    expect(await clerkEvent(t, "session.removed", "user_max", "sess_max_1")).toBe(200);
    const left = await rowsOf(t, "pushDevices");
    expect(left).toHaveLength(1);
  });

  it("session.ended, een onbekende sessie en user.updated: 200, niets verandert (A1.1)", async () => {
    const t = newT();
    await seedWorld(t);
    await seedPhones(t);
    expect(await clerkEvent(t, "session.ended", "user_lea", "sess_lea_1")).toBe(200);
    expect(await clerkEvent(t, "user.updated", "user_lea", "sess_lea_1")).toBe(200);
    expect(await clerkEvent(t, "session.removed", "user_lea", "sess_onbekend")).toBe(200);
    expect(await rowsOf(t, "pushDevices")).toHaveLength(5);
  });

  it("een verkeerde handtekening: 401, niets verandert", async () => {
    const t = newT();
    await seedWorld(t);
    await seedPhones(t);
    const wrong = `whsec_${btoa("een heel ander geheim van 32 byt")}`;
    expect(await clerkEvent(t, "session.removed", "user_lea", "sess_lea_1", { secret: wrong })).toBe(401);
    expect(await rowsOf(t, "pushDevices")).toHaveLength(5);
  });
});

describe("lang niet gebruikt", () => {
  it("een sessie die vanzelf afliep (7 dagen) stopt de berichten niet", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await register(t, "lea", P.lea);
    await runFor(t, 30 * DAY);
    await sweep(t);
    expect(await reached(t, w)).toEqual([P.lea]);
  });

  it("na 180 dagen zonder verversen: niets meer, ook vóór de opruimronde; de ronde haalt de aanmelding weg", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await register(t, "lea", P.lea);
    await runFor(t, 180 * DAY - HOUR);
    expect(await as.olga(t).query(pushApi.reach, { groupId: w.groups.club })).toEqual({ members: 4, reachable: 1 });
    await sweep(t);
    expect(await rowsOf(t, "pushDevices")).toHaveLength(1);
    await runFor(t, 2 * HOUR);
    expect(await as.olga(t).query(pushApi.reach, { groupId: w.groups.club })).toEqual({ members: 4, reachable: 0 });
    await expectCode(send(t, w), "NO_RECIPIENTS");
    await sweep(t);
    expect(await rowsOf(t, "pushDevices")).toEqual([]);
  });

  it("opnieuw aanmelden (de app openen) begint de 180 dagen opnieuw", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await register(t, "lea", P.lea);
    await runFor(t, 170 * DAY);
    await register(t, "lea", P.lea);
    await runFor(t, 170 * DAY);
    await sweep(t);
    expect(await reached(t, w)).toEqual([P.lea]);
  });
});

describe("andere telefoons stoppen (fix-cyclus 1, F1)", () => {
  const has = (t: T, who: "lea" | "max" | "nora", registrationId: string | null) =>
    as[who](t).query(pushApi.hasOtherPhones, { registrationId });
  const stop = (t: T, who: "lea" | "max" | "nora", registrationId: string | null) =>
    as[who](t).mutation(pushApi.stopOtherPhones, { registrationId });

  it("alleen deze telefoon blijft; die van anderen ook", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const reg = await seedPhones(t);
    await register(t, "lea", phone("leadrie"), "sess_lea_3");
    expect(await has(t, "lea", reg.lea)).toBe(true);
    expect(await stop(t, "lea", reg.lea)).toBeNull();
    expect(await has(t, "lea", reg.lea)).toBe(false);
    expect(await reached(t, w)).toEqual([P.adam, P.lea, P.max].sort());
  });

  it("meldingen staan hier uit (null): al zijn telefoons stoppen", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const reg = await seedPhones(t);
    await as.lea(t).mutation(pushApi.unregister, { registrationId: reg.lea });
    expect(await has(t, "lea", null)).toBe(true);
    expect(await stop(t, "lea", null)).toBeNull();
    expect(await has(t, "lea", null)).toBe(false);
    expect(await reached(t, w)).toEqual([P.adam, P.max].sort());
  });

  it("alleen deze telefoon, of geen enkele: er is niets te stoppen, en stoppen doet niets", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const reg = await seedPhones(t);
    expect(await has(t, "max", reg.max)).toBe(false);
    expect(await has(t, "nora", null)).toBe(false);
    expect(await stop(t, "max", reg.max)).toBeNull();
    expect(await stop(t, "nora", null)).toBeNull();
    expect(await reached(t, w)).toEqual([P.adam, P.lea, P.lea2, P.max].sort());
  });

  it("het id van een ander, een onbekend of een kapot id telt als null, zonder verschil in antwoord", async () => {
    const outcomes = [];
    for (const pick of ["max", "weg", "kapot", "groep", null] as const) {
      const t = newT();
      const w = await seedWorld(t);
      const reg = await seedPhones(t);
      const gone = await register(t, "nora", phone("nora"));
      await t.mutation(pushApi.unregister, { registrationId: gone });
      const id = pick === "max" ? reg.max : pick === "weg" ? gone : pick === "kapot" ? "a".repeat(5000) : pick === "groep" ? w.groups.club : null;
      outcomes.push([
        // nora heeft niets: ook dan verraadt een id van max niets.
        await has(t, "nora", id),
        await has(t, "lea", id),
        await stop(t, "lea", id),
        await has(t, "lea", id),
        await reached(t, w),
      ]);
    }
    for (const o of outcomes) expect(o).toEqual([false, true, null, false, [P.adam, P.max].sort()]);
  });

  it("een telefoon waarvan de sessie vanzelf afliep is te stoppen; een van meer dan 180 dagen telt niet meer", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await register(t, "lea", P.lea2, "sess_lea_2");
    await runFor(t, 30 * DAY);
    const here = await register(t, "lea", P.lea);
    expect(await has(t, "lea", here)).toBe(true);
    await runFor(t, 151 * DAY);
    await register(t, "lea", P.lea);
    expect(await has(t, "lea", here)).toBe(false);
    expect(await reached(t, w)).toEqual([P.lea]);
  });

  it("een bericht dat nog wacht gaat niet meer naar de gestopte telefoon", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const reg = await seedPhones(t);
    const net = new Net();
    const id = await send(t, w);
    await stop(t, "lea", reg.lea);
    await runToEnd(t, net);
    expect(net.sentTo).toEqual([P.adam, P.lea, P.max].sort());
    expect(await getMessage(t, id)).toMatchObject({ total: 3, accepted: 3, failed: 0 });
  });

  it("zonder login: een fout op allebei, niets verandert", async () => {
    const t = newT();
    await seedWorld(t);
    const reg = await seedPhones(t);
    await expect(t.query(pushApi.hasOtherPhones, { registrationId: reg.lea })).rejects.toThrow(/ingelogd/i);
    await expect(t.mutation(pushApi.stopOtherPhones, { registrationId: null })).rejects.toThrow(/ingelogd/i);
    expect(await rowsOf(t, "pushDevices")).toHaveLength(5);
  });
});
