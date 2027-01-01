import { ConvexError, v, type Infer } from "convex/values";
import {
  internalAction,
  internalMutation,
  internalQuery,
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { getMembership, NOT_MEMBER, requireFounder } from "./groups";
import { requireCurrentUser } from "./users";
import { isBeingDeleted, userBySubject } from "./lib/accountState";
import { getWebmasterEmails } from "./lib/auth";
import { pushProblemTemplate } from "./lib/emailTemplates";
import { expoKey, MAX_RECEIPTS_PER_CALL, receiptsFromExpo, sendOutcome, sendToExpo } from "./lib/expoPush";
import { INFO_SENDER, sendMailjetMessage } from "./lib/mailjet";
import {
  albumPhotoOf,
  closeStaleDeliveries,
  countDeliveries,
  deletePushDevice,
  deletePushMessage,
  deletePushPhoto,
  deliveriesOf,
  dropDelivery,
  filmOf,
  hasKeyProblem,
  pushPhotoAllowed,
  settleMessage,
  takePushCount,
} from "./lib/pushRows";
import {
  DAILY_WINDOW_MS,
  DEVICE_KEEP_MS,
  LIST_MAX,
  MAX_DEVICES_PER_USER,
  MESSAGE_KEEP_MS,
  MESSAGES_PER_GROUP,
  MESSAGES_PER_SENDER,
  PHOTO_GIVE_UP_MS,
  PHOTO_LINK_MS,
  pushMessageView,
  pushProblem,
  pushTargetArg,
  pushTargetKind,
  RECEIPT_ROUNDS_MS,
  refusePush,
  REQUEST_ID_MAX,
  requireLength,
  requirePushToken,
  RETRY_DELAYS_MS,
  SEND_WINDOW_MS,
  SESSION_ID_MAX,
  TEST_KEEP_MS,
  TESTS_PER_GROUP,
  TESTS_PER_SENDER,
  tokenForms,
  validPushBody,
  validPushTitle,
} from "./lib/pushShape";

// WP59 — pushberichten van de oprichter. Spec:
// docs/work-packages/WP59-pushberichten.md (§A2 contract, §A6 versturen).
//
// Zo loopt een bericht:
// 1. `send` (of `sendTest`) controleert alles en legt in één transactie het
//    bericht vast, met een rij per telefoon (`waiting`).
// 2. Gaat er een foto mee, dan maakt `pushPhoto.prepare` eerst de kopie; `begin`
//    zet daarna (of na een minuut, zonder foto) elke telefoon aan het werk.
// 3. `deliver`, één action per telefoon: `claim` controleert opnieuw of hij het
//    nog mag krijgen en zet de rij op `asked`, vóór het verzoek. Een rij gaat
//    alleen na een 429 terug naar `waiting`; verder kan hij nooit twee keer weg
//    (invariant 7).
// 4. `pollReceipts` haalt in rondes de ontvangstbewijzen op.
// 5. `settleMessage` sluit af als elke telefoon een uitkomst heeft. `sweep`
//    (elk uur) gaat langs elk open bericht en geeft wat bleef hangen een
//    uitkomst; hij verstuurt nooit iets.
//
// De rijen per telefoon en niet het bericht dragen de stand: zo zitten
// gelijktijdige verzoeken elkaar niet in de weg.
//
// Het token (invariant 15) komt alleen binnen via `register` en gaat alleen als
// antwoord van `claim` naar de action die hem bij Expo gebruikt: niet in een
// log, een andere tabel of de argumenten van een geplande functie.

// ── Telefoons (§A3) ───────────────────────────────────────────────────

export const register = mutation({
  args: { pushToken: v.string(), sessionId: v.string() },
  returns: v.string(),
  handler: async (ctx, { pushToken, sessionId }) => {
    const user = await requireCurrentUser(ctx);
    requirePushToken(pushToken);
    requireLength(sessionId, SESSION_ID_MAX, "SESSION_INVALID");
    const now = Date.now();

    const previous: Doc<"pushDevices">[] = [];
    for (const sameDevice of tokenForms(pushToken)) {
      const known = await ctx.db
        .query("pushDevices")
        .withIndex("by_token", (q) => q.eq("pushToken", sameDevice))
        .first();
      if (!known) continue;
      if (sameDevice === pushToken && known.userId === user._id && known.sessionId === sessionId) {
        await ctx.db.patch(known._id, { refreshedAt: now });
        return known._id;
      }
      previous.push(known);
    }
    // Een nieuwe rij, dus een nieuw aanmeld-id: een late afmelding van de vorige
    // login raakt hem niet. Een lopend bericht volgt alleen hetzelfde account.
    const id = await ctx.db.insert("pushDevices", { userId: user._id, pushToken, sessionId, refreshedAt: now });
    for (const old of previous) await deletePushDevice(ctx, old._id, old.userId === user._id ? id : undefined);

    const mine = await ctx.db
      .query("pushDevices")
      .withIndex("by_user_and_refreshedAt", (q) => q.eq("userId", user._id))
      .order("desc")
      .collect();
    for (const old of mine.slice(MAX_DEVICES_PER_USER)) await deletePushDevice(ctx, old._id);
    return id;
  },
});

/**
 * Afmelden, ook zonder login (uitgelogd zonder internet). Altijd `null`: het
 * antwoord verraadt niet of het aanmeld-id bestond.
 */
export const unregister = mutation({
  args: { registrationId: v.string() },
  returns: v.null(),
  handler: async (ctx, { registrationId }) => {
    const id = ctx.db.normalizeId("pushDevices", registrationId);
    if (id && (await ctx.db.get(id))) await deletePushDevice(ctx, id);
    return null;
  },
});

/**
 * De eigen aanmeldingen behalve die van deze telefoon. Een onbekend of kapot id
 * en dat van een ander account tellen als `null`, zonder verschil (§A3).
 */
function othersThan(ctx: QueryCtx, mine: Doc<"pushDevices">[], registrationId: string | null): Doc<"pushDevices">[] {
  const here = registrationId === null ? null : ctx.db.normalizeId("pushDevices", registrationId);
  return mine.filter((d) => d._id !== here);
}

const registrationArg = { registrationId: v.union(v.string(), v.null()) };

/** Is er iets te stoppen? Alleen ja of nee: geen aantal of toestel. */
export const hasOtherPhones = query({
  args: registrationArg,
  returns: v.boolean(),
  handler: async (ctx, { registrationId }) => {
    const user = await requireCurrentUser(ctx);
    return othersThan(ctx, await activeDevices(ctx, user._id, Date.now()).collect(), registrationId).length > 0;
  },
});

/** Stopt al zijn andere telefoons, ook een waarvan de sessie al voorbij is. */
export const stopOtherPhones = mutation({
  args: registrationArg,
  returns: v.null(),
  handler: async (ctx, { registrationId }) => {
    const user = await requireCurrentUser(ctx);
    const mine = await ctx.db
      .query("pushDevices")
      .withIndex("by_user_and_refreshedAt", (q) => q.eq("userId", user._id))
      .collect();
    for (const d of othersThan(ctx, mine, registrationId)) await deletePushDevice(ctx, d._id);
    return null;
  },
});

/** PB3: Clerk beëindigde deze sessie van deze gebruiker (`/clerk-webhook`). */
export const endSession = internalMutation({
  args: { subject: v.string(), sessionId: v.string() },
  returns: v.null(),
  handler: async (ctx, { subject, sessionId }) => {
    const user = await userBySubject(ctx.db, subject);
    if (!user) return null;
    const devices = await ctx.db
      .query("pushDevices")
      .withIndex("by_user_and_session", (q) => q.eq("userId", user._id).eq("sessionId", sessionId))
      .collect();
    for (const d of devices) await deletePushDevice(ctx, d._id);
    return null;
  },
});

const activeDevices = (ctx: QueryCtx, userId: Id<"users">, now: number) =>
  ctx.db
    .query("pushDevices")
    .withIndex("by_user_and_refreshedAt", (q) => q.eq("userId", userId).gt("refreshedAt", now - DEVICE_KEEP_MS));

/** De leden zonder de oprichter zelf en zonder accounts die worden verwijderd. */
async function otherMembers(ctx: QueryCtx, groupId: Id<"groups">, founderId: Id<"users">): Promise<Id<"users">[]> {
  const memberships = await ctx.db
    .query("memberships")
    .withIndex("by_group", (q) => q.eq("groupId", groupId))
    .collect();
  const out: Id<"users">[] = [];
  for (const m of memberships) {
    if (m.userId === founderId) continue;
    const user = await ctx.db.get(m.userId);
    if (user && !isBeingDeleted(user)) out.push(user._id);
  }
  return out;
}

/** Invariant 11: alleen aantallen, nooit wie. */
export const reach = query({
  args: { groupId: v.id("groups") },
  returns: v.object({ members: v.number(), reachable: v.number() }),
  handler: async (ctx, { groupId }) => {
    const { user } = await requireFounder(ctx, groupId);
    const members = await otherMembers(ctx, groupId, user._id);
    const now = Date.now();
    let reachable = 0;
    for (const userId of members) if (await activeDevices(ctx, userId, now).first()) reachable++;
    return { members: members.length, reachable };
  },
});

// ── Versturen: de tik (§A2) ───────────────────────────────────────────

type Target = Infer<typeof pushTargetArg>;

/**
 * Invariant 5: het doel bestaat en hoort bij deze groep. Geeft de naam van nu
 * en, voor een album, de omslag.
 */
async function targetOf(
  ctx: QueryCtx,
  group: Doc<"groups">,
  target: Target,
): Promise<{ id: string | null; name: string; coverPhotoId?: string }> {
  if (target.kind === "group") return { id: null, name: group.name };
  if (target.kind === "film") {
    const film = await ctx.db.get(target.id);
    if (film?.groupId === group._id) return { id: film._id, name: film.title };
  } else if (target.kind === "album") {
    const album = await ctx.db.get(target.id);
    if (album?.groupId === group._id) {
      const cover = album.coverPhotoId;
      return { id: album._id, name: album.name, ...(cover ? { coverPhotoId: cover } : {}) };
    }
  } else {
    const settlement = await ctx.db.get(target.id);
    if (settlement?.groupId === group._id) return { id: settlement._id, name: settlement.name };
  }
  return refusePush("TARGET_NOT_FOUND");
}

const messageArgs = {
  groupId: v.id("groups"),
  title: v.string(),
  body: v.string(),
  target: pushTargetArg,
  withPhoto: v.boolean(),
};

/** Stap 4 tot en met 7 van §A2, en dan het bericht met zijn telefoons. */
async function createMessage(
  ctx: MutationCtx,
  founder: { user: Doc<"users">; group: Doc<"groups"> },
  args: { title: string; body: string; target: Target; withPhoto: boolean },
  kind: { test: true } | { test: false; requestId: string },
): Promise<Id<"pushMessages">> {
  const { user, group } = founder;
  const now = Date.now();
  const title = validPushTitle(args.title);
  const body = validPushBody(args.body);
  const target = await targetOf(ctx, group, args.target);

  const recipients = kind.test ? [user._id] : await otherMembers(ctx, group._id, user._id);
  const devices: Id<"pushDevices">[] = [];
  for (const userId of recipients) {
    for (const d of await activeDevices(ctx, userId, now).collect()) devices.push(d._id);
  }
  if (devices.length === 0) refusePush("NO_RECIPIENTS");

  const limit = kind.test ? TESTS_PER_GROUP : MESSAGES_PER_GROUP;
  const today = await ctx.db
    .query("pushMessages")
    .withIndex("by_group_and_test_and_sentAt", (q) =>
      q.eq("groupId", group._id).eq("test", kind.test).gt("sentAt", now - DAILY_WINDOW_MS),
    )
    .take(limit);
  if (today.length >= limit) refusePush("DAILY_LIMIT");
  // Een nieuwe groep begint op nul; de afzender niet (§A1.13).
  const sender = { what: kind.test ? ("test" as const) : ("message" as const), userId: user._id };
  if (!(await takePushCount(ctx, sender, kind.test ? TESTS_PER_SENDER : MESSAGES_PER_SENDER))) refusePush("DAILY_LIMIT");

  const messageId = await ctx.db.insert("pushMessages", {
    groupId: group._id,
    ...kind,
    title,
    body,
    targetKind: args.target.kind,
    targetId: target.id,
    targetName: target.name,
    sentAt: now,
    done: false,
    photo: false,
    ...(args.withPhoto && target.coverPhotoId ? { coverPhotoId: target.coverPhotoId } : {}),
  });
  for (const deviceId of devices) {
    await ctx.db.insert("pushDeliveries", { messageId, deviceId, state: "waiting", attempts: 0 });
  }

  const message = (await ctx.db.get(messageId))!;
  if (args.withPhoto && (await photoSourceOf(ctx, message))) {
    await ctx.scheduler.runAfter(0, internal.pushPhoto.prepare, { messageId });
    // Stopt de foto-stap halverwege, dan gaat het bericht zonder foto.
    await ctx.scheduler.runAfter(PHOTO_GIVE_UP_MS, internal.push.begin, { messageId });
  } else {
    await beginSending(ctx, message);
  }
  return messageId;
}

export const send = mutation({
  args: { ...messageArgs, requestId: v.string() },
  returns: v.id("pushMessages"),
  handler: async (ctx, { groupId, requestId, ...args }) => {
    const founder = await requireFounder(ctx, groupId);
    requireLength(requestId, REQUEST_ID_MAX, "REQUEST_INVALID");
    // Invariant 7: twee keer tikken of een herhaling geeft hetzelfde bericht.
    const earlier = await ctx.db
      .query("pushMessages")
      .withIndex("by_group_and_requestId", (q) => q.eq("groupId", groupId).eq("requestId", requestId))
      .first();
    if (earlier) return earlier._id;
    return await createMessage(ctx, founder, args, { test: false, requestId });
  },
});

/** Invariant 10: alleen naar de telefoons van de oprichter zelf. */
export const sendTest = mutation({
  args: messageArgs,
  returns: v.id("pushMessages"),
  handler: async (ctx, { groupId, ...args }) => {
    const founder = await requireFounder(ctx, groupId);
    return await createMessage(ctx, founder, args, { test: true });
  },
});

// ── De lijst en de uitkomst (§A2) ─────────────────────────────────────

async function messageView(ctx: QueryCtx, m: Doc<"pushMessages">): Promise<Infer<typeof pushMessageView>> {
  const shared = {
    _id: m._id,
    title: m.title,
    body: m.body,
    target: { kind: m.targetKind, id: m.targetId, name: m.targetName },
    photo: m.photo,
    sentAt: m.sentAt,
  };
  if (m.result) return { ...shared, status: "done", ...m.result };
  const rows = await deliveriesOf(ctx, m._id);
  const sending = rows.some((r) => r.state === "waiting" || r.state === "asked");
  return {
    ...shared,
    status: sending ? "sending" : "checking",
    ...countDeliveries(rows),
    problem: hasKeyProblem(m, rows) ? "NOT_CONFIGURED" : null,
  };
}

export const list = query({
  args: { groupId: v.id("groups") },
  returns: v.array(pushMessageView),
  handler: async (ctx, { groupId }) => {
    await requireFounder(ctx, groupId);
    const messages = await ctx.db
      .query("pushMessages")
      .withIndex("by_group_and_test_and_sentAt", (q) => q.eq("groupId", groupId).eq("test", false))
      .order("desc")
      .take(LIST_MAX);
    return await Promise.all(messages.map((m) => messageView(ctx, m)));
  },
});

export const get = query({
  args: { messageId: v.id("pushMessages") },
  returns: pushMessageView,
  handler: async (ctx, { messageId }) => {
    await requireCurrentUser(ctx);
    const message = await ctx.db.get(messageId);
    if (!message) throw new ConvexError(NOT_MEMBER);
    await requireFounder(ctx, message.groupId);
    return await messageView(ctx, message);
  },
});

// ── De foto (§A7) ─────────────────────────────────────────────────────

const photoSource = v.union(
  v.object({ kind: v.literal("klein"), storageId: v.id("_storage"), exifOrientation: v.optional(v.number()) }),
  v.object({ kind: v.literal("film"), coverKey: v.string() }),
);

/** Waar de omslag vandaan komt: *klein* (nooit het origineel), of S3 voor een film. */
async function photoSourceOf(ctx: QueryCtx, m: Doc<"pushMessages">): Promise<Infer<typeof photoSource> | null> {
  const photo = await albumPhotoOf(ctx, m);
  if (photo) {
    const klein = photo.formats?.klein;
    if (!klein) return null;
    const { exifOrientation } = photo;
    return { kind: "klein", storageId: klein, ...(exifOrientation !== undefined ? { exifOrientation } : {}) };
  }
  const coverKey = (await filmOf(ctx, m))?.coverKey;
  return coverKey === undefined ? null : { kind: "film", coverKey };
}

export const photoToPrepare = internalQuery({
  args: { messageId: v.id("pushMessages") },
  returns: v.union(photoSource, v.null()),
  handler: async (ctx, { messageId }) => {
    const message = await ctx.db.get(messageId);
    return message && !message.done && message.begunAt === undefined ? await photoSourceOf(ctx, message) : null;
  },
});

/** Alles wat geen 200 is, is hier `null`: één 404 in convex/http.ts. */
export const photoByKey = internalQuery({
  args: { key: v.string() },
  returns: v.union(v.id("_storage"), v.null()),
  handler: async (ctx, { key }) => {
    const message = await ctx.db
      .query("pushMessages")
      .withIndex("by_photoKey", (q) => q.eq("photoKey", key))
      .first();
    if (!message?.photoStorageId || Date.now() >= (message.photoExpiresAt ?? 0)) return null;
    return (await pushPhotoAllowed(ctx, message)) ? message.photoStorageId : null;
  },
});

/**
 * De foto is klaar, mislukt (geen `photo`) of duurt te lang: nu versturen. Eén
 * keer; een foto die te laat komt of niet meer mag, gaat meteen uit storage.
 */
export const begin = internalMutation({
  args: {
    messageId: v.id("pushMessages"),
    photo: v.optional(v.object({ key: v.string(), storageId: v.id("_storage") })),
  },
  returns: v.null(),
  handler: async (ctx, { messageId, photo }) => {
    const message = await ctx.db.get(messageId);
    const waiting = message !== null && !message.done && message.begunAt === undefined;
    if (photo) {
      if (waiting && process.env.CONVEX_SITE_URL && (await pushPhotoAllowed(ctx, message))) {
        await ctx.db.patch(messageId, {
          photo: true,
          photoKey: photo.key,
          photoStorageId: photo.storageId,
          photoExpiresAt: message.sentAt + PHOTO_LINK_MS,
        });
      } else {
        await ctx.storage.delete(photo.storageId);
      }
    }
    if (waiting) await beginSending(ctx, message);
    return null;
  },
});

// ── Versturen: per telefoon (§A6) ─────────────────────────────────────

async function beginSending(ctx: MutationCtx, message: Doc<"pushMessages">): Promise<void> {
  await ctx.db.patch(message._id, { begunAt: Date.now() });
  for (const r of await deliveriesOf(ctx, message._id)) {
    await ctx.scheduler.runAfter(0, internal.push.deliver, { deliveryId: r._id });
  }
}

/** Eén telefoon, één verzoek. Convex start een action nooit zelf opnieuw. */
export const deliver = internalAction({
  args: { deliveryId: v.id("pushDeliveries") },
  returns: v.null(),
  handler: async (ctx, { deliveryId }) => {
    const key = expoKey();
    const job = await ctx.runMutation(internal.push.claim, { deliveryId, configured: key !== null });
    if (!job || key === null) return null;
    const outcome = await sendToExpo(key, {
      to: job.pushToken,
      title: job.title,
      body: job.body,
      data: job.data,
      sound: "default",
      priority: "high",
      ttl: 3 * 24 * 60 * 60,
      // Levert Expo dubbel af, dan vervangt de tweede de eerste (A1.4).
      collapseId: job.messageId,
      tag: job.messageId,
      ...(job.image !== undefined ? { richContent: { image: job.image }, mutableContent: true as const } : {}),
    });
    await ctx.runMutation(internal.push.record, { deliveryId, attempt: job.attempt, outcome });
    return null;
  },
});

/**
 * Vlak vóór het verzoek: mag deze telefoon het nog krijgen (invariant 2 en 4)?
 * Zo ja, dan staat vast dat hij aan de beurt is voordat er iets weg gaat.
 */
export const claim = internalMutation({
  args: { deliveryId: v.id("pushDeliveries"), configured: v.boolean() },
  returns: v.union(
    v.null(),
    v.object({
      attempt: v.number(),
      messageId: v.id("pushMessages"),
      pushToken: v.string(),
      title: v.string(),
      body: v.string(),
      data: v.object({ kind: pushTargetKind, groupId: v.id("groups"), id: v.union(v.string(), v.null()) }),
      image: v.optional(v.string()),
    }),
  ),
  handler: async (ctx, { deliveryId, configured }) => {
    const row = await ctx.db.get(deliveryId);
    if (!row || row.state !== "waiting") return null;
    const message = await ctx.db.get(row.messageId);
    const group = message ? await ctx.db.get(message.groupId) : null;
    const device = row.deviceId ? await ctx.db.get(row.deviceId) : null;
    const user = device ? await ctx.db.get(device.userId) : null;
    if (
      !message ||
      !group ||
      !device ||
      !user ||
      isBeingDeleted(user) ||
      !(await getMembership(ctx, user._id, group._id))
    ) {
      await dropDelivery(ctx, row);
      return null;
    }

    const now = Date.now();
    const late = now - message.sentAt >= SEND_WINDOW_MS;
    if (late || !configured) {
      await ctx.db.patch(deliveryId, {
        state: "failed",
        code: late ? "TE_LAAT" : "GEEN_SLEUTEL",
        ...(late ? {} : { keyProblem: true }),
      });
      await ctx.scheduler.runAfter(0, internal.push.settle, { messageId: message._id });
      return null;
    }

    const attempt = row.attempts + 1;
    await ctx.db.patch(deliveryId, { state: "asked", attempts: attempt, askedAt: now, renewed: undefined });
    // Een bericht van een andere omgeving is zo te herkennen (§A5).
    const prefix = process.env.CLUBALMANAC_STAGE === "prod" ? "" : "[dev] ";
    return {
      attempt,
      messageId: message._id,
      pushToken: device.pushToken,
      title: `${prefix}${message.title}`,
      body: message.body,
      data: { kind: message.targetKind, groupId: group._id, id: message.targetId },
      ...(message.photoKey !== undefined
        ? { image: `${process.env.CONVEX_SITE_URL}/beeld/push/${message.photoKey}` }
        : {}),
    };
  },
});

/** PB2: Expo zegt dat de telefoon niet meer bestaat. Opnieuw aangemeld na `since`: hij blijft (A1.11). */
async function forgetGoneDevice(ctx: MutationCtx, row: Doc<"pushDeliveries">, code: string): Promise<void> {
  if (code !== "DeviceNotRegistered" || !row.deviceId || row.renewed) return;
  const device = await ctx.db.get(row.deviceId);
  if (device && device.refreshedAt <= (row.askedAt ?? 0)) await deletePushDevice(ctx, device._id);
}

/** De uitkomst van één verzoek (de tabel in §A6). */
export const record = internalMutation({
  args: { deliveryId: v.id("pushDeliveries"), attempt: v.number(), outcome: sendOutcome },
  returns: v.null(),
  handler: async (ctx, { deliveryId, attempt, outcome }) => {
    const row = await ctx.db.get(deliveryId);
    // Weg (groep verwijderd), of het vangnet sloot hem al af.
    if (!row || row.state !== "asked" || row.attempts !== attempt) return null;

    if (outcome.kind === "ticket") {
      await ctx.db.patch(deliveryId, { state: "ticket", ticketId: outcome.ticketId });
      const message = await ctx.db.get(row.messageId);
      if (message && message.receiptsFrom === undefined) {
        // Het eerste ticket start de rondes voor het hele bericht.
        await ctx.db.patch(message._id, { receiptsFrom: Date.now() });
        await ctx.scheduler.runAfter(RECEIPT_ROUNDS_MS[0]!, internal.push.pollReceipts, {
          messageId: message._id,
          round: 0,
        });
      }
      return null;
    }
    if (outcome.kind === "retry") {
      const message = await ctx.db.get(row.messageId);
      const delay = RETRY_DELAYS_MS[attempt - 1];
      if (message && delay !== undefined && Date.now() + delay < message.sentAt + SEND_WINDOW_MS) {
        if (!row.deviceId) {
          // Afgemeld tijdens het verzoek, en zeker niet aangenomen: valt af.
          await dropDelivery(ctx, row);
          return null;
        }
        await ctx.db.patch(deliveryId, { state: "waiting" });
        await ctx.scheduler.runAfter(delay, internal.push.deliver, { deliveryId });
        return null;
      }
      await ctx.db.patch(deliveryId, { state: "failed", code: "TOO_MANY_REQUESTS" });
    } else if (outcome.kind === "unknown") {
      await ctx.db.patch(deliveryId, { state: "unknown", code: outcome.code });
    } else {
      await ctx.db.patch(deliveryId, {
        state: "failed",
        code: outcome.code,
        ...(outcome.keyProblem ? { keyProblem: true } : {}),
      });
      await forgetGoneDevice(ctx, row, outcome.code);
    }
    await ctx.scheduler.runAfter(0, internal.push.settle, { messageId: row.messageId });
    return null;
  },
});

export const settle = internalMutation({
  args: { messageId: v.id("pushMessages") },
  returns: v.null(),
  handler: async (ctx, { messageId }) => {
    await settleMessage(ctx, messageId);
    return null;
  },
});

// ── Ontvangstbewijzen (§A6) ───────────────────────────────────────────

/**
 * Een ronde. Een mutation, en de volgende ronde staat al gepland voordat er iets
 * wordt opgehaald: een storing bij het ophalen breekt de reeks niet.
 */
export const pollReceipts = internalMutation({
  args: { messageId: v.id("pushMessages"), round: v.number() },
  returns: v.null(),
  handler: async (ctx, { messageId, round }) => {
    const message = await ctx.db.get(messageId);
    if (!message || message.done) return null;
    const next = RECEIPT_ROUNDS_MS[round + 1];
    if (next !== undefined) {
      const at = (message.receiptsFrom ?? message.sentAt) + next;
      await ctx.scheduler.runAt(at, internal.push.pollReceipts, { messageId, round: round + 1 });
    }
    if ((await deliveriesOf(ctx, messageId)).some((r) => r.state === "ticket")) {
      await ctx.scheduler.runAfter(0, internal.push.fetchReceipts, { messageId });
    }
    return null;
  },
});

export const openTickets = internalQuery({
  args: { messageId: v.id("pushMessages") },
  returns: v.array(v.string()),
  handler: async (ctx, { messageId }) =>
    (await deliveriesOf(ctx, messageId)).flatMap((r) =>
      r.state === "ticket" && r.ticketId !== undefined ? [r.ticketId] : [],
    ),
});

/** Haalt alleen op, dus mag herhaald worden. */
export const fetchReceipts = internalAction({
  args: { messageId: v.id("pushMessages") },
  returns: v.null(),
  handler: async (ctx, { messageId }) => {
    const tickets = (await ctx.runQuery(internal.push.openTickets, { messageId })).slice(0, MAX_RECEIPTS_PER_CALL);
    if (tickets.length === 0) return null;
    const key = expoKey();
    const receipts = key === null ? "refused" : await receiptsFromExpo(key, tickets);
    if (receipts === null) return null;
    await ctx.runMutation(internal.push.recordReceipts, {
      messageId,
      refused: receipts === "refused",
      receipts:
        receipts === "refused" ? [] : receipts.map((r) => ({ ticketId: r.ticketId, code: r.ok ? null : r.code })),
    });
    return null;
  },
});

/** `code` null: aangenomen door Apple of Google (invariant 9), niet "gelezen". */
export const recordReceipts = internalMutation({
  args: {
    messageId: v.id("pushMessages"),
    refused: v.boolean(),
    receipts: v.array(v.object({ ticketId: v.string(), code: v.union(v.string(), v.null()) })),
  },
  returns: v.null(),
  handler: async (ctx, { messageId, refused, receipts }) => {
    const message = await ctx.db.get(messageId);
    if (!message || message.done) return null;
    if ((message.receiptsRefused ?? false) !== refused) await ctx.db.patch(messageId, { receiptsRefused: refused });
    const codes = new Map(receipts.map((r) => [r.ticketId, r.code]));
    for (const row of await deliveriesOf(ctx, messageId)) {
      const code = row.state === "ticket" ? codes.get(row.ticketId ?? "") : undefined;
      if (code === undefined) continue;
      if (code === null) {
        await ctx.db.patch(row._id, { state: "accepted" });
      } else {
        await ctx.db.patch(row._id, { state: "failed", code });
        await forgetGoneDevice(ctx, row, code);
      }
    }
    await settleMessage(ctx, messageId);
    return null;
  },
});

// ── Mail aan de webmaster (invariant 8) ───────────────────────────────

/**
 * Alleen het id, de tijd, de aantallen en de codes: geen titel, tekst, naam of
 * token. `settleMessage` zet hetzelfde in het log en bewaakt het aantal mails.
 */
export const mailWebmaster = internalAction({
  args: {
    messageId: v.id("pushMessages"),
    sentAt: v.number(),
    counts: v.object({ total: v.number(), accepted: v.number(), failed: v.number(), unknown: v.number() }),
    problem: pushProblem,
    codes: v.array(v.object({ code: v.string(), count: v.number() })),
  },
  returns: v.null(),
  handler: async (_ctx, { messageId, sentAt, counts, problem, codes }) => {
    const webmasters = getWebmasterEmails();
    if (webmasters.length === 0) {
      console.log("[push] geen WEBMASTER_EMAILS geconfigureerd, geen mail");
      return null;
    }
    const tpl = pushProblemTemplate({
      messageId,
      stage: process.env.CLUBALMANAC_STAGE?.trim() || "onbekende",
      timestamp: new Date(sentAt).toISOString(),
      counts,
      problem,
      codes,
    });
    try {
      await sendMailjetMessage({
        from: { email: INFO_SENDER },
        to: webmasters.map((email) => ({ email })),
        subject: tpl.subject,
        htmlPart: tpl.htmlPart,
        textPart: tpl.textPart,
      });
    } catch (e) {
      // De oprichter ziet de uitkomst toch bij het bericht.
      console.error(`[push] mail aan de webmaster mislukt: ${e instanceof Error ? e.message : String(e)}`);
    }
    return null;
  },
});

// ── Vangnet en opruimen (PB1, §A9) ────────────────────────────────────

const SWEEP_MESSAGES = 100;
const SWEEP_ROWS = 200;

/**
 * Het vangnet: langs elk open bericht, in stukken. De plek in de lijst gaat mee
 * naar het volgende stuk, dus berichten die nog gewoon lopen houden de rest niet
 * tegen.
 */
export const closeOpen = internalMutation({
  args: { cursor: v.union(v.string(), v.null()) },
  returns: v.null(),
  handler: async (ctx, { cursor }) => {
    const open = await ctx.db
      .query("pushMessages")
      .withIndex("by_done_and_sentAt", (q) => q.eq("done", false))
      .paginate({ cursor, numItems: SWEEP_MESSAGES });
    for (const m of open.page) await ctx.scheduler.runAfter(0, internal.push.closeStale, { messageId: m._id });
    if (!open.isDone) await ctx.scheduler.runAfter(0, internal.push.closeOpen, { cursor: open.continueCursor });
    return null;
  },
});

/** Eén bericht per transactie: een groot of kapot bericht raakt de andere niet. */
export const closeStale = internalMutation({
  args: { messageId: v.id("pushMessages") },
  returns: v.null(),
  handler: async (ctx, { messageId }) => {
    const message = await ctx.db.get(messageId);
    if (message && !message.done) await closeStaleDeliveries(ctx, message, Date.now());
    return null;
  },
});

/**
 * Elk uur (cron `push sweep`), en veilig om vaker te draaien. Verstuurt nooit
 * iets. Ruimt eerst op, oudste eerst en in stukken; bleef er meer over, dan loopt
 * hij meteen nog eens. Daarna het vangnet.
 */
export const sweep = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const now = Date.now();

    const devices = await ctx.db
      .query("pushDevices")
      .withIndex("by_refreshedAt", (q) => q.lte("refreshedAt", now - DEVICE_KEEP_MS))
      .take(SWEEP_ROWS);
    for (const d of devices) await deletePushDevice(ctx, d._id);

    const photos = await ctx.db
      .query("pushMessages")
      .withIndex("by_photoExpiresAt", (q) => q.gt("photoExpiresAt", 0).lte("photoExpiresAt", now))
      .take(SWEEP_ROWS);
    for (const m of photos) {
      await deletePushPhoto(ctx, m);
      await ctx.db.patch(m._id, { photoStorageId: undefined, photoKey: undefined, photoExpiresAt: undefined });
    }

    const counts = await ctx.db
      .query("pushCounts")
      .withIndex("by_at", (q) => q.lte("at", now - DAILY_WINDOW_MS))
      .take(SWEEP_ROWS);
    for (const c of counts) await ctx.db.delete(c._id);

    let more = [devices, photos, counts].some((rows) => rows.length === SWEEP_ROWS);
    for (const [test, keep] of [
      [false, MESSAGE_KEEP_MS],
      [true, TEST_KEEP_MS],
    ] as const) {
      const old = await ctx.db
        .query("pushMessages")
        .withIndex("by_test_and_sentAt", (q) => q.eq("test", test).lte("sentAt", now - keep))
        .take(SWEEP_ROWS);
      for (const m of old) await deletePushMessage(ctx, m);
      more ||= old.length === SWEEP_ROWS;
    }
    if (more) await ctx.scheduler.runAfter(0, internal.push.sweep, {});
    else await ctx.scheduler.runAfter(0, internal.push.closeOpen, { cursor: null });
    return null;
  },
});
