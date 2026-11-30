import { convexTest } from "convex-test";
import { expect, vi } from "vitest";
import type { FunctionReference } from "convex/server";
import schema from "../../convex/schema";
import { internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { faceDriftLines } from "../../convex/faces";
import { modules } from "../_helpers/modules";
import { seedMember } from "../_helpers/membership";
import {
  claim,
  DAY,
  facesInternal,
  finish,
  FIXED_NOW,
  MODEL,
  result,
  seedWorld,
  startRun,
  type Claimed,
  type R,
  type T,
  type World,
} from "./_faces";

// WP55 — de wereld op de schaal van prod (×2) en een lichte nep-service.
// Spec: docs/work-packages/WP55-gezichten-prod-schaal.md §A3–§A9.
//
// Prod (2026-11-30): 1840 foto's, 1819 publicaties, 3 groepen. De tests
// gebruiken minstens 4000 foto's. convex-test dwingt de grenzen van Convex
// alleen af met `transactionLimits` (les WP45, WP28); zonder die optie valt
// een te dure functie niet op. convex-test telt elke `db.get` als index-read,
// iets strenger dan Convex; het aantal documenten klopt goed (A1).
//
// De foto's delen één beeld in storage: `hasCompleteFormats` kijkt alleen of
// de objecten bestaan, en zo blijft het opzetten snel.

export const SCALE = 4000;

/** De grenzen van Convex (transactionLimits: true). */
export const newLimitedT = (): T => convexTest({ schema, modules, transactionLimits: true });

/**
 * De helft van de grenzen voor index-reads en documenten (A2.4): op prod liep
 * het vangnet in een time-out ("too many system operations") vóór de leesgrens.
 */
export const newHalfLimitedT = (): T =>
  convexTest({
    schema,
    modules,
    transactionLimits: { databaseQueries: 2048, documentsRead: 16_000, bytesRead: 8 * 1024 * 1024 },
  });

/** WP55 B1: MON1 zelf blijft onder 75% van de grenzen (§B1.5). */
export const newThreeQuarterLimitedT = (): T =>
  convexTest({
    schema,
    modules,
    transactionLimits: { databaseQueries: 3072, documentsRead: 24_000, bytesRead: 12 * 1024 * 1024 },
  });

export type Key = "A" | "B" | "C";
export type Kind = "photo" | "video" | "noFormats";
export type ScalePhoto = { photoId: Id<"photos">; i: number; kind: Kind; groups: Key[] };

export type ScaleWorld = {
  w: World;
  groups: Record<Key, Id<"groups">>;
  albums: Record<Key, Id<"albums">>;
  photos: ScalePhoto[];
};

export type ScaleOpts = {
  n: number;
  /** In welke groepen de foto staat (een album per groep); leeg: in geen album. */
  groups: (i: number) => Key[];
  kind?: (i: number) => Kind;
  /** Groepen met de schakelaar aan; de rest staat uit. */
  on: Key[];
  /** Wanneer de schakelaar van een groep voor het laatst gezet is (standaard 10 dagen geleden). */
  switchedAt?: Partial<Record<Key, number>>;
  /** Elke foto zijn eigen origineel, klein en groot in storage (zoals prod); standaard één gedeeld beeld. */
  distinctBlobs?: boolean;
};

/**
 * Prod-achtig, ×2: A ("Blob bibliotheek") heeft driekwart van de foto's, B
 * en C de rest; een deel staat in A én B; 1% in geen album; 2% filmpjes en 2%
 * foto's zonder formaten.
 */
export const prodLike = {
  groups: (i: number): Key[] => {
    if (i % 100 === 2) return [];
    if (i % 4 === 3) return i % 8 === 3 ? ["B"] : ["C"];
    if (i % 20 === 5) return ["A", "B"];
    return ["A"];
  },
  kind: (i: number): Kind => (i % 50 === 0 ? "video" : i % 50 === 1 ? "noFormats" : "photo"),
};

/**
 * Club "De Heeren" (A, oprichter bob), "Ander" (B, oprichter dave) en
 * "Derde" (C, oprichter bob), elk met één album. De schakelaar wordt direct
 * gezet (zoals `setFaceRecognition` hem schrijft), zonder FG1/FG2: de foto's
 * komen er pas daarna in.
 */
export async function scaleWorld(t: T, opts: ScaleOpts): Promise<ScaleWorld> {
  const w = await seedWorld(t, { faces: false });
  const { third, thirdAlbum } = await t.run(async (ctx) => {
    const third = await ctx.db.insert("groups", { name: "Derde", createdBy: w.users.bob, createdAt: Date.now() });
    const thirdAlbum = await ctx.db.insert("albums", {
      groupId: third,
      name: "Derde album",
      createdBy: w.users.bob,
      createdAt: Date.now(),
    });
    return { third, thirdAlbum };
  });
  await seedMember(t, { groupId: third, userId: w.users.bob, role: "admin" });
  await seedMember(t, { groupId: third, userId: w.users.alice, role: "member" });
  const groups: Record<Key, Id<"groups">> = { A: w.groups.club, B: w.groups.other, C: third };
  const albums: Record<Key, Id<"albums">> = { A: w.albums.club, B: w.albums.other, C: thirdAlbum };
  await t.run(async (ctx) => {
    for (const key of ["A", "B", "C"] as const) {
      await ctx.db.patch(groups[key], {
        faceRecognition: opts.on.includes(key),
        faceRecognitionAt: opts.switchedAt?.[key] ?? FIXED_NOW - 10 * DAY,
      });
    }
  });
  // Eén gedeeld beeld, tenzij elke foto zijn eigen heeft (dan geen wees in storage).
  const blob = opts.distinctBlobs
    ? (null as unknown as Id<"_storage">)
    : await t.run(async (ctx) => await ctx.storage.store(new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])])));
  const photos: ScalePhoto[] = [];
  const CHUNK = 500;
  for (let start = 0; start < opts.n; start += CHUNK) {
    const batch = await t.run(async (ctx) => {
      const out: ScalePhoto[] = [];
      for (let i = start; i < Math.min(start + CHUNK, opts.n); i++) {
        const kind = opts.kind?.(i) ?? "photo";
        const keys = opts.groups(i);
        const owner = [w.users.alice, w.users.bob, w.users.carol][i % 3]!;
        const photoId = await ctx.db.insert("photos", {
          ownerId: owner,
          storageId: opts.distinctBlobs ? await ctx.storage.store(new Blob([new Uint8Array([0xff, 0xd8, i % 256, 1])])) : blob,
          mimeType: "image/jpeg",
          width: 1600,
          height: 1200,
          ...(kind === "noFormats"
            ? {}
            : opts.distinctBlobs
              ? {
                  formats: {
                    klein: await ctx.storage.store(new Blob([new Uint8Array([0xff, 0xd8, i % 256, 2])])),
                    groot: await ctx.storage.store(new Blob([new Uint8Array([0xff, 0xd8, i % 256, 3])])),
                  },
                }
              : { formats: { klein: blob, groot: blob } }),
          ...(kind === "video" ? { video: { key: `videos/schaal-${i}.mp4`, durationMs: 4000, bytes: 1000 } } : {}),
          createdAt: Date.now(),
        });
        for (const key of keys) {
          await ctx.db.insert("albumPhotos", {
            albumId: albums[key],
            photoId,
            groupId: groups[key],
            addedAt: Date.now(),
            addedBy: owner,
          });
        }
        out.push({ photoId, i, kind, groups: keys });
      }
      return out;
    });
    photos.push(...batch);
  }
  // photoCount klopt (anders meldt MON1 drift die niets met dit WP te maken heeft).
  await t.run(async (ctx) => {
    for (const [k, owner] of [w.users.alice, w.users.bob, w.users.carol].entries()) {
      await ctx.db.patch(owner, { photoCount: photos.filter((p) => p.i % 3 === k).length });
    }
  });
  return { w, groups, albums, photos };
}

