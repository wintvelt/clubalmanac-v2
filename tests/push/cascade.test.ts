import { describe, expect, it } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import type { TableNames } from "../../convex/_generated/dataModel";
import { MONITORED_FKS } from "../../convex/monitoring";
import schema from "../../convex/schema";
import { deleteAccount } from "../_helpers/deleteAccount";
import {
  as,
  DAY,
  getMessage,
  HOUR,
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
  sweep,
  testArgs,
  usePushEnv,
  type PushTable,
  type T,
} from "./_push";

// WP59 invariant 14, §A9 — cascade (U21, G9, M7, A4, PB1), MON1 en de
// migratie-tooling.

usePushEnv();

const report = (t: T) => t.query(internal.migration.integrityReport, {});

describe("G9: groep weg", () => {
  it("haar berichten, proeven en afleverrijen weg; de telefoons en andere groepen blijven", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await seedPhones(t);
    const net = new Net();
    await send(t, w);
    await as.olga(t).mutation(pushApi.sendTest, testArgs(w));
    const other = await as.piet(t).mutation(pushApi.send, sendArgs(w, { groupId: w.groups.other }));
    await runSending(t, net);
    await as.olga(t).mutation(api.groups.remove, { groupId: w.groups.club });
    expect((await rowsOf(t, "pushMessages")).map((m) => m._id)).toEqual([other]);
    expect((await rowsOf(t, "pushDeliveries")).every((d) => d.messageId === other)).toBe(true);
    expect(await rowsOf(t, "pushDevices")).toHaveLength(5);
    expect(await report(t)).toEqual([]);
    await runToEnd(t, net); // het ontvangstbewijs van de gewiste groep breekt niets
    expect((await as.piet(t).query(pushApi.get, { messageId: other })).status).toBe("done");
    expect(net.mails).toEqual([]);
  });

  it("M2-e: het laatste lid verwijdert zijn account: hetzelfde", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await register(t, "lea", P.lea);
    const net = new Net();
    await as.piet(t).mutation(pushApi.send, sendArgs(w, { groupId: w.groups.other }));
    await runToEnd(t, net);
    await as.lea(t).mutation(api.groups.removeMember, { groupId: w.groups.other, userId: w.users.lea });
    await deleteAccount(t, as.piet(t));
    expect(await rowsOf(t, "pushMessages")).toEqual([]);
    expect(await report(t)).toEqual([]);
  });
});

describe("U21: account weg", () => {
  it("zijn telefoons weg, die van anderen blijven", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await seedPhones(t);
    new Net();
    await deleteAccount(t, as.lea(t));
    const left = await rowsOf(t, "pushDevices");
    expect(left).toHaveLength(3);
    expect(left.every((d) => d.userId !== w.users.lea)).toBe(true);
    expect(await report(t)).toEqual([]);
  });

  it("de oprichter weg: zijn bericht blijft, zonder verwijzing, en de opvolger ziet het", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await seedPhones(t);
    const net = new Net();
    const messageId = await send(t, w);
    await runToEnd(t, net);
    await deleteAccount(t, as.olga(t));
    const [row] = await rowsOf(t, "pushMessages");
    expect(row!._id).toBe(messageId);
    expect(JSON.stringify(row)).not.toContain(w.users.olga);
    expect(await as.adam(t).query(pushApi.list, { groupId: w.groups.club })).toHaveLength(1);
    expect(await report(t)).toEqual([]);
  });

  it("midden in het versturen en vóór het ontvangstbewijs: geen losse verwijzing, het bericht komt klaar", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await seedPhones(t);
    const net = new Net();
    const messageId = await send(t, w);
    await runSending(t, net);
    await as.lea(t).mutation(api.users.deleteSelf, {});
    process.env.CLERK_SECRET_KEY = "sk_live_proef";
    await runFor(t, 5 * 60_000, net);
    delete process.env.CLERK_SECRET_KEY;
    expect(await t.run((ctx) => ctx.db.get(w.users.lea))).toBeNull();
    expect(await report(t)).toEqual([]);
    await runToEnd(t, net);
    expect(await getMessage(t, messageId)).toMatchObject({ status: "done", total: 4, accepted: 4 });
  });
});

describe("F4: een bericht zegt niet wie het stuurde", () => {
  it("vanaf de tik, en ook als de oprichter overdraagt en vertrekt zonder zijn account te verwijderen", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await register(t, "lea", P.lea);
    const net = new Net();
    const messageId = await send(t, w);
    const text = async () => JSON.stringify([await rowsOf(t, "pushMessages"), await rowsOf(t, "pushDeliveries")]);
    expect(await text()).toContain(messageId);
    expect(await text()).not.toContain(w.users.olga);
    await as.olga(t).mutation(api.groups.transferFounder, { groupId: w.groups.club, userId: w.users.adam });
    await as.olga(t).mutation(api.groups.removeMember, { groupId: w.groups.club, userId: w.users.olga });
    await runToEnd(t, net);
    expect(await text()).not.toContain(w.users.olga);
    expect((await as.adam(t).query(pushApi.get, { messageId })).status).toBe("done");
  });
});

