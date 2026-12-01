import { vi } from "vitest";
import { TransactionMetricsTracker } from "convex-test/dist/transactionMetrics.js";
import { internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { registerUser } from "../_helpers/auth";
import { seedMember } from "../_helpers/membership";
import { DAY, FIXED_NOW, type T } from "./_faces";
import { SCALE, scaleWorld, type ScaleWorld } from "./_scale";

// WP56 — gezichten snel toewijzen. Spec:
// docs/work-packages/WP56-gezichten-snel-toewijzen.md §A1–§A9.
//
// Twee hulpmiddelen:
// 1. Een leesmeter. convex-test houdt per transactie bij wat hij las
//    (`getTransactionMetrics`), maar geeft dat niet naar buiten voor een
//    mutation of een geplande functie. De meter telt mee met elke read die
//    convex-test telt, per transactie. Zo is te meten wat één mutation leest,
//    en wat al het geplande werk na een toewijzing samen leest (§A4).
// 2. De wereld van invariant 2: twee keer prod. Eén groep ("De Heeren", A)
//    met 4000 foto's, 20 leden met toestemming, 19 van hen met 50
//    referenties, ruim 5000 gezichten met kenmerken. Rechtstreeks in de
//    database, als vast punt: een volledige herbeoordeling verandert niets
//    (getoetst in wp56.test.ts op een kleinere wereld met dezelfde opbouw).

// --- de leesmeter ---------------------------------------------------------------

export type Tx = { documents: number; bytes: number; queries: number };
export type Reads = {
  /** Het aantal transacties dat iets las. */
  transactions: number;
  documents: number;
  bytes: number;
  /** Index-reads (convex-test telt elke `get` als een index-read). */
  queries: number;
  maxDocuments: number;
  maxQueries: number;
  maxBytes: number;
};

let active: Tx[] | null = null;
const perTracker = new WeakMap<object, Tx>();
/** Optioneel: boven zoveel documenten samen faalt elke volgende read (snel stoppen). */
let stopAt: number | null = null;
let total = 0;
export const STOPPED = "WP56-meter: gestopt, ruim boven de grens";

function txOf(tracker: object): Tx | null {
  if (active === null) return null;
  let tx = perTracker.get(tracker);
  if (!tx) {
    tx = { documents: 0, bytes: 0, queries: 0 };
    perTracker.set(tracker, tx);
    active.push(tx);
  }
  return tx;
}

type TrackerProto = { trackRead: (bytes: number) => void; trackIndexRange: () => void };
const proto = TransactionMetricsTracker.prototype as unknown as TrackerProto & { __wp56?: boolean };
if (!proto.__wp56) {
  proto.__wp56 = true;
  const read = proto.trackRead;
  const range = proto.trackIndexRange;
  proto.trackRead = function (this: object, bytes: number) {
    const tx = txOf(this);
    if (tx) {
      tx.documents += 1;
      tx.bytes += bytes;
      total += 1;
      if (stopAt !== null && total > stopAt) throw new Error(STOPPED);
    }
    return read.call(this, bytes);
  };
  proto.trackIndexRange = function (this: object) {
    const tx = txOf(this);
    if (tx) tx.queries += 1;
    return range.call(this);
  };
}

function summarize(txs: Tx[]): Reads {
  return {
    transactions: txs.length,
    documents: txs.reduce((n, x) => n + x.documents, 0),
    bytes: txs.reduce((n, x) => n + x.bytes, 0),
    queries: txs.reduce((n, x) => n + x.queries, 0),
    maxDocuments: Math.max(0, ...txs.map((x) => x.documents)),
    maxQueries: Math.max(0, ...txs.map((x) => x.queries)),
    maxBytes: Math.max(0, ...txs.map((x) => x.bytes)),
  };
}

/** Wat `fn` liet lezen, over alle transacties die tijdens `fn` liepen. */
export async function metered<R>(fn: () => Promise<R>): Promise<{ result: R; reads: Reads }> {
  if (active !== null) throw new Error("metered: al een meter actief");
  const txs: Tx[] = [];
  active = txs;
  try {
    const result = await fn();
    return { result, reads: summarize(txs) };
  } finally {
    active = null;
  }
}

// --- geplande functies -----------------------------------------------------------

export type Job = { id: string; name: string; state: string };

export async function jobIds(t: T): Promise<Set<string>> {
  return new Set(
    await t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).map((j) => j._id as string)),
  );
}