/** Wat de service moet krijgen: een foto met formaten, geen filmpje, in een groep die aan staat. */
export function claimable(world: ScaleWorld, on: Key[]): Set<string> {
  return new Set(
    world.photos.filter((p) => p.kind === "photo" && p.groups.some((g) => on.includes(g))).map((p) => p.photoId as string),
  );
}

async function body(res: Response): Promise<{ status: number; text: string; json: R | null }> {
  const text = await res.text();
  let json: R | null = null;
  try {
    json = JSON.parse(text) as R;
  } catch {
    json = null;
  }
  return { status: res.status, text, json };
}

/** `POST /faces/runs` dat moet lukken (geen 500); geeft het runId. */
export async function begin(t: T): Promise<string> {
  const res = await body(await startRun(t));
  expect(res.status, `POST /faces/runs: ${res.status} ${res.text.slice(0, 300)}`).toBe(200);
  return res.json!.runId as string;
}

export async function end(t: T, runId: string): Promise<void> {
  const res = await body(await finish(t, runId));
  expect(res.status, `POST /faces/finish: ${res.status} ${res.text.slice(0, 300)}`).toBe(200);
}

/** Eén claim die moet lukken (geen 500). */
export async function claimBatch(t: T, runId: string, limit = 50): Promise<Claimed[]> {
  const res = await body(await claim(t, runId, limit));
  expect(res.status, `POST /faces/claim: ${res.status} ${res.text.slice(0, 300)}`).toBe(200);
  return res.json!.photos as Claimed[];
}

