import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { internal } from "../_generated/api";
import { isPublishedInAlbum } from "./photoAccess";
import { CREDENTIAL_CODES } from "./expoPush";
import { ASKED_STALE_MS, RECEIPT_WINDOW_MS, SEND_WINDOW_MS } from "./pushShape";

// WP59: de rijen van de pushberichten, gedeeld door convex/push.ts en elk
// wis-pad (groups, accountDeletion, migration). Hier en niet in push.ts, zodat
// die modules elkaar niet in een kring importeren. Cascade: U21, G9, PB1–PB3.

export async function deliveriesOf(ctx: QueryCtx, messageId: Id<"pushMessages">): Promise<Doc<"pushDeliveries">[]> {
  return await ctx.db
    .query("pushDeliveries")
    .withIndex("by_message", (q) => q.eq("messageId", messageId))
    .collect();
}

export type PushCounts = { total: number; accepted: number; failed: number; unknown: number };

export function countDeliveries(rows: Doc<"pushDeliveries">[]): PushCounts {
  const of = (state: Doc<"pushDeliveries">["state"]) => rows.filter((r) => r.state === state).length;
  return { total: rows.length, accepted: of("accepted"), failed: of("failed"), unknown: of("unknown") };
}

// ── Telefoons ─────────────────────────────────────────────────────────

/**
 * Een aanmelding weg (invariant 4). Van een lopend bericht valt een telefoon
 * die nog niet aan de beurt was af; wat al verstuurd is, telt gewoon mee.
 */
export async function deletePushDevice(ctx: MutationCtx, deviceId: Id<"pushDevices">): Promise<void> {
  const rows = await ctx.db
    .query("pushDeliveries")
    .withIndex("by_device", (q) => q.eq("deviceId", deviceId))
    .collect();
  for (const row of rows) {
    if (row.state === "waiting") await dropDelivery(ctx, row);
    else await ctx.db.patch(row._id, { deviceId: undefined });
  }
  await ctx.db.delete(deviceId);
}

/** U21: de telefoons van een account; waar als er iets weg ging. */
export async function deletePushDevicesOfUser(ctx: MutationCtx, userId: Id<"users">, limit: number): Promise<boolean> {
  const devices = await ctx.db
    .query("pushDevices")
    .withIndex("by_user_and_refreshedAt", (q) => q.eq("userId", userId))
    .take(limit);
  for (const d of devices) await deletePushDevice(ctx, d._id);
  return devices.length > 0;
}

/** U21: zijn berichten blijven, zonder verwijzing naar hem (invariant 14). */
export async function forgetPushSender(ctx: MutationCtx, userId: Id<"users">, limit: number): Promise<boolean> {
  const messages = await ctx.db
    .query("pushMessages")
    .withIndex("by_sentBy", (q) => q.eq("sentBy", userId))
    .take(limit);
  for (const m of messages) await ctx.db.patch(m._id, { sentBy: undefined });
  return messages.length > 0;
}

/** Deze telefoon krijgt het bericht niet meer en telt niet mee (§A6, Wie). */
export async function dropDelivery(ctx: MutationCtx, row: Doc<"pushDeliveries">): Promise<void> {
  await ctx.db.delete(row._id);
  await ctx.scheduler.runAfter(0, internal.push.settle, { messageId: row.messageId });
}

// ── Afsluiten ─────────────────────────────────────────────────────────

const isOpen = (r: Doc<"pushDeliveries">): boolean =>
  r.state === "waiting" || r.state === "asked" || r.state === "ticket";

/**
 * Sluit een bericht af als elke telefoon een uitkomst heeft: de aantallen
 * vastleggen, de rijen per telefoon weg en zo nodig één mail aan de webmaster.
 * `done` gaat één keer om, dus er is hooguit één mail per bericht.
 */
export async function settleMessage(ctx: MutationCtx, messageId: Id<"pushMessages">): Promise<void> {
  const message = await ctx.db.get(messageId);
  if (!message || message.done) return;
  const rows = await deliveriesOf(ctx, messageId);
  if (rows.some(isOpen)) return;

  const counts = countDeliveries(rows);
  const problem = rows.some((r) => r.keyProblem)
    ? ("NOT_CONFIGURED" as const)
    : counts.accepted === 0
      ? ("NONE_ACCEPTED" as const)
      : null;
  await ctx.db.patch(messageId, { done: true, result: { ...counts, problem } });
  for (const r of rows) await ctx.db.delete(r._id);

  if (message.test || (problem === null && !rows.some((r) => CREDENTIAL_CODES.has(r.code ?? "")))) return;
  const perCode = new Map<string, number>();
  for (const r of rows) if (r.code !== undefined) perCode.set(r.code, (perCode.get(r.code) ?? 0) + 1);
  await ctx.scheduler.runAfter(0, internal.push.mailWebmaster, {
    messageId,
    sentAt: message.sentAt,
    counts,
    problem,
    codes: [...perCode].map(([code, count]) => ({ code, count })),
  });
}