/** De geplande functies die er sinds `before` bij kwamen, met hun stand. */
export async function jobsSince(t: T, before: Set<string>): Promise<Job[]> {
  const all = await t.run(async (ctx) =>
    (await ctx.db.system.query("_scheduled_functions").collect()).map((j) => ({
      id: j._id as string,
      name: j.name,
      state: j.state.kind as string,
    })),
  );
  return all.filter((j) => !before.has(j.id));
}

/**
 * Alles wat nu gepland staat (en wat dat weer plant) laten lopen, met de
 * meter. Geeft wat het las en welke geplande functies liepen. Niet wat voor
 * later gepland staat (zoals een uitgestelde ronde van besluit 15). De meter
 * loopt alleen terwijl de geplande functies lopen, niet tijdens het kijken
 * of er nog iets te doen is.
 */
export async function drainMetered(
  t: T,
  before: Set<string>,
  stopAfter?: { documents: number },
): Promise<{ reads: Reads; jobs: Job[]; stopped: boolean }> {
  if (active !== null) throw new Error("drainMetered: al een meter actief");
  const txs: Tx[] = [];
  // Ruim over de grens: stoppen. Een te dure toewijzing kan in convex-test een
  // half uur duren; de test faalt dan toch al. Elke read daarna faalt, zodat
  // de rest van de geplande functies snel afloopt (als "failed").
  total = 0;
  stopAt = stopAfter?.documents ?? null;
  for (let i = 0; ; i++) {
    if (i >= 5000) throw new Error("drainMetered: na 5000 stappen nog steeds geplande functies");
    const due = await t.run(async (ctx) => {
      const now = Date.now();
      return (await ctx.db.system.query("_scheduled_functions").collect()).some(
        (j) => (j.state.kind === "pending" && j.scheduledTime <= now + 60_000) || j.state.kind === "inProgress",
      );
    });
    if (!due) break;
    vi.advanceTimersByTime(1000);
    active = txs;
    try {
      await t.finishInProgressScheduledFunctions();
    } finally {
      active = null;
    }
  }
  const stopped = stopAt !== null && total > stopAt;
  stopAt = null;
  const jobs = (await jobsSince(t, before)).filter((j) => j.state !== "pending");
  return { reads: summarize(txs), jobs, stopped };
}

// --- de stand van de gezichten --------------------------------------------------

export type FaceRow = {
  photoId: string;
  userId?: string;
  how?: string;
  embedding: boolean;
  cluster?: string;
  open?: boolean;
  expiresAt?: number;
  notMember?: boolean;
  ref?: boolean;
  refScope?: string;
  neverRef?: boolean;
  refPending?: boolean;
};

/** Per gezicht alles wat het indelen schrijft, en of er echt kenmerken zijn. */
export async function faceRows(t: T): Promise<Map<string, FaceRow>> {
  const rows = await t.run(async (ctx) => {
    const withEmbedding = new Set<string>();
    for (const e of await ctx.db.query("faceEmbeddings").collect()) withEmbedding.add(e.faceId);
    const out: [string, FaceRow][] = [];
    for (const f of await ctx.db.query("faces").collect()) {
      const row: FaceRow = { photoId: f.photoId, embedding: withEmbedding.has(f._id) && f.hasEmbedding === true };
      for (const k of ["userId", "how", "cluster", "open", "expiresAt", "notMember", "ref", "refScope", "neverRef", "refPending"] as const) {
        if (f[k] !== undefined) (row as Record<string, unknown>)[k] = f[k];
      }
      out.push([f._id as string, row]);
    }
    return out;
  });
  return new Map(rows);
}