/** Een resultaat zonder gezichten voor een geclaimde foto. */
export async function storeEmpty(t: T, runId: string, photoId: string): Promise<void> {
  const res = await body(await result(t, { runId, photoId, model: MODEL, faces: [] }));
  expect(res.status, `POST /faces/result: ${res.status} ${res.text.slice(0, 300)}`).toBe(200);
  expect(res.json!.result).toBe("stored");
}

/**
 * Zoals de service (services/faces/faces_service/run.py): beginnen, claimen
 * tot het antwoord leeg is, per foto een resultaat (zonder gezichten; het
 * beeld halen slaan we over, dat leest alleen), afmelden. Elke route moet
 * 200 geven: een 500 is precies de fout van prod.
 */
export async function serviceRun(
  t: T,
  opts: { maxClaims?: number; afterFirstClaim?: () => Promise<void> } = {},
): Promise<{ runId: string; claimed: Claimed[] }> {
  const runId = await begin(t);
  const claimed: Claimed[] = [];
  const maxClaims = opts.maxClaims ?? 400;
  for (let n = 0; ; n++) {
    if (n >= maxClaims) throw new Error(`serviceRun: na ${maxClaims} claims nog steeds foto's`);
    const batch = await claimBatch(t, runId);
    if (n === 0 && opts.afterFirstClaim) await opts.afterFirstClaim();
    if (batch.length === 0) break;
    for (const item of batch) {
      claimed.push(item);
      await storeEmpty(t, runId, item.photoId);
    }
  }
  await end(t, runId);
  return { runId, claimed };
}

/** De laatste run volgens `faces:status` (ook een test van `status` op schaal). */
export async function lastRun(t: T): Promise<R> {
  const status = (await t.query(facesInternal.status, {})) as R;
  expect(status.lastRun, "faces:status geeft de laatste run").not.toBeNull();
  return status.lastRun as R;
}

/** Per foto het aantal rijen in `faceScans`. */
export async function scanCounts(t: T): Promise<Map<string, number>> {
  const photoIds = await t.run(async (ctx) => (await ctx.db.query("faceScans").collect()).map((s) => s.photoId as string));
  const out = new Map<string, number>();
  for (const id of photoIds) out.set(id, (out.get(id) ?? 0) + 1);
  return out;
}

/** Geplande functies die faalden (bv. op een grens van Convex). */
export async function failedScheduled(t: T): Promise<string[]> {
  return await t.run(async (ctx) => {
    const all = await ctx.db.system.query("_scheduled_functions").collect();
    return all.filter((j) => j.state.kind === "failed").map((j) => j.name);
  });
}

/** Alle geplande functies laten lopen, ook wat ze zelf weer plannen. */
export async function drainAll(t: T): Promise<void> {
  await t.finishAllScheduledFunctions(vi.runAllTimers);
}

// --- gezichten rechtstreeks in de database ---------------------------------------

function vec(i: number): number[] {
  const v = new Array<number>(128).fill(0);
  v[i % 128] = 1;
  v[(i * 7 + 3) % 128] = (v[(i * 7 + 3) % 128] ?? 0) + 0.5;
  return v;
}