/**
 * Het vangnet voor één bericht (PB1): wat bleef hangen krijgt een uitkomst.
 * Nooit aan de beurt geweest: mislukt. Wel een verzoek of ticket, maar geen
 * uitkomst: onbekend, want Expo kan het hebben (invariant 7).
 */
export async function closeStaleDeliveries(ctx: MutationCtx, message: Doc<"pushMessages">, now: number): Promise<void> {
  for (const r of await deliveriesOf(ctx, message._id)) {
    const since = now - (r.askedAt ?? now);
    if (r.state === "waiting" && now - message.sentAt >= SEND_WINDOW_MS) {
      await ctx.db.patch(r._id, { state: "failed", code: "TE_LAAT" });
    } else if (r.state === "asked" && since >= ASKED_STALE_MS) {
      await ctx.db.patch(r._id, { state: "unknown", code: "SERVER_GESTOPT" });
    } else if (r.state === "ticket" && since >= RECEIPT_WINDOW_MS) {
      const keyProblem = message.receiptsRefused === true;
      await ctx.db.patch(r._id, {
        state: "unknown",
        code: keyProblem ? "UNAUTHORIZED" : "GEEN_ONTVANGSTBEWIJS",
        ...(keyProblem ? { keyProblem } : {}),
      });
    }
  }
  await settleMessage(ctx, message._id);
}

// ── De foto (§A7) ─────────────────────────────────────────────────────

type PhotoSource = Pick<Doc<"pushMessages">, "targetKind" | "targetId" | "coverPhotoId">;

/** De albumfoto van een bericht, als die nog in dat album staat en niet gemeld is. */
export async function albumPhotoOf(ctx: QueryCtx, source: PhotoSource): Promise<Doc<"photos"> | null> {
  const albumId = ctx.db.normalizeId("albums", source.targetId ?? "");
  const photoId = ctx.db.normalizeId("photos", source.coverPhotoId ?? "");
  if (source.targetKind !== "album" || !albumId || !photoId) return null;
  const photo = await ctx.db.get(photoId);
  if (!photo || photo.flaggedAt !== undefined) return null;
  return (await isPublishedInAlbum(ctx, photoId, albumId)) ? photo : null;
}

/** De film van een bericht, als hij er nog is. */
export async function filmOf(ctx: QueryCtx, source: PhotoSource): Promise<Doc<"films"> | null> {
  const filmId = ctx.db.normalizeId("films", source.targetId ?? "");
  return source.targetKind === "film" && filmId ? await ctx.db.get(filmId) : null;
}

/** Mag de foto bij dit bericht nu naar buiten? Bij het versturen en bij elk ophalen. */
export async function pushPhotoAllowed(ctx: QueryCtx, source: PhotoSource): Promise<boolean> {
  return ((await albumPhotoOf(ctx, source)) ?? (await filmOf(ctx, source))) !== null;
}

/** De kopie uit storage, als hij er is. De rij past de aanroeper aan. */
export async function deletePushPhoto(
  ctx: MutationCtx,
  message: Pick<Doc<"pushMessages">, "photoStorageId">,
): Promise<void> {
  const id = message.photoStorageId;
  if (id && (await ctx.db.system.get(id))) await ctx.storage.delete(id);
}

// ── Berichten weg ─────────────────────────────────────────────────────

export async function deletePushMessage(ctx: MutationCtx, message: Doc<"pushMessages">): Promise<void> {
  // Een bericht dat klaar is, heeft geen rijen per telefoon meer.
  if (!message.done) for (const r of await deliveriesOf(ctx, message._id)) await ctx.db.delete(r._id);
  await deletePushPhoto(ctx, message);
  await ctx.db.delete(message._id);
}

/** G9: de berichten en proeven van een groep. De telefoons horen bij het lid. */
export async function deletePushOfGroup(ctx: MutationCtx, groupId: Id<"groups">): Promise<void> {
  const messages = await ctx.db
    .query("pushMessages")
    .withIndex("by_group_and_test_and_sentAt", (q) => q.eq("groupId", groupId))
    .collect();
  for (const m of messages) await deletePushMessage(ctx, m);
}
