import type { MutationCtx } from "../_generated/server";
import type { Id } from "../_generated/dataModel";
import { internal } from "../_generated/api";
import { touchClusters, touchPhoto } from "./clusterSummaries";

// WP43 §A10 — de cascades van gezichtsherkenning op andere modules: foto weg
// (P12), draaien (P8), account weg en toestemming uit (U20, FC1), en de kring
// (A4.4: een foto in een album van een nieuwe groep, een nieuw lid). Apart in
// lib/ zodat photos.ts, albums.ts, invites.ts en accountDeletion.ts het
// kunnen gebruiken zonder convex/faces.ts te importeren. Het indelen zelf
// staat in convex/faces.ts; hier wordt het alleen gepland.

/** De stand van een foto zoals de service hem krijgt (A5): leeg of ongeldig wordt 1. */
export function faceOrientation(exifOrientation: number | undefined): number {
  const o = exifOrientation;
  return o !== undefined && Number.isInteger(o) && o >= 1 && o <= 8 ? o : 1;
}

/** Een gezicht dat met de hand aan een lid is gegeven en kenmerken heeft: een referentie (A4.1). */
function isReference(face: { userId?: Id<"users">; how?: string; hasEmbedding?: boolean; ref?: boolean }): boolean {
  return (
    face.userId !== undefined &&
    (face.how === "member" || face.how === "founder") &&
    face.ref === true &&
    face.hasEmbedding === true
  );
}

/** De kenmerken van een gezicht weg (faceEmbeddings), als ze er zijn. */
export async function dropEmbedding(ctx: MutationCtx, faceId: Id<"faces">): Promise<void> {
  const rows = await ctx.db
    .query("faceEmbeddings")
    .withIndex("by_face", (q) => q.eq("faceId", faceId))
    .collect();
  for (const r of rows) await ctx.db.delete(r._id);
}

/**
 * P12: de gezichten, de verwerking en de beslissingen van een foto, in de
 * transactie die de foto weghaalt. Was een gezicht een referentie, dan
 * vervalt die ook voor eerdere foto's (A4.4): die worden opnieuw beoordeeld.
 */
export async function removeFacesOfPhoto(ctx: MutationCtx, photoId: Id<"photos">): Promise<void> {
  const faces = await ctx.db
    .query("faces")
    .withIndex("by_photo", (q) => q.eq("photoId", photoId))
    .collect();
  const lostReferences = new Set<Id<"users">>();
  for (const f of faces) {
    if (isReference(f)) lostReferences.add(f.userId!);
    await dropEmbedding(ctx, f._id);
    await ctx.db.delete(f._id);
  }
  const scans = await ctx.db
    .query("faceScans")
    .withIndex("by_photo", (q) => q.eq("photoId", photoId))
    .collect();
  for (const s of scans) await ctx.db.delete(s._id);
  const decisions = await ctx.db
    .query("photoPeople")
    .withIndex("by_photo", (q) => q.eq("photoId", photoId))
    .collect();
  for (const d of decisions) await ctx.db.delete(d._id);
  // WP53: de groepjes van de gezichten van deze foto.
  await touchClusters(
    ctx,
    faces.map((f) => f.cluster),
  );
  for (const userId of lostReferences) {
    await ctx.scheduler.runAfter(0, internal.faces.reassessUser, { userId, rescan: false });
  }
}

/**
 * P8: draaien of spiegelen verandert de stand, dus de foto moet opnieuw door
 * de service (A5). De oude gezichten blijven tot het nieuwe resultaat er is;
 * hun plek is in ruwe pixels. Terug naar de stand van het laatste resultaat:
 * dan valt alleen de reden "gedraaid" weg; een ronde (`again`) blijft staan.
 */
export async function scanAfterRotate(
  ctx: MutationCtx,
  photoId: Id<"photos">,
  exifOrientation: number | undefined,
): Promise<void> {
  const orientation = faceOrientation(exifOrientation);
  const scan = await ctx.db
    .query("faceScans")
    .withIndex("by_photo", (q) => q.eq("photoId", photoId))
    .first();
  if (!scan) return;
  const done = scan.firstResultAt !== undefined && scan.orientation === orientation;
  const todo = !done || scan.again === true;
  if (scan.todo !== todo) await ctx.db.patch(scan._id, { todo });
  // WP53: de stand in de voorbeelden van de groepjes meteen.
  await touchPhoto(ctx, photoId);
}

/**
 * A4.4: een foto in een album van een (nieuwe) groep wordt opnieuw beoordeeld,
 * in Convex met de bewaarde kenmerken; geen ronde langs de service (besluit 15).
 * Elk pad dat een publicatie maakt (albums.addPhoto, uploads.placeInAlbum).
 */
export async function afterPublish(ctx: MutationCtx, photoId: Id<"photos">): Promise<void> {
  const scan = await ctx.db
    .query("faceScans")
    .withIndex("by_photo", (q) => q.eq("photoId", photoId))
    .first();
  if (!scan) return; // nog geen rij: de eerste claim ziet het album
  if (scan.firstResultAt === undefined) {
    // Besluit 20: misschien stond hij dicht (geen groep met de schakelaar aan);
    // claim kijkt opnieuw.
    if (!scan.todo) await ctx.db.patch(scan._id, { todo: true });
    return;
  }
  await ctx.scheduler.runAfter(0, internal.faces.reassessPhotos, { photoIds: [photoId], rescan: false });
}