describe("F3: de telling per afzender blijft niet hangen", () => {
  /** De push-tabellen, ook die B zelf kiest, waar het id van deze gebruiker in staat. */
  async function pushTraces(t: T, userId: string): Promise<string[]> {
    const found: string[] = [];
    for (const table of Object.keys(schema.tables) as TableNames[]) {
      if (!/push/i.test(table)) continue;
      const rows = await t.run(async (ctx) => await ctx.db.query(table).collect());
      if (JSON.stringify(rows).includes(userId)) found.push(table);
    }
    return found;
  }

  it("zijn account verwijderen wist hem meteen", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await seedPhones(t);
    new Net();
    await send(t, w);
    await as.olga(t).mutation(pushApi.sendTest, testArgs(w));
    await deleteAccount(t, as.olga(t));
    expect(await pushTraces(t, w.users.olga)).toEqual([]);
    expect(await report(t)).toEqual([]);
  });

  it("na twee dagen haalt de opruimronde hem weg, ook van een oprichter die vertrok", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await register(t, "lea", P.lea);
    const net = new Net();
    await send(t, w);
    await as.olga(t).mutation(api.groups.transferFounder, { groupId: w.groups.club, userId: w.users.adam });
    await as.olga(t).mutation(api.groups.removeMember, { groupId: w.groups.club, userId: w.users.olga });
    await runFor(t, 2 * DAY, net);
    await sweep(t);
    await runFor(t, HOUR, net);
    expect(await pushTraces(t, w.users.olga)).toEqual([]);
  });
});

describe("M7 en A4: lid weg, doel weg", () => {
  it("een lid dat vertrekt houdt zijn telefoons: zijn andere groep bereikt hem nog", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await seedPhones(t);
    await as.lea(t).mutation(api.groups.removeMember, { groupId: w.groups.club, userId: w.users.lea });
    const net = new Net();
    await as.piet(t).mutation(pushApi.send, sendArgs(w, { groupId: w.groups.other }));
    await runSending(t, net);
    expect(net.sentTo).toEqual([P.lea, P.lea2].sort());
  });

  it("het doel verwijderd: het bericht blijft in de lijst, met de naam van toen", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await seedPhones(t);
    const album = await send(t, w, { target: { kind: "album", id: w.album } });
    const film = await send(t, w, { target: { kind: "film", id: w.film } });
    const event = await send(t, w, { target: { kind: "event", id: w.event } });
    await as.olga(t).mutation(api.albums.remove, { albumId: w.album });
    await t.mutation(internal.films.replaceAll, { items: [] });
    await t.run((ctx) => ctx.db.delete(w.event));
    expect((await getMessage(t, album)).target).toEqual({ kind: "album", id: w.album, name: "Zomer" });
    expect((await getMessage(t, film)).target).toEqual({ kind: "film", id: w.film, name: "Proeffilm" });
    expect((await getMessage(t, event)).target).toEqual({ kind: "event", id: w.event, name: "Clubweekend" });
    expect(await report(t)).toEqual([]);
  });
});

describe("PB1: bewaren en opruimen", () => {
  it("een bericht blijft een jaar; daarna haalt de opruimronde het weg", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await register(t, "lea", P.lea);
    const net = new Net();
    const messageId = await send(t, w);
    await runToEnd(t, net);
    await runFor(t, 360 * DAY, net);
    await sweep(t);
    expect((await getMessage(t, messageId))._id).toBe(messageId);
    await runFor(t, 7 * DAY, net);
    await sweep(t);
    await runFor(t, HOUR, net);
    expect(await rowsOf(t, "pushMessages")).toEqual([]);
  });

  it("een proef blijft twee dagen", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await register(t, "olga", P.olga);
    const net = new Net();
    await as.olga(t).mutation(pushApi.sendTest, testArgs(w));
    await runToEnd(t, net); // 26 uur
    expect(await rowsOf(t, "pushMessages")).toHaveLength(1);
    await runFor(t, DAY, net);
    await sweep(t);
    await runFor(t, HOUR, net);
    expect(await rowsOf(t, "pushMessages")).toEqual([]);
  });
});

describe("MON1 en de migratie-tooling (§A9)", () => {
  it("de verwijzingen staan in MONITORED_FKS", () => {
    const mine = MONITORED_FKS.filter((fk) => String(fk.table).startsWith("push"));
    expect(mine.map((fk) => `${fk.table}.${fk.field}${fk.required ? "" : "?"}`).sort()).toEqual(
      [
        "pushDeliveries.deviceId?",
        "pushDeliveries.messageId",
        "pushDevices.userId",
        "pushMessages.groupId",
      ].sort(),
    );
  });

  it("een losse verwijzing wordt gemeld", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await seedPhones(t);
    const messageId = await send(t, w);
    expect(await report(t)).toEqual([]);
    await t.run(async (ctx) => {
      await ctx.db.delete(w.users.lea);
      await ctx.db.delete(messageId as never);
    });
    const lines = await report(t);
    expect(lines.some((l) => l.includes("pushDevices") && l.includes("userId")), JSON.stringify(lines)).toBe(true);
    expect(lines.some((l) => l.includes("pushDeliveries") && l.includes("messageId")), JSON.stringify(lines)).toBe(true);
  });

  it("tableCounts telt de drie tabellen en clearTable leegt ze", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await seedPhones(t);
    await register(t, "nora", phone("nora"));
    await send(t, w);
    const { tables } = (await t.query(internal.migration.tableCounts, {})) as { tables: Record<string, number> };
    expect([tables.pushDevices, tables.pushMessages]).toEqual([6, 1]);
    expect(tables.pushDeliveries).toBeTypeOf("number");
    for (const table of ["pushDeliveries", "pushMessages", "pushDevices"] as PushTable[]) {
      let remaining = true;
      while (remaining) {
        ({ remaining } = await t.mutation(internal.migration.clearTable, { table: table as never, limit: 2 }));
      }
      expect(await rowsOf(t, table)).toEqual([]);
    }
  });
});