/** De samenvattingen van de groepjes: per (groep, groepje) aantal en voorbeelden. */
export async function summaryRows(t: T): Promise<Map<string, string>> {
  const rows = await t.run(async (ctx) =>
    (await ctx.db.query("clusterSummaries").collect()).map(
      (r) =>
        [
          `${r.groupId}/${r.cluster}`,
          JSON.stringify({ photoCount: r.photoCount, samples: r.samples.map((x: { faceId: string; photoId: string }) => [x.faceId, x.photoId]) }),
        ] as [string, string],
    ),
  );
  return new Map(rows);
}

/** De gezichten waarvan de stand verschilt (voor een leesbare fout). */
export function diffRows(before: Map<string, FaceRow>, after: Map<string, FaceRow>): string[] {
  const out: string[] = [];
  for (const id of new Set([...before.keys(), ...after.keys()])) {
    const a = JSON.stringify(before.get(id) ?? null);
    const b = JSON.stringify(after.get(id) ?? null);
    if (a !== b) out.push(`${id}: ${a} -> ${b}`);
  }
  return out;
}

/**
 * Het orakel: de volledige herbeoordeling van nu. Elke foto met een rij in
 * faceScans opnieuw (`reassessPhotos`, dat in A2.6 "deze foto's helemaal
 * opnieuw" blijft), in stukken van 25, en daarna alles wat dat plant.
 */
export async function fullReassessment(t: T): Promise<void> {
  const photoIds = await t.run(async (ctx) => (await ctx.db.query("faceScans").collect()).map((s) => s.photoId));
  for (let i = 0; i < photoIds.length; i += 25) {
    await t.mutation(internal.faces.reassessPhotos, { photoIds: photoIds.slice(i, i + 25), rescan: false });
  }
  await t.finishAllScheduledFunctions(vi.runAllTimers);
}

// --- de wereld van invariant 2 ----------------------------------------------------

/** Een eenheidsvector op `dim`, met een beetje ruis op een van de laatste 8 dimensies. */
export function look(dim: number, noise: number): number[] {
  const v = new Array<number>(128).fill(0);
  v[dim] = 0.995;
  v[120 + (noise % 8)] = Math.sqrt(1 - 0.995 * 0.995);
  return v;
}

const SLOT = {
  ref: { x: 0.05, y: 0.1, w: 0.15, h: 0.2 },
  auto: { x: 0.3, y: 0.1, w: 0.15, h: 0.2 },
  x: { x: 0.55, y: 0.1, w: 0.15, h: 0.2 },
  stranger: { x: 0.8, y: 0.1, w: 0.15, h: 0.2 },
};
export { SLOT };

export type Wp56World = ScaleWorld & {
  /** De 20 leden met toestemming in A; `members[0]` is bob (oprichter), `x` is alice. */
  members: Id<"users">[];
  /** alice: toestemming, nog geen referenties; haar gezichten staan open in groepjes `x-*`. */
  x: Id<"users">;
  /** carol: 50 referenties en automatisch op 800 foto's. */
  big: Id<"users">;
  /** Per lid (behalve alice) de foto's met zijn referenties, oudste eerst. */
  refPhotos: Map<string, Id<"photos">[]>;
  /** Per lid de foto's waarop hij automatisch staat. */
  autoPhotos: Map<string, Id<"photos">[]>;
  /** De foto's met een open gezicht van alice, per groepje. */
  xClusters: Map<string, Id<"photos">[]>;
  /** Het id van het gezicht van alice per foto. */
  xFaces: Map<string, Id<"faces">>;
  /** De groepjes van onbekenden. */
  strangerClusters: Map<string, Id<"photos">[]>;
  /** Foto's met een gezicht zonder kenmerken, zonder lid en zonder "geen lid" (besluit 15: de ronde). */
  forgottenPhotos: Id<"photos">[];
  faceCount: number;
};

export const MEMBERS = 20;
export const REFS = 50;
export const BIG_AUTO = 800;
export const OTHER_AUTO = 80;
export const X_PHOTOS = 150;
export const STRANGER_PHOTOS = 1800;
export const CLUSTER_SIZE = 12;
export const FORGOTTEN = 300;