/**
 * Besluit 17: foto's uit een album (removePhoto, album of groep weg, lid weg).
 * Een automatisch gezicht buiten de kring van zijn lid verliest zijn lid en
 * zijn kenmerken; in Convex, zonder ronde langs de service.
 */
export async function afterUnpublishFaces(ctx: MutationCtx, photoIds: Iterable<Id<"photos">>): Promise<void> {
  await scheduleReassessPhotos(ctx, [...new Set(photoIds)]);
}

/** Besluit 17: een lid gaat uit een groep; zijn automatische gezichten opnieuw beoordelen. */
export async function afterLeave(ctx: MutationCtx, userId: Id<"users">): Promise<void> {
  const autos = await ctx.db
    .query("faces")
    .withIndex("by_user_how", (q) => q.eq("userId", userId).eq("how", "auto"))
    .collect();
  await scheduleReassessPhotos(ctx, [...new Set(autos.map((f) => f.photoId))]);
}

async function scheduleReassessPhotos(ctx: MutationCtx, photoIds: Id<"photos">[]): Promise<void> {
  for (let i = 0; i < photoIds.length; i += 25) {
    await ctx.scheduler.runAfter(0, internal.faces.reassessPhotos, { photoIds: photoIds.slice(i, i + 25), rescan: false });
  }
}

/**
 * Besluit 20. Uit (FG1): de foto's van de groep opnieuw beoordelen in Convex;
 * wat daar automatisch of in een groepje stond en in geen andere groep met de
 * schakelaar aan geldt, verliest zijn kenmerken. Aan (FG2): opnieuw
 * beoordelen, de eerste verwerking voor foto's die de service nooit had, en
 * een ronde (poort van besluit 15) voor gezichten zonder kenmerken.
 */
export async function afterSwitch(ctx: MutationCtx, groupId: Id<"groups">, on: boolean): Promise<void> {
  if (on) {
    await ctx.scheduler.runAfter(0, internal.faces.switchedOn, { groupId });
    return;
  }
  const aps = await ctx.db
    .query("albumPhotos")
    .withIndex("by_group", (q) => q.eq("groupId", groupId))
    .collect();
  await scheduleReassessPhotos(ctx, [...new Set(aps.map((ap) => ap.photoId))]);
}

/** A4.4: een nieuw lid met toestemming in een groep: de foto's van die groep opnieuw, in Convex (besluit 15). */
export async function afterJoin(ctx: MutationCtx, userId: Id<"users">, groupId: Id<"groups">): Promise<void> {
  const consent = await ctx.db
    .query("faceConsents")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .first();
  if (!consent || consent.wiping) return;
  await ctx.scheduler.runAfter(0, internal.faces.reassessGroup, { groupId });
}

/**
 * FC1 en U20: alle beslissingen over het lid (ook die van een oprichter) en
 * de koppeling en kenmerken van zijn gezichten. De gezichten blijven als plek
 * zonder lid. De toestemmingsrij zelf regelt de aanroeper (FC1: hij staat op
 * `wiping` tot dit klaar is). Hooguit `limit` rijen per soort; geeft terug of
 * er nog meer kan zijn (dan nog eens aanroepen).
 */
export async function wipeFacesOfUser(ctx: MutationCtx, userId: Id<"users">, limit: number): Promise<boolean> {
  const decisions = await ctx.db
    .query("photoPeople")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .take(limit);
  for (const d of decisions) await ctx.db.delete(d._id);
  const faces = await ctx.db
    .query("faces")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .take(limit);
  for (const f of faces) {
    await dropEmbedding(ctx, f._id);
    await ctx.db.patch(f._id, {
      userId: undefined,
      how: undefined,
      hasEmbedding: undefined,
      cluster: undefined,
      expiresAt: undefined,
      open: undefined,
    });
  }
  // De planning van het lid (A6 "Planning apart"): wat er nog voor hem gepland
  // stond, gaat niet meer door.
  const jobs = await ctx.db
    .query("faceJobs")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .collect();
  for (const j of jobs) {
    for (const id of [j.reassessJob, j.roundJob]) {
      if (!id) continue;
      const job = await ctx.db.system.get(id);
      if (job && job.state.kind === "pending") await ctx.scheduler.cancel(id);
    }
    await ctx.db.delete(j._id);
  }
  return decisions.length === limit || faces.length === limit;
}

/** U20: de toestemmingsrij(en) en alles van FC1. Geeft terug of er iets weg is gehaald. */
export async function removeFacesOfAccount(ctx: MutationCtx, userId: Id<"users">, limit: number): Promise<boolean> {
  const consents = await ctx.db
    .query("faceConsents")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .take(limit);
  for (const c of consents) await ctx.db.delete(c._id);
  const decisions = await ctx.db
    .query("photoPeople")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .first();
  const faces = await ctx.db
    .query("faces")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .first();
  const jobs = await ctx.db
    .query("faceJobs")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .first();
  if (decisions || faces || jobs) await wipeFacesOfUser(ctx, userId, limit);
  return consents.length > 0 || decisions !== null || faces !== null || jobs !== null;
}
