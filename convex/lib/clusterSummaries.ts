import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { hasCompleteFormats } from "./formatSet";

// WP53 — de samenvatting van de groepjes (`clusterSummaries`). Spec:
// docs/work-packages/WP53-groepjes-samenvatting.md §A1–A6.
//
// Per (groep, groepje) het aantal foto's in het deel van die groep met een
// open gezicht in dat groepje, en hooguit 3 voorbeeldgezichten. Herberekend,
// niet opgeteld (A1.2): `touchCluster` rekent een groepje opnieuw uit uit zijn
// gezichten (`faces.by_cluster`), met per gezicht de groepscheck, precies de
// regel van het vroegere `faces.clusters` (weg sinds WP56). Idempotent; een
// gemiste aanroep herstelt de volgende. Een groepje is klein, dus dit kan in
// de transactie van de wijziging. Aangeroepen op de plekken van A4;
// publicaties, de schakelaar en een groep weg lopen via `reassessPhotos` (de
// groepjes van de gezichten van elke foto, één keer per aanroep) en
// `removeSummariesOfGroup`.

export const SAMPLES = 3;

type Box = { x: number; y: number; w: number; h: number };
export type SummarySample = {
  faceId: Id<"faces">;
  photoId: Id<"photos">;
  box: Box;
  exifOrientation: number;
  hasFormats: boolean;
};
export type Summary = { photoCount: number; samples: SummarySample[] };

type Db = QueryCtx["db"];

/** De stand van de foto (leeg of ongeldig wordt 1). */
function orientation(o: number | undefined): number {
  return o !== undefined && Number.isInteger(o) && o >= 1 && o <= 8 ? o : 1;
}

/**
 * Een open gezicht in een groepje: met kenmerken, zonder lid, zonder "geen
 * lid". Zonder klok (fix-cyclus 1, A2): een verlopen gezicht blijft open tot
 * `forgetExpired` het wist en het groepje herberekent. Samenvatting, opbouw en
 * controle delen deze ene definitie.
 */
function isOpen(f: Doc<"faces">): boolean {
  return (
    f.open === true &&
    f.userId === undefined &&
    f.notMember !== true &&
    f.hasEmbedding === true &&
    f.cluster !== undefined
  );
}

async function publishedIn(db: Db, photoId: Id<"photos">, groupId: Id<"groups">): Promise<boolean> {
  const ap = await db
    .query("albumPhotos")
    .withIndex("by_photo", (q) => q.eq("photoId", photoId))
    .filter((q) => q.eq(q.field("groupId"), groupId))
    .first();
  return ap !== null;
}

/**
 * De samenvatting zoals hij nu uit de gezichten volgt voor deze groep, of
 * `null` als het groepje daar geen open gezicht heeft (of de groep uit staat).
 */
export async function computeSummary(
  ctx: { db: Db },
  groupId: Id<"groups">,
  cluster: string,
): Promise<Summary | null> {
  const group = await ctx.db.get(groupId);
  if (!group || group.faceRecognition !== true) return null;
  const faces = (
    await ctx.db
      .query("faces")
      .withIndex("by_cluster", (q) => q.eq("cluster", cluster))
      .collect()
  ).filter((f) => isOpen(f));
  const inGroup = new Map<Id<"photos">, boolean>();
  const shown: Doc<"faces">[] = [];
  for (const f of faces.sort((a, b) => a._creationTime - b._creationTime)) {
    if (!inGroup.has(f.photoId)) inGroup.set(f.photoId, await publishedIn(ctx.db, f.photoId, groupId));
    if (inGroup.get(f.photoId)) shown.push(f);
  }
  if (shown.length === 0) return null;
  const samples: SummarySample[] = [];
  for (const f of shown.slice(0, SAMPLES)) {
    const photo = await ctx.db.get(f.photoId);
    samples.push({
      faceId: f._id,
      photoId: f.photoId,
      box: { x: f.box.x, y: f.box.y, w: f.box.w, h: f.box.h },
      exifOrientation: orientation(photo?.exifOrientation),
      hasFormats: photo ? await hasCompleteFormats(ctx as QueryCtx, photo) : false,
    });
  }
  return { photoCount: new Set(shown.map((f) => f.photoId)).size, samples };
}

function sampleKey(x: SummarySample): string {
  return [x.faceId, x.photoId, x.box.x, x.box.y, x.box.w, x.box.h, x.exifOrientation, x.hasFormats].join("|");
}

/** Of een opgeslagen rij gelijk is aan een herberekening (veld voor veld, niet op volgorde van sleutels). */
export function sameSummary(row: Pick<Doc<"clusterSummaries">, "photoCount" | "samples">, s: Summary): boolean {
  return (
    row.photoCount === s.photoCount &&
    row.samples.length === s.samples.length &&
    row.samples.every((x, i) => sampleKey(x) === sampleKey(s.samples[i]!))
  );
}

