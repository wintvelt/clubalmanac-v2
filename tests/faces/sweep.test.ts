import { describe, expect, it, vi } from "vitest";
import { getFunctionName, type FunctionReference } from "convex/server";
import crons from "../../convex/crons";
import * as facesModule from "../../convex/faces";
import { internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import {
  as,
  DAY,
  docsOf,
  drainSoon,
  face,
  faceAt,
  facesApi,
  FakeService,
  FIXED_NOW,
  groupsFaces,
  HOUR,
  inClub,
  inOther,
  LEFT,
  newT,
  person,
  seedPhoto,
  seedWorld,
  settle,
  consent,
  useFacesEnv,
  type R,
  type T,
  type World,
} from "./_faces";
import { runSwitchCheck } from "./_scale";

// WP43 fix-cyclus 6 (audit en red-team van besluit 20); §A10 FG3, FG2, §A11, §A13.
//   1. Het vangnet draait dagelijks (cron "faces switch sweep", 04:15 UTC,
//      vóór MON1), niet elk uur, en leest en raakt alleen foto's van groepen met
//      de schakelaar uit en foto's in geen groep.
//   2. Geen blinde vlek: het vangnet pagineert (SWEEP_BATCH per aanroep, dan
//      opnieuw gepland), en MON1 ziet een gezicht in een groep die uit staat,
//      ook met duizenden gezichten in groepen die aan staan.
//   3. Uit/aan N keer binnen 24 uur: hooguit één uitgestelde switchedOn per groep.
//
//   De grote aantallen worden rechtstreeks in `faces` en `faceEmbeddings`
//   gezet, met de velden die B koos (hasEmbedding, cluster, expiresAt, open):
//   via de service zou het te lang duren.

useFacesEnv();

const sweepRef = (
  internal as unknown as { faces: { sweepSwitchedOff: FunctionReference<"mutation", "internal", Record<string, never>> } }
).faces.sweepSwitchedOff;

type Cron = { name: string; schedule: { type: string; hourUTC?: number; minuteUTC?: number } };
const allCrons = () => (crons as unknown as { crons: Record<string, Cron> }).crons;

function vec(i: number): number[] {
  const v = new Array<number>(128).fill(0);
  v[i % 128] = 1;
  return v;
}

/** `n` gezichten in een groepje, met kenmerken, verdeeld over foto's in `albums`. */
async function bulkFaces(
  t: T,
  w: World,
  n: number,
  albums: { albumId: Id<"albums">; groupId: Id<"groups"> }[],
  expiresAt: number,
  key: string,
): Promise<Id<"faces">[]> {
  const ids: Id<"faces">[] = [];
  const perPhoto = 100;
  for (let start = 0; start < n; start += perPhoto) {
    const { photoId } = await seedPhoto(t, w.users.alice, { albums });
    const count = Math.min(perPhoto, n - start);
    const batch = await t.run(async (ctx) => {
      const out: Id<"faces">[] = [];
      for (let i = 0; i < count; i++) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const db = ctx.db as any;
        const faceId = (await db.insert("faces", {
          photoId,
          box: { x: (i % 10) / 10, y: Math.floor(i / 10) / 10, w: 0.05, h: 0.05 },
          score: 0.9,
          hasEmbedding: true,
          cluster: `${key}-${start + i}`,
          expiresAt,
          open: true,
        })) as Id<"faces">;
        await db.insert("faceEmbeddings", { faceId, embedding: vec(start + i), open: true });
        out.push(faceId);
      }
      return out;
    });
    ids.push(...batch);
  }
  return ids;
}

async function embeddingsOf(t: T, faceIds: Id<"faces">[]): Promise<number> {
  const set = new Set<string>(faceIds);
  return (await docsOf(t, ["faceEmbeddings"])).filter((d) => set.has(d.doc.faceId as string)).length;
}

async function snapshot(t: T, faceIds: Id<"faces">[]): Promise<R[]> {
  const set = new Set<string>(faceIds);
  return (await docsOf(t, ["faces"])).filter((d) => set.has(d.doc._id as string)).map((d) => d.doc);
}

describe("1. het vangnet: dagelijks, alleen wat uit staat", () => {
  it("de cron 'faces switch sweep' draait dagelijks om 04:15 UTC, vóór MON1", () => {
    const job = allCrons()["faces switch sweep"];
    expect(job, "cron 'faces switch sweep'").toBeDefined();
    expect(job!.schedule).toEqual({ type: "daily", hourUTC: 4, minuteUTC: 15 });
    expect(job!.name).toBe(getFunctionName(sweepRef));
    const mon1 = allCrons()["integrity check"]!.schedule;
    expect((mon1.hourUTC ?? 0) * 60 + (mon1.minuteUTC ?? 0)).toBeGreaterThan(4 * 60 + 15);
  });

  it("geen cron die elk uur het vangnet doet", () => {
    for (const [name, job] of Object.entries(allCrons())) {
      if (job.name === getFunctionName(sweepRef)) expect(job.schedule.type, name).toBe("daily");
    }
  });

  it("een groep met de schakelaar aan wordt niet geraakt; een groep die uit staat wel", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await as.dave(t).mutation(groupsFaces.setFaceRecognition, { groupId: w.groups.other, on: false });
    const onFaces = await bulkFaces(t, w, 50, inClub(w), FIXED_NOW + 10 * DAY, "aan");
    const offFaces = await bulkFaces(t, w, 20, inOther(w), FIXED_NOW + 10 * DAY, "uit");
    const before = await snapshot(t, onFaces);
    await t.mutation(sweepRef, {});
    await drainSoon(t);
    expect(await snapshot(t, onFaces)).toEqual(before);
    expect(await embeddingsOf(t, onFaces)).toBe(50);
    expect(await embeddingsOf(t, offFaces)).toBe(0);
  });

  it("een foto in geen groep: ook", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const loose = await bulkFaces(t, w, 5, [], FIXED_NOW + 10 * DAY, "los");
    await t.mutation(sweepRef, {});
    await drainSoon(t);
    expect(await embeddingsOf(t, loose)).toBe(0);
  });
});