export type SeededFace = {
  faceId: Id<"faces">;
  photoId: Id<"photos">;
  /** auto: automatisch toegewezen; open: in een groepje; manual: met de hand (referentie). */
  sort: "auto" | "open" | "manual";
};

/**
 * Op elke derde foto (geen filmpje, met formaten) twee gezichten met
 * kenmerken: één automatisch toegewezen aan carol, één in een groepje (vier
 * gezichten per groepje). Op elke dertigste ook een gezicht dat alice met de
 * hand aanwees (een referentie, met haar beslissing). Met de velden die
 * WP43 gebruikt (hasEmbedding, cluster, expiresAt, open, how, ref).
 */
export async function seedFaces(
  t: T,
  world: ScaleWorld,
  opts: { every?: number; only?: (p: ScalePhoto) => boolean } = {},
): Promise<SeededFace[]> {
  const every = opts.every ?? 3;
  const targets = world.photos.filter((p) => p.kind === "photo" && p.i % every === 0 && (opts.only?.(p) ?? true));
  const out: SeededFace[] = [];
  const CHUNK = 250;
  for (let start = 0; start < targets.length; start += CHUNK) {
    const chunk = targets.slice(start, start + CHUNK);
    const batch = await t.run(async (ctx) => {
      const made: SeededFace[] = [];
      for (const p of chunk) {
        const auto = await ctx.db.insert("faces", {
          photoId: p.photoId,
          box: { x: 0.1, y: 0.2, w: 0.2, h: 0.25 },
          score: 0.95,
          hasEmbedding: true,
          userId: world.w.users.carol,
          how: "auto",
        });
        await ctx.db.insert("faceEmbeddings", { faceId: auto, embedding: vec(p.i) });
        made.push({ faceId: auto, photoId: p.photoId, sort: "auto" });
        const open = await ctx.db.insert("faces", {
          photoId: p.photoId,
          box: { x: 0.6, y: 0.2, w: 0.2, h: 0.25 },
          score: 0.9,
          hasEmbedding: true,
          cluster: `schaal-${Math.floor(p.i / 12)}`,
          expiresAt: FIXED_NOW + 20 * DAY,
          open: true,
        });
        await ctx.db.insert("faceEmbeddings", { faceId: open, embedding: vec(p.i + 1), open: true });
        made.push({ faceId: open, photoId: p.photoId, sort: "open" });
        if (p.i % 30 === 0) {
          const manual = await ctx.db.insert("faces", {
            photoId: p.photoId,
            box: { x: 0.4, y: 0.5, w: 0.15, h: 0.2 },
            score: 0.97,
            hasEmbedding: true,
            userId: world.w.users.alice,
            how: "member",
            ref: true,
          });
          await ctx.db.insert("faceEmbeddings", { faceId: manual, embedding: vec(p.i + 2) });
          await ctx.db.insert("photoPeople", {
            photoId: p.photoId,
            userId: world.w.users.alice,
            on: true,
            by: "member",
            at: Date.now(),
            box: { x: 0.4, y: 0.5, w: 0.15, h: 0.2 },
          });
          made.push({ faceId: manual, photoId: p.photoId, sort: "manual" });
        }
      }
      return made;
    });
    out.push(...batch);
  }
  return out;
}

/** Of de foto in een groep staat waarvan de schakelaar aan staat. */
export function inOnGroup(world: ScaleWorld, photoId: string, on: Key[]): boolean {
  const p = world.photos.find((x) => x.photoId === photoId);
  return !!p && p.groups.some((g) => on.includes(g));
}

export type FaceState = { embedding: boolean; userId?: string; how?: string; cluster?: string; open?: boolean };

/** Per gezicht: heeft het nog kenmerken, en zijn lid en groepje. */
export async function faceStates(
  t: T,
): Promise<Map<string, FaceState>> {
  const rows = await t.run(async (ctx) => {
    const withEmbedding = new Set<string>();
    for (const e of await ctx.db.query("faceEmbeddings").collect()) withEmbedding.add(e.faceId);
    const out: [string, FaceState][] = [];
    for (const f of await ctx.db.query("faces").collect()) {
      out.push([
        f._id,
        {
          embedding: withEmbedding.has(f._id) && f.hasEmbedding === true,
          ...(f.userId !== undefined ? { userId: f.userId } : {}),
          ...(f.how !== undefined ? { how: f.how } : {}),
          ...(f.cluster !== undefined ? { cluster: f.cluster } : {}),
          ...(f.open !== undefined ? { open: f.open } : {}),
        },
      ]);
    }
    return out;
  });
  return new Map(rows);
}