/**
 * De wereld van invariant 2 (§A4.1). `n` foto's in A (standaard 4000).
 * Leden: bob (0), carol (1, "big"), frank (2), 16 extra (3..18) en alice
 * (19, "x"). Persoon i heeft het uiterlijk `look(i, …)`; onbekenden 30..119.
 * - refs: de 19 leden behalve alice elk 50 referenties (met de hand door het
 *   lid zelf, met zijn beslissing), op de foto's 0..949;
 * - auto: carol op 800 foto's (1000..1799), de 18 anderen elk op 80
 *   (1800..3239), automatisch;
 * - alice: een open gezicht op 150 foto's verspreid over de hele groep, in
 *   groepjes van 12 (`x-0` …);
 * - onbekenden: een open gezicht op 1800 foto's, in groepjes van 12;
 * - vergeten: op 300 foto's (3600..3899) een gezicht zonder kenmerken, zonder
 *   lid en zonder "geen lid" (de 30 dagen voorbij): de ronde van besluit 15.
 * Met `scale` < 1 alles naar verhouding kleiner (voor het orakel).
 */
export async function wp56World(t: T, opts: { n?: number; scale?: number } = {}): Promise<Wp56World> {
  const n = opts.n ?? SCALE;
  const s = opts.scale ?? 1;
  const world = await scaleWorld(t, { n, groups: () => ["A"], on: ["A"] });
  const { w } = world;
  const extra: Id<"users">[] = [];
  for (let i = 0; i < MEMBERS - 4; i++) {
    const id = await registerUser(t, `user_lid${i}`, `lid${i}@x.com`, `Lid ${i}`);
    await seedMember(t, { groupId: world.groups.A, userId: id, role: "member" });
    extra.push(id);
  }
  const members = [w.users.bob, w.users.carol, w.users.frank, ...extra, w.users.alice];
  await t.run(async (ctx) => {
    for (const userId of members) await ctx.db.insert("faceConsents", { userId, since: FIXED_NOW - 5 * DAY });
  });

  const photo = (i: number) => world.photos[i % n]!.photoId;
  type Plan = {
    i: number;
    slot: keyof typeof SLOT;
    dim: number;
    noise: number;
    userId?: Id<"users">;
    kind: "ref" | "auto" | "open" | "forgotten";
    cluster?: string;
  };
  const plans: Plan[] = [];
  const refs = Math.round(REFS * Math.min(1, s * 1)) || 1;
  const refPhotos = new Map<string, Id<"photos">[]>();
  const autoPhotos = new Map<string, Id<"photos">[]>();
  const withRefs = members.slice(0, MEMBERS - 1);
  // Referenties: per lid de oudste eerst (oplopend in de tijd).
  for (let r = 0; r < refs; r++) {
    for (const [m, userId] of withRefs.entries()) {
      const i = r * withRefs.length + m;
      plans.push({ i, slot: "ref", dim: m, noise: i, userId, kind: "ref" });
      refPhotos.set(userId, [...(refPhotos.get(userId) ?? []), photo(i)]);
    }
  }
  const refEnd = refs * withRefs.length;
  const bigAuto = Math.round(BIG_AUTO * s);
  const otherAuto = Math.round(OTHER_AUTO * s);
  const autoStart = Math.max(refEnd, Math.round(1000 * s));
  for (let k = 0; k < bigAuto; k++) {
    const i = autoStart + k;
    plans.push({ i, slot: "auto", dim: 1, noise: i, userId: w.users.carol, kind: "auto" });
    autoPhotos.set(w.users.carol, [...(autoPhotos.get(w.users.carol) ?? []), photo(i)]);
  }
  for (const [m, userId] of withRefs.entries()) {
    if (m === 1) continue;
    const base = autoStart + bigAuto + (m < 1 ? m : m - 1) * otherAuto;
    for (let k = 0; k < otherAuto; k++) {
      const i = base + k;
      plans.push({ i, slot: "auto", dim: m, noise: i, userId, kind: "auto" });
      autoPhotos.set(userId, [...(autoPhotos.get(userId) ?? []), photo(i)]);
    }
  }
  const xCount = Math.round(X_PHOTOS * s);
  const xClusters = new Map<string, Id<"photos">[]>();
  const xIdx: number[] = [];
  for (let k = 0; k < xCount; k++) {
    const i = (k * 13 + 7) % n;
    const cluster = `x-${Math.floor(k / CLUSTER_SIZE)}`;
    plans.push({ i, slot: "x", dim: MEMBERS - 1, noise: i, kind: "open", cluster });
    xClusters.set(cluster, [...(xClusters.get(cluster) ?? []), photo(i)]);
    xIdx.push(i);
  }
  const strangerCount = Math.round(STRANGER_PHOTOS * s);
  const strangerClusters = new Map<string, Id<"photos">[]>();
  for (let k = 0; k < strangerCount; k++) {
    const i = (k * 2 + 1) % n;
    const c = Math.floor(k / CLUSTER_SIZE);
    const cluster = `s-${c}`;
    plans.push({ i, slot: "stranger", dim: 30 + (c % 90), noise: i, kind: "open", cluster });
    strangerClusters.set(cluster, [...(strangerClusters.get(cluster) ?? []), photo(i)]);
  }

  const forgottenPhotos: Id<"photos">[] = [];
  const forgottenStart = Math.round(3600 * s);
  for (let k = 0; k < Math.round(FORGOTTEN * s); k++) {
    const i = forgottenStart + k;
    plans.push({ i, slot: "stranger", dim: 0, noise: 0, kind: "forgotten" });
    forgottenPhotos.push(photo(i));
  }

  // faceScans: elke foto is verwerkt.
  const CHUNK = 1000;
  for (let start = 0; start < n; start += CHUNK) {
    await t.run(async (ctx) => {
      for (let i = start; i < Math.min(start + CHUNK, n); i++) {
        await ctx.db.insert("faceScans", {
          photoId: photo(i),
          photoCreatedAt: FIXED_NOW,
          todo: false,
          failures: 0,
          orientation: 1,
          model: "yunet-2023mar+sface-2021dec",
          firstResultAt: FIXED_NOW - DAY,
        });
      }
    });
  }

  const xFaces = new Map<string, Id<"faces">>();
  const FACE_CHUNK = 400;
  for (let start = 0; start < plans.length; start += FACE_CHUNK) {
    const chunk = plans.slice(start, start + FACE_CHUNK);
    const made = await t.run(async (ctx) => {
      const out: [string, Id<"faces">][] = [];
      for (const p of chunk) {
        const photoId = photo(p.i);
        const box = SLOT[p.slot];
        if (p.kind === "forgotten") {
          await ctx.db.insert("faces", { photoId, box, score: 0.9 });
          continue;
        }
        const base = { photoId, box, score: 0.95, hasEmbedding: true as const };
        const faceId =
          p.kind === "ref"
            ? await ctx.db.insert("faces", { ...base, userId: p.userId!, how: "member", ref: true })
            : p.kind === "auto"
              ? await ctx.db.insert("faces", { ...base, userId: p.userId!, how: "auto" })
              : await ctx.db.insert("faces", { ...base, cluster: p.cluster!, expiresAt: FIXED_NOW + 20 * DAY, open: true });
        await ctx.db.insert("faceEmbeddings", {
          faceId,
          embedding: look(p.dim, p.noise),
          ...(p.kind === "open" ? { open: true } : {}),
        });
        if (p.kind === "ref") {
          await ctx.db.insert("photoPeople", { photoId, userId: p.userId!, on: true, by: "member", at: FIXED_NOW - DAY, box });
        }
        if (p.slot === "x") out.push([photoId as string, faceId]);
      }
      return out;
    });
    for (const [photoId, faceId] of made) xFaces.set(photoId, faceId);
  }

  // De samenvattingen van de groepjes, zoals na WP53.
  await t.mutation(internal.faces.rebuildClusterSummaries, { groupId: world.groups.A });
  await t.finishAllScheduledFunctions(vi.runAllTimers);

  return {
    ...world,
    members,
    x: w.users.alice,
    big: w.users.carol,
    refPhotos,
    autoPhotos,
    xClusters,
    xFaces,
    strangerClusters,
    forgottenPhotos,
    faceCount: plans.length,
  };
}