/** Herberekent één (groep, groepje); schrijft alleen als er iets verandert (minder botsingen). */
export async function writeSummary(ctx: MutationCtx, groupId: Id<"groups">, cluster: string): Promise<void> {
  const now = Date.now();
  const summary = await computeSummary(ctx, groupId, cluster);
  const rows = await ctx.db
    .query("clusterSummaries")
    .withIndex("by_group_cluster", (q) => q.eq("groupId", groupId).eq("cluster", cluster))
    .collect();
  const [row, ...extra] = rows;
  for (const r of extra) await ctx.db.delete(r._id);
  if (!summary) {
    if (row) await ctx.db.delete(row._id);
    return;
  }
  if (row && sameSummary(row, summary)) return;
  const doc = { groupId, cluster, photoCount: summary.photoCount, samples: summary.samples, updatedAt: now };
  if (row) await ctx.db.replace(row._id, doc);
  else await ctx.db.insert("clusterSummaries", doc);
}

/** De groepen die voor dit groepje een rij hebben of zouden moeten hebben. */
async function groupsOfCluster(db: Db, cluster: string): Promise<Set<Id<"groups">>> {
  const groups = new Set<Id<"groups">>();
  for (const r of await db
    .query("clusterSummaries")
    .withIndex("by_cluster", (q) => q.eq("cluster", cluster))
    .collect()) {
    groups.add(r.groupId);
  }
  const photos = new Set<Id<"photos">>();
  for (const f of await db
    .query("faces")
    .withIndex("by_cluster", (q) => q.eq("cluster", cluster))
    .collect()) {
    if (isOpen(f)) photos.add(f.photoId);
  }
  for (const photoId of photos) {
    for (const ap of await db
      .query("albumPhotos")
      .withIndex("by_photo", (q) => q.eq("photoId", photoId))
      .collect()) {
      groups.add(ap.groupId);
    }
  }
  return groups;
}

/** Herberekent een groepje in elke groep waar het (nog) een rij heeft of hoort te hebben. */
export async function touchCluster(ctx: MutationCtx, cluster: string): Promise<void> {
  for (const groupId of await groupsOfCluster(ctx.db, cluster)) await writeSummary(ctx, groupId, cluster);
}

export async function touchClusters(ctx: MutationCtx, clusters: Iterable<string | undefined>): Promise<void> {
  for (const c of new Set(clusters)) if (c !== undefined) await touchCluster(ctx, c);
}

/** De groepjes van de gezichten van een foto (stand, formaten, publicaties). */
export async function touchPhoto(ctx: MutationCtx, photoId: Id<"photos">): Promise<void> {
  const faces = await ctx.db
    .query("faces")
    .withIndex("by_photo", (q) => q.eq("photoId", photoId))
    .collect();
  await touchClusters(
    ctx,
    faces.map((f) => f.cluster),
  );
}

/** Groep weg: al zijn samenvattingen (FK, WP10). */
export async function removeSummariesOfGroup(ctx: MutationCtx, groupId: Id<"groups">): Promise<void> {
  const rows = await ctx.db
    .query("clusterSummaries")
    .withIndex("by_group_count", (q) => q.eq("groupId", groupId))
    .collect();
  for (const r of rows) await ctx.db.delete(r._id);
}

/** WP55: het begin van `clustersOfGroup`; een cursor is daarna de `_creationTime` van een publicatie. */
export const CLUSTERS_FROM_START = -1;

/**
 * De groepjes met een open gezicht op een foto van de groep, plus de groepjes
 * die nu een rij hebben (voor de opbouw en de controle).
 *
 * WP55 §A6: in stappen over de publicaties van de groep, vanaf `from`
 * (`CLUSTERS_FROM_START`: ook de groepjes met een rij). Na elke publicatie
 * vraagt hij `full()`; dan geeft hij wat hij vond en een cursor (`next`), of
 * `next` null als hij klaar is. Dezelfde sleutel kan in meer stappen terugkomen.
 */
export async function clustersOfGroup(
  db: Db,
  groupId: Id<"groups">,
  from: number,
  full: () => Promise<boolean>,
): Promise<{ keys: string[]; next: number | null }> {
  const keys = new Set<string>();
  if (from === CLUSTERS_FROM_START) {
    for (const r of await db
      .query("clusterSummaries")
      .withIndex("by_group_count", (q) => q.eq("groupId", groupId))
      .collect()) {
      keys.add(r.cluster);
    }
  }
  const seen = new Set<Id<"photos">>();
  let after = from;
  for (;;) {
    const aps = await db
      .query("albumPhotos")
      .withIndex("by_group", (q) => q.eq("groupId", groupId).gt("_creationTime", after))
      .take(100);
    if (aps.length === 0) return { keys: [...keys], next: null };
    for (const ap of aps) {
      after = ap._creationTime;
      if (seen.has(ap.photoId)) continue;
      seen.add(ap.photoId);
      for (const f of await db
        .query("faces")
        .withIndex("by_photo", (q) => q.eq("photoId", ap.photoId))
        .collect()) {
        if (isOpen(f)) keys.add(f.cluster!);
      }
      if (await full()) return { keys: [...keys], next: after };
    }
  }
}