// --- MON1 ---------------------------------------------------------------------------

/**
 * Het gezichtendeel van MON1 (`faceDriftLines`, dat `collectDriftLines` in
 * convex/monitoring.ts aanroept) in één transactie, met wat het las. De rest
 * van MON1 zit er niet in (buiten de scope, §A7).
 */
export async function faceMonitor(
  t: T,
): Promise<{ lines: string[]; documentsRead: number; databaseQueries: number }> {
  return await t.run(async (ctx) => {
    const lines = await faceDriftLines(ctx);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const m = await (ctx as any).meta.getTransactionMetrics();
    return { lines, documentsRead: m.documentsRead.used as number, databaseQueries: m.databaseQueries.used as number };
  });
}

/** De regel van A11 (WP43): kenmerken buiten een groep met de schakelaar aan. */
export const isStuckLine = (l: string): boolean => /gezichtskenmerken/i.test(l) && /schakelaar/i.test(l);
/** §A5: de controle liep niet. */
export const isNotRunLine = (l: string): boolean => /schakelaar/i.test(l) && /controle/i.test(l) && /liep niet/i.test(l);

/** Het aantal gezichten in de regel van A11. */
export function stuckCount(lines: string[]): number {
  const found = lines.filter(isStuckLine);
  if (found.length === 0) return 0;
  expect(found).toHaveLength(1);
  const m = /(\d+)\s+gezicht/.exec(found[0]!);
  expect(m, found[0]).not.toBeNull();
  return Number(m![1]);
}

// --- WP55 §A5: de controle (forward-declared; bestaat nog niet) ---------------------

export const checkSwitchedOffRef = (
  internal as unknown as {
    faces: { checkSwitchedOff: FunctionReference<"mutation", "internal", Record<string, never>> };
  }
).faces.checkSwitchedOff;

/**
 * Alleen wat nu aan de beurt is laten lopen, ook een keten van stappen die
 * zichzelf direct opnieuw plant; niet wat voor later gepland staat (zoals een
 * uitgestelde ronde van besluit 15). De klok schuift daarbij nauwelijks.
 */
export async function drainDue(t: T): Promise<void> {
  for (let i = 0; i < 2000; i++) {
    const due = await t.run(async (ctx) => {
      const now = Date.now();
      return (await ctx.db.system.query("_scheduled_functions").collect()).some(
        (j) => (j.state.kind === "pending" && j.scheduledTime <= now + 1000) || j.state.kind === "inProgress",
      );
    });
    if (!due) return;
    vi.advanceTimersByTime(1);
    await t.finishInProgressScheduledFunctions();
  }
  throw new Error("drainDue: na 2000 stappen nog steeds geplande functies");
}

/** De controle van §A5 starten en zijn stappen laten lopen. */
export async function runSwitchCheck(t: T): Promise<void> {
  await t.mutation(checkSwitchedOffRef, {});
  await drainDue(t);
}

// --- WP55 B1: de controle van de verwijzingen (forward-declared; bestaat nog niet) ----

export const checkReferencesRef = (
  internal as unknown as {
    monitoring: { checkReferences: FunctionReference<"mutation", "internal", Record<string, never>> };
  }
).monitoring.checkReferences;

export const integrityCheckRef = (
  internal as unknown as {
    monitoring: { integrityCheck: FunctionReference<"mutation", "internal", Record<string, never>> };
  }
).monitoring.integrityCheck;

/** De controle van de verwijzingen (B1) starten en zijn stappen laten lopen. */
export async function runReferencesCheck(t: T): Promise<void> {
  await t.mutation(checkReferencesRef, {});
  await drainDue(t);
}

/**
 * MON1 één keer (`integrityCheck`), en de regels die hij meldde: de regels
 * van de drift-mail die hij inplant. Geen mail: geen regels.
 */