describe("2. geen blinde vlek boven de batchgrens", () => {
  it("SWEEP_BATCH is geëxporteerd en hooguit 4000", () => {
    const batch = (facesModule as unknown as { SWEEP_BATCH?: number }).SWEEP_BATCH;
    expect(typeof batch).toBe("number");
    expect(batch!).toBeLessThanOrEqual(4000);
    expect(batch!).toBeGreaterThan(0);
  });

  it("meer gezichten in een groep die uit staat dan SWEEP_BATCH: alles weg na de geplande vervolgrondes", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const batch = (facesModule as unknown as { SWEEP_BATCH: number }).SWEEP_BATCH;
    await as.dave(t).mutation(groupsFaces.setFaceRecognition, { groupId: w.groups.other, on: false });
    const offFaces = await bulkFaces(t, w, batch + 5, inOther(w), FIXED_NOW + 10 * DAY, "uit");
    await t.mutation(sweepRef, {});
    await drainSoon(t);
    expect(await embeddingsOf(t, offFaces)).toBe(0);
  }, 300_000);

  it("4100 gezichten in een groep die aan staat, één in een groep die uit staat: het vangnet en MON1 zien die ene", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await as.dave(t).mutation(groupsFaces.setFaceRecognition, { groupId: w.groups.other, on: false });
    // De gezichten in de club verlopen eerder: in de volgorde van een index op
    // expiresAt staan ze vóór het ene gezicht in Ander.
    const onFaces = await bulkFaces(t, w, 4100, inClub(w), FIXED_NOW + 5 * DAY, "aan");
    const [offFace] = await bulkFaces(t, w, 1, inOther(w), FIXED_NOW + 20 * DAY, "uit");
    vi.setSystemTime(FIXED_NOW + 3 * HOUR);
    // WP55 invariant 4: MON1 leest de uitkomst van de controle in stappen.
    await runSwitchCheck(t);
    const lines = ((await t.query(internal.migration.integrityReport, {})) as string[]).filter(
      (l) => /gezichtskenmerken/i.test(l) && /schakelaar/i.test(l),
    );
    expect(lines).toHaveLength(1);
    await t.mutation(sweepRef, {});
    await drainSoon(t);
    expect(await embeddingsOf(t, [offFace!])).toBe(0);
    expect(await embeddingsOf(t, onFaces.slice(0, 50))).toBe(50);
  }, 300_000);
});

describe("3. ontdubbelen van switchedOn", () => {
  type Job = { name: string; args: unknown[]; scheduledTime: number; state: { kind: string } };
  const jobs = async (t: T) =>
    (await t.run(async (ctx) => await ctx.db.system.query("_scheduled_functions").collect())) as unknown as Job[];

  it("vier keer uit en aan binnen 24 uur na een ronde: precies één uitgestelde switchedOn voor de club", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    // Een oude foto zonder kenmerken (31 dagen), dan een ronde (besluit 15):
    // carol wijst een referentie aan.
    const old = await seedPhoto(t, w.users.bob, { albums: inClub(w) });
    service.set(old.photoId, [face(LEFT, person(91))]);
    await settle(t, service);
    vi.setSystemTime(FIXED_NOW + 31 * DAY);
    await t.mutation(internal.faces.forgetExpired, {});
    await consent(t, "carol");
    const p = await seedPhoto(t, w.users.carol, { albums: inClub(w) });
    service.set(p.photoId, [face(LEFT, person(7))]);
    await service.run(t);
    const faceId = await faceAt(t, "carol", p.photoId, LEFT);
    await as.carol(t).mutation(facesApi.assign, { photoId: p.photoId, userId: w.users.carol, faceId });
    await drainSoon(t);
    const round = await service.run(t);
    expect(round.claimed.map((c) => c.photoId)).toContain(old.photoId);
    vi.setSystemTime(Date.now() + HOUR);
    for (let i = 0; i < 4; i++) {
      await as.bob(t).mutation(groupsFaces.setFaceRecognition, { groupId: w.groups.club, on: false });
      await as.bob(t).mutation(groupsFaces.setFaceRecognition, { groupId: w.groups.club, on: true });
      await drainSoon(t);
    }
    const later = (await jobs(t)).filter(
      (j) =>
        (j.state.kind === "pending" || j.state.kind === "inProgress") &&
        j.name.endsWith("switchedOn") &&
        JSON.stringify(j.args).includes(w.groups.club) &&
        j.scheduledTime > Date.now(),
    );
    expect(later.length).toBe(1);
  });
});