export async function runMon1(t: T): Promise<string[]> {
  const before = new Set(
    await t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).map((j) => j._id as string)),
  );
  await t.mutation(integrityCheckRef, {});
  const jobs = await t.run(async (ctx) =>
    (await ctx.db.system.query("_scheduled_functions").collect()).map((j) => ({
      id: j._id as string,
      name: j.name,
      args: j.args as unknown[],
    })),
  );
  const mail = jobs.find((j) => !before.has(j.id) && j.name.endsWith("sendMonitoringAlert"));
  const arg = (mail?.args[0] ?? null) as { kind?: string; lines?: string[] } | null;
  return arg?.kind === "drift" ? (arg.lines ?? []) : [];
}

/** Een regel van de controle van de verwijzingen: `<tabel>/<id>: <veld> dangling|ontbreekt`. */
export const isReferenceLine = (l: string): boolean => /^[A-Za-z_]+\/[^:]+: \w+ (dangling|ontbreekt)$/.test(l);
/** B1: de controle van de verwijzingen liep niet. */
export const isReferencesNotRunLine = (l: string): boolean =>
  /verwijzingen/i.test(l) && /controle/i.test(l) && /liep niet/i.test(l);

/**
 * De stand na een volledige ronde over Blob bibliotheek (A), ×2: een rij in
 * `faceScans` per foto, en op elke foto in A twee gezichten met kenmerken
 * (automatisch en in een groepje), op elke dertigste ook een met de hand.
 */
export async function afterBlobRound(t: T, world: ScaleWorld): Promise<SeededFace[]> {
  const CHUNK = 1000;
  for (let start = 0; start < world.photos.length; start += CHUNK) {
    const chunk = world.photos.slice(start, start + CHUNK);
    await t.run(async (ctx) => {
      for (const p of chunk) {
        const done = p.kind === "photo" && p.groups.includes("A");
        await ctx.db.insert("faceScans", {
          photoId: p.photoId,
          photoCreatedAt: FIXED_NOW,
          todo: false,
          failures: 0,
          ...(done ? { orientation: 1, model: "yunet-2023mar+sface-2021dec", firstResultAt: FIXED_NOW } : {}),
        });
      }
    });
  }
  return await seedFaces(t, world, { every: 1, only: (p) => p.groups.includes("A") });
}

/**
 * Grote groepjes, zoals na een eerste ronde over Blob bibliotheek: op elke
 * foto twee open gezichten met kenmerken, in groepjes van `size` foto's. Het
 * ene groepje loopt in volgorde van de foto's, het andere springt (elke
 * `n / size`-de foto), zodat de foto's van een groepje verspreid liggen.
 * Geeft de sleutels met het aantal foto's per groepje.
 */
export async function seedBigClusters(t: T, world: ScaleWorld, size: number): Promise<Map<string, number>> {
  const photos = world.photos.filter((p) => p.kind === "photo");
  const groups = Math.ceil(photos.length / size);
  const counts = new Map<string, number>();
  const CHUNK = 250;
  for (let start = 0; start < photos.length; start += CHUNK) {
    const chunk = photos.slice(start, start + CHUNK).map((p, k) => ({ p, idx: start + k }));
    const keys = await t.run(async (ctx) => {
      const used: string[] = [];
      for (const { p, idx } of chunk) {
        const clusterKeys = [`groot-${Math.floor(idx / size)}`, `verspreid-${idx % groups}`];
        for (const [j, cluster] of clusterKeys.entries()) {
          const faceId = await ctx.db.insert("faces", {
            photoId: p.photoId,
            box: { x: 0.1 + 0.4 * j, y: 0.2, w: 0.2, h: 0.25 },
            score: 0.9,
            hasEmbedding: true,
            cluster,
            expiresAt: FIXED_NOW + 20 * DAY,
            open: true,
          });
          await ctx.db.insert("faceEmbeddings", { faceId, embedding: vec(idx + j), open: true });
          used.push(cluster);
        }
      }
      return used;
    });
    for (const k of keys) counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  return counts;
}

/** De samenvattingen van een groep: per groepje het aantal foto's. */
export async function summaryCounts(t: T, groupId: Id<"groups">): Promise<Map<string, number>> {
  const rows = await t.run(async (ctx) =>
    (await ctx.db.query("clusterSummaries").collect())
      .filter((r) => r.groupId === groupId)
      .map((r) => [r.cluster, r.photoCount] as [string, number]),
  );
  return new Map(rows);
}
