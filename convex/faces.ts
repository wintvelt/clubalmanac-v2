import { ConvexError, v, type Infer } from "convex/values";
import { paginationOptsValidator } from "convex/server";
import {
  internalAction,
  internalMutation,
  internalQuery,
  mutation,
  query,
  type ActionCtx,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { requireCurrentUser } from "./users";
import { getMembership, NOT_MEMBER, refuse, requireFounder, requireMemberForRead } from "./groups";
import { canAccessPhoto } from "./lib/photoAccess";
import { hasCompleteFormats, photoView } from "./lib/formatSet";
import { photo as photoShape, pick, publicProfile, publicProfileFields } from "./lib/shapes";
import { avatarFieldsOf } from "./lib/profilePhoto";
import { constantTimeEqual } from "./lib/constantTime";
import { Budget, FULL, HALF, spent } from "./lib/budget";
import { dropEmbedding, faceOrientation, wipeFacesOfUser } from "./lib/faceCascade";
import {
  CLUSTERS_FROM_START,
  clustersOfGroup,
  computeSummary,
  sameSummary,
  touchCluster,
  touchClusters,
  writeSummary,
} from "./lib/clusterSummaries";

// WP43 — gezichtsherkenning. Spec: docs/work-packages/WP43-gezichtsherkenning.md
// (besluiten 1-14, §A4 indelen, §A6 gegevens, §A7 routes, §A8 functies,
// §A9 testfunctie, §A10 cascades, §A11 bewaking, §A13 getallen).
//
// De service (services/faces/) zoekt per foto de gezichten en rekent hun
// kenmerken uit; hij vergeet alles na de foto en leest nooit kenmerken uit
// Convex (A-invariant 1). Convex deelt in (A4):
//   1. beslissingen met de hand over (foto, lid) gaan voor; een beslissing met
//      een plek koppelt het gezicht op die plek (overlap ≥ 0,5);
//   2. automatisch: elk vrij gezicht met kenmerken tegen de referenties (met
//      de hand aangewezen gezichten, de nieuwste 50 per lid) van de leden met
//      toestemming in de kring (een groep waarin de foto in een album staat,
//      besluit 13). Per foto een lid hooguit één keer, het beste gezicht;
//   3. alleen bij de eerste verwerking: een gezicht zonder lid komt in het
//      open groepje met het meest gelijkende gezicht, of begint er een. Zijn
//      kenmerken blijven hooguit 30 dagen (besluit 9, 11; FC2).
// Een nieuwe ronde (draaien, een nieuwe referentie of kring) vergeet een
// gezicht zonder lid meteen. Wat geldt: eerst het lid zelf, dan een
// oprichter, dan automatisch (A-invariant 3).
//
// Toegang (A16): lezen alleen met foto-toegang (WP23), en alleen leden met
// toestemming die de caller zelf is of met wie hij nu een groep deelt.
// Kenmerken verlaten de backend nooit: geen enkele return-validator heeft ze.
// De service praat alleen via de routes van A7, achter `FACES_SECRET`; deze
// module logt niets van het geheim, de header of de body.

// --- getallen (A13) -----------------------------------------------------------

/** A2: kenmerken van een ander model worden nooit vergeleken (A-invariant 6). */
export const FACES_MODEL = "yunet-2023mar+sface-2021dec";
const DIM = 128;
const THRESHOLD = 0.363;
const MIN_OVERLAP = 0.5;
const REFERENCES_PER_MEMBER = 50;
const DAY_MS = 24 * 60 * 60 * 1000;
const KEEP_MS = 30 * DAY_MS;
/** A11: een gezicht zonder lid met kenmerken van meer dan 31 dagen: de wisronde loopt niet. */
const OVERDUE_MS = DAY_MS;
const RUN_IDLE_MS = 10 * 60 * 1000;
const RUN_KEEP_MS = 14 * DAY_MS;
const NO_SUCCESS_MS = 48 * 60 * 60 * 1000;
/** WP55 §A3: een vangrail voor de stappen binnen één aanroep van de service; elke stap komt verder. */
const MAX_STEPS = 1000;
const MAX_ATTEMPTS = 3;
const CLAIM_DEFAULT = 10;
const CLAIM_MAX = 50;
const MAX_FACES = 100;
const MAX_ERROR_LENGTH = 200;
const MAX_BODY_BYTES = 256 * 1024;
const MIN_SECRET_LENGTH = 32;
/** Per gezicht zoveel buren uit de vector-index (open groepjes); Convex rekent zelf na. */
const NEIGHBOURS = 8;
/** WP55 §A3: zoveel nieuwe foto's krijgen per keer een rij; daarna kijkt de stap naar zijn budget. */
const REGISTER_BATCH = 100;
const REASSESS_BATCH = 25;
const FORGET_BATCH = 500;
const WIPE_BATCH = 500;
/** FG3: zoveel gezichten bekijkt het vangnet per aanroep; is er meer, dan plant hij zichzelf opnieuw. */
export const SWEEP_BATCH = 2000;
/** A11 (besluit 20): zo lang mogen kenmerken buiten een groep met de schakelaar aan blijven. */
const SWITCH_STUCK_MS = 2 * 60 * 60 * 1000;
/** Besluit 15: hooguit één ronde over oude foto's per 24 uur, voor alle leden samen. */
const ROUND_GAP_MS = 24 * 60 * 60 * 1000;
/** WP56 §A10 N3: zo lang mag een gezicht op opnieuw indelen wachten voor MON1 het meldt; tot zoveel telt hij. */
const RECHECK_STUCK_MS = 2 * 60 * 60 * 1000;
const RECHECK_COUNT = 999;
/** A11 (heraudit N3): zo lang mag het wissen van FC1 duren voor MON1 het meldt. */
const WIPE_STUCK_MS = 60 * 60 * 1000;

const boxValidator = v.object({ x: v.number(), y: v.number(), w: v.number(), h: v.number() });
type Box = Infer<typeof boxValidator>;
type How = "auto" | "member" | "founder";

// --- kleine helpers ------------------------------------------------------------

/** De stand van de foto zoals de service hem krijgt (A5): leeg of ongeldig wordt 1. */
function orientationOf(photo: Doc<"photos">): number {
  return faceOrientation(photo.exifOrientation);
}

function cosine(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length && i < b.length; i++) {
    dot += a[i]! * b[i]!;
    na += a[i]! * a[i]!;
    nb += b[i]! * b[i]!;
  }
  return na === 0 || nb === 0 ? 0 : dot / Math.sqrt(na * nb);
}

/** Doorsnede gedeeld door vereniging (A13). */
function overlap(a: Box, b: Box): number {
  const w = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const h = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  const inter = w * h;
  const union = a.w * a.h + b.w * b.h - inter;
  return union <= 0 ? 0 : inter / union;
}

function newClusterKey(now: number): string {
  return `g${now.toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

function isManual(how: How | undefined): how is "member" | "founder" {
  return how === "member" || how === "founder";
}

async function hasConsent(ctx: QueryCtx, userId: Id<"users">): Promise<boolean> {
  const row = await ctx.db
    .query("faceConsents")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .first();
  return row !== null && row.wiping !== true;
}

async function groupsOfPhoto(ctx: QueryCtx, photoId: Id<"photos">): Promise<Id<"groups">[]> {
  const aps = await ctx.db
    .query("albumPhotos")
    .withIndex("by_photo", (q) => q.eq("photoId", photoId))
    .collect();
  return [...new Set(aps.map((ap) => ap.groupId))];
}

/** Besluit 20: de groepen van de foto waar gezichtsherkenning aan staat. */
async function activeGroupsOfPhoto(ctx: QueryCtx, photoId: Id<"photos">): Promise<Id<"groups">[]> {
  const out: Id<"groups">[] = [];
  for (const groupId of await groupsOfPhoto(ctx, photoId)) {
    if ((await ctx.db.get(groupId))?.faceRecognition === true) out.push(groupId);
  }
  return out;
}

/** Besluit 20 (A-keuze 21): de caller is lid van een groep van de foto met de schakelaar aan. */
async function seesFacesOn(ctx: QueryCtx, userId: Id<"users">, photoId: Id<"photos">): Promise<boolean> {
  for (const groupId of await activeGroupsOfPhoto(ctx, photoId)) {
    if (await getMembership(ctx, userId, groupId)) return true;
  }
  return false;
}

/**
 * Besluit 13 en 20: het lid is nu lid van een groep waarin de foto in een
 * album staat en waar gezichtsherkenning aan staat.
 */
async function inCircle(ctx: QueryCtx, userId: Id<"users">, photoId: Id<"photos">): Promise<boolean> {
  for (const groupId of await activeGroupsOfPhoto(ctx, photoId)) {
    if (await getMembership(ctx, userId, groupId)) return true;
  }
  return false;
}

/** A-invariant 9: de caller zelf, of een lid met wie hij nu een groep deelt. */
async function sharesGroup(ctx: QueryCtx, a: Id<"users">, b: Id<"users">): Promise<boolean> {
  if (a === b) return true;
  const mine = await ctx.db
    .query("memberships")
    .withIndex("by_user", (q) => q.eq("userId", a))
    .collect();
  for (const m of mine) {
    if (await getMembership(ctx, b, m.groupId)) return true;
  }
  return false;
}

/** De beslissing die geldt per lid op een foto: eerst het lid zelf, dan een oprichter. */
async function decisionsOf(ctx: QueryCtx, photoId: Id<"photos">): Promise<Map<Id<"users">, Doc<"photoPeople">>> {
  const rows = await ctx.db
    .query("photoPeople")
    .withIndex("by_photo", (q) => q.eq("photoId", photoId))
    .collect();
  const out = new Map<Id<"users">, Doc<"photoPeople">>();
  for (const row of rows) {
    const current = out.get(row.userId);
    if (!current || (current.by === "founder" && row.by === "member")) out.set(row.userId, row);
  }
  return out;
}

async function decisionOf(
  ctx: QueryCtx,
  photoId: Id<"photos">,
  userId: Id<"users">,
): Promise<{ member: Doc<"photoPeople"> | null; founder: Doc<"photoPeople"> | null }> {
  const rows = await ctx.db
    .query("photoPeople")
    .withIndex("by_photo_user", (q) => q.eq("photoId", photoId).eq("userId", userId))
    .collect();
  return {
    member: rows.find((r) => r.by === "member") ?? null,
    founder: rows.find((r) => r.by === "founder") ?? null,
  };
}

/** De referenties met kenmerken die een gezicht een lid geven, per foto (A4.1). */
function referencesOn(faces: Doc<"faces">[]): Map<Id<"users">, Set<Id<"faces">>> {
  const out = new Map<Id<"users">, Set<Id<"faces">>>();
  for (const f of faces) {
    if (f.userId === undefined || !isManual(f.how) || f.ref !== true || f.hasEmbedding !== true) continue;
    const set = out.get(f.userId) ?? new Set<Id<"faces">>();
    set.add(f._id);
    out.set(f.userId, set);
  }
  return out;
}

async function facesOfPhoto(ctx: QueryCtx, photoId: Id<"photos">): Promise<Doc<"faces">[]> {
  return await ctx.db
    .query("faces")
    .withIndex("by_photo", (q) => q.eq("photoId", photoId))
    .collect();
}

/** De kenmerken van een gezicht (alleen in mutations die indelen; nooit in een read). */
async function embeddingOf(ctx: QueryCtx, faceId: Id<"faces">): Promise<Doc<"faceEmbeddings"> | null> {
  return await ctx.db
    .query("faceEmbeddings")
    .withIndex("by_face", (q) => q.eq("faceId", faceId))
    .first();
}

// --- indelen (A4) ---------------------------------------------------------------

type Mode = "first" | "again" | "reassess";

type Reference = {
  faceId: Id<"faces">;
  photoId: Id<"photos">;
  embedding: number[];
  scope?: string;
};

/**
 * WP56 §A2.2: wat het indelen één keer per aanroep leest, niet per foto: de
 * referenties per lid, de toestemming, de leden per groep, of een groep de
 * schakelaar aan heeft, en de groepen met de schakelaar aan per foto. Of een
 * referentie op een foto in zo'n groep staat (besluit 20), zoekt hij pas op
 * als het oordeel van besluit 16 nodig is.
 */
type ClassifyCache = {
  refs: Map<Id<"users">, Reference[]>;
  consent: Map<Id<"users">, boolean>;
  members: Map<Id<"groups">, Id<"users">[]>;
  groupOn: Map<Id<"groups">, boolean>;
  active: Map<Id<"photos">, Id<"groups">[]>;
};

function newCache(): ClassifyCache {
  return { refs: new Map(), consent: new Map(), members: new Map(), groupOn: new Map(), active: new Map() };
}

async function consentOf(ctx: QueryCtx, cache: ClassifyCache, userId: Id<"users">): Promise<boolean> {
  let on = cache.consent.get(userId);
  if (on === undefined) {
    on = await hasConsent(ctx, userId);
    cache.consent.set(userId, on);
  }
  return on;
}

/** Besluit 20: de groepen van de foto met de schakelaar aan; elke groep één keer gelezen. */
async function activeGroupsCached(ctx: QueryCtx, cache: ClassifyCache, photoId: Id<"photos">): Promise<Id<"groups">[]> {
  const known = cache.active.get(photoId);
  if (known) return known;
  const out: Id<"groups">[] = [];
  for (const groupId of await groupsOfPhoto(ctx, photoId)) {
    let on = cache.groupOn.get(groupId);
    if (on === undefined) {
      on = (await ctx.db.get(groupId))?.faceRecognition === true;
      cache.groupOn.set(groupId, on);
    }
    if (on) out.push(groupId);
  }
  cache.active.set(photoId, out);
  return out;
}

async function membersOf(ctx: QueryCtx, cache: ClassifyCache, groupId: Id<"groups">): Promise<Id<"users">[]> {
  let ids = cache.members.get(groupId);
  if (!ids) {
    ids = (
      await ctx.db
        .query("memberships")
        .withIndex("by_group", (q) => q.eq("groupId", groupId))
        .collect()
    ).map((m) => m.userId);
    cache.members.set(groupId, ids);
  }
  return ids;
}

/** Of een referentie voor een foto in deze (actieve) groepen telt (besluit 16c). */
function countsFor(r: Reference, photoId: Id<"photos">, photoGroups: string[]): boolean {
  return r.photoId !== photoId && (r.scope === undefined || photoGroups.includes(r.scope));
}

/**
 * De nieuwste 50 referenties met kenmerken van een lid (A4.1): met de hand
 * aangewezen gezichten met een positief oordeel. Ook de basis van de
 * vergelijking in `reassessUser` (WP56 §A1.2: wat telt is wat in of uit de 50 gaat).
 */
async function referenceFaces(ctx: QueryCtx, userId: Id<"users">): Promise<Doc<"faces">[]> {
  const rows: Doc<"faces">[] = [];
  for (const how of ["member", "founder"] as const) {
    rows.push(
      ...(await ctx.db
        .query("faces")
        .withIndex("by_user_how", (q) => q.eq("userId", userId).eq("how", how))
        .order("desc")
        .take(REFERENCES_PER_MEMBER * 2)),
    );
  }
  return rows
    .filter((f) => f.hasEmbedding === true && f.ref === true)
    .sort((a, b) => b._creationTime - a._creationTime)
    .slice(0, REFERENCES_PER_MEMBER);
}

/**
 * De referenties van een lid met hun kenmerken (A4.1). `scope`: een
 * referentie van de oprichter van groep G telt alleen bij foto's in G
 * (besluit 16c); zonder scope telt hij in alle groepen van het lid.
 */
async function referencesOf(ctx: QueryCtx, userId: Id<"users">, cache: ClassifyCache): Promise<Reference[]> {
  const cached = cache.refs.get(userId);
  if (cached) return cached;
  const refs: Reference[] = [];
  for (const f of await referenceFaces(ctx, userId)) {
    const e = await embeddingOf(ctx, f._id);
    if (e) refs.push({ faceId: f._id, photoId: f.photoId, embedding: e.embedding, scope: f.refScope });
  }
  cache.refs.set(userId, refs);
  return refs;
}

/** WP56: een referentie in de vergelijking van `reassessUser`: het gezicht en waar hij telt. */
function referenceEntry(f: Doc<"faces">): string {
  return f.refScope === undefined ? f._id : `${f._id}@${f.refScope}`;
}

function faceOfEntry(entry: string): string {
  return entry.split("@")[0]!;
}

/** Open gezichten (A4 Groepjes 1) uit de vector-index, nagekeken in deze transactie. */
async function openNeighbours(
  ctx: QueryCtx,
  ids: Id<"faceEmbeddings">[],
  photoId: Id<"photos">,
  now: number,
): Promise<{ cluster: string; embedding: number[] }[]> {
  const out: { cluster: string; embedding: number[] }[] = [];
  for (const id of new Set(ids)) {
    const e = await ctx.db.get(id);
    const f = e ? await ctx.db.get(e.faceId) : null;
    if (
      e &&
      f &&
      f.photoId !== photoId &&
      f.open === true &&
      f.userId === undefined &&
      f.notMember !== true &&
      f.hasEmbedding === true &&
      f.cluster !== undefined &&
      (f.expiresAt ?? 0) > now
    ) {
      out.push({ cluster: f.cluster, embedding: e.embedding });
    }
  }
  return out;
}

type FaceState = Pick<
  Doc<"faces">,
  "userId" | "how" | "hasEmbedding" | "cluster" | "expiresAt" | "open" | "notMember" | "ref" | "refScope" | "neverRef" | "refPending"
>;

const STATE_KEYS = [
  "userId",
  "how",
  "hasEmbedding",
  "cluster",
  "expiresAt",
  "open",
  "notMember",
  "ref",
  "refScope",
  "neverRef",
  "refPending",
] as const;

/** Besluit 16a: vanaf zoveel referenties moet een nieuwe op een bestaande lijken. */
const REFERENCES_BEFORE_CHECK = 3;

/**
 * Of een met de hand aangewezen gezicht een referentie is (A4.1, besluit 16a).
 * Het oordeel hoort bij het gezicht op die plek (N6): het blijft zolang dit
 * gezicht van dit lid is, en een nieuw gezicht (na draaien of een nieuwe
 * ronde) wordt opnieuw beoordeeld. Nooit bij "geen lid", ook niet later
 * (`neverRef`, N3). Met al 3 referenties die voor deze foto gelden (N4: van
 * het lid zelf, of van een oprichter van een groep van de foto), alleen als
 * het op een daarvan lijkt. Zonder kenmerken (nog) niet te beoordelen.
 * "Oordeel volgt" (`refPending`, na `assign` of `assignCluster`) wordt altijd
 * beoordeeld, nooit als oude aanwijzing (R4).
 */
async function referenceVerdict(
  ctx: MutationCtx,
  d: Doc<"photoPeople">,
  f: Doc<"faces">,
  embedding: number[] | undefined,
  photoGroups: string[],
  cache: ClassifyCache,
): Promise<boolean | undefined> {
  if (f.notMember === true || f.neverRef === true) return false;
  if (f.refPending !== true && f.userId === d.userId && isManual(f.how)) {
    if (f.ref !== undefined) return f.ref;
    // Met de hand aangewezen vóór het oordeel bestond (R4): geen voorbeeld,
    // tot het lid of de oprichter het opnieuw aanwijst.
    if (embedding !== undefined) return false;
  }
  if (embedding === undefined) return undefined;
  const others: Reference[] = [];
  for (const r of await referencesOf(ctx, d.userId, cache)) {
    if (!countsFor(r, f.photoId, photoGroups)) continue;
    // Besluit 20: voor het oordeel telt alleen een referentie op een foto in een groep met de schakelaar aan.
    if ((await activeGroupsCached(ctx, cache, r.photoId)).length === 0) continue;
    others.push(r);
  }
  return others.length < REFERENCES_BEFORE_CHECK || others.some((r) => cosine(embedding, r.embedding) >= THRESHOLD);
}

/**
 * Deelt de gezichten van één foto in (A4) en schrijft het resultaat. Geeft de
 * referenties met kenmerken daarna, per lid.
 * - `first`: de eerste verwerking; een gezicht zonder lid komt in een groepje.
 * - `again`: een nieuwe ronde van de service; een gezicht zonder lid wordt vergeten.
 * - `reassess`: Convex beoordeelt opnieuw (nieuwe referentie, kring, beslissing);
 *   een gezicht in een open groepje blijft daar, een gezicht dat zijn lid
 *   verliest, verliest zijn kenmerken.
 * Met `touched` herberekent de aanroeper de geraakte groepjes zelf, één keer
 * per aanroep (WP56 §A2.2); zonder doet `classify` het meteen.
 */
async function classify(
  ctx: MutationCtx,
  photoId: Id<"photos">,
  mode: Mode,
  near: Id<"faceEmbeddings">[] = [],
  cache: ClassifyCache = newCache(),
  touched?: Set<string>,
): Promise<Map<Id<"users">, Set<Id<"faces">>>> {
  const now = Date.now();
  const faces = (await facesOfPhoto(ctx, photoId)).sort((a, b) => a._creationTime - b._creationTime);
  const embeddings = new Map<Id<"faces">, number[]>();
  for (const f of faces) {
    if (f.hasEmbedding !== true) continue;
    const e = await embeddingOf(ctx, f._id);
    if (e) embeddings.set(f._id, e.embedding);
  }
  const decisions = new Map<Id<"users">, Doc<"photoPeople">>();
  for (const [userId, d] of await decisionsOf(ctx, photoId)) {
    if (await consentOf(ctx, cache, userId)) decisions.set(userId, d);
  }
  // Besluit 20: alleen groepen met de schakelaar aan tellen (kring, groepjes, oordeel).
  const active = await activeGroupsCached(ctx, cache, photoId);
  const photoGroups = active as string[];

  const assigned = new Map<Id<"faces">, { userId: Id<"users">; how: How; ref?: boolean; scope?: string }>();
  const taken = new Set<Id<"users">>();

  // 1. Met de hand, met een plek: het lid zelf vóór een oprichter, nieuwste eerst.
  const withBox = [...decisions.values()]
    .filter((d) => d.on && d.box !== undefined)
    .sort((a, b) => (a.by === b.by ? b.at - a.at : a.by === "member" ? -1 : 1));
  for (const d of withBox) {
    let best: Doc<"faces"> | null = null;
    let bestOverlap = MIN_OVERLAP;
    for (const f of faces) {
      if (assigned.has(f._id)) continue;
      const o = overlap(f.box, d.box!);
      if (o >= bestOverlap && (best === null || o > bestOverlap)) {
        best = f;
        bestOverlap = o;
      }
    }
    if (best) {
      const ref = await referenceVerdict(ctx, d, best, embeddings.get(best._id), photoGroups, cache);
      assigned.set(best._id, { userId: d.userId, how: d.by, ref, ...(d.scope ? { scope: d.scope } : {}) });
      taken.add(d.userId);
    }
  }

  // 2. Automatisch, in de kring, tegen de referenties.
  const excluded = new Set<Id<"users">>(
    [...decisions.values()].filter((d) => !d.on || d.box !== undefined).map((d) => d.userId),
  );
  const candidates = new Set<Id<"users">>();
  for (const groupId of active) {
    for (const userId of await membersOf(ctx, cache, groupId)) {
      if (excluded.has(userId) || taken.has(userId) || candidates.has(userId)) continue;
      if (await consentOf(ctx, cache, userId)) candidates.add(userId);
    }
  }
  const eligible = faces.filter((f) => !assigned.has(f._id) && embeddings.has(f._id) && f.notMember !== true);
  const pairs: { face: Id<"faces">; userId: Id<"users">; score: number }[] = [];
  if (eligible.length > 0) {
    for (const userId of candidates) {
      const refs = (await referencesOf(ctx, userId, cache)).filter((r) => countsFor(r, photoId, photoGroups));
      if (refs.length === 0) continue;
      for (const f of eligible) {
        let score = -1;
        for (const r of refs) score = Math.max(score, cosine(embeddings.get(f._id)!, r.embedding));
        if (score >= THRESHOLD) pairs.push({ face: f._id, userId, score });
      }
    }
  }
  pairs.sort((a, b) => b.score - a.score);
  for (const p of pairs) {
    if (assigned.has(p.face) || taken.has(p.userId)) continue;
    assigned.set(p.face, { userId: p.userId, how: "auto" });
    taken.add(p.userId);
  }

  // 3. Schrijven; bij de eerste verwerking de groepjes.
  const pool = mode === "first" ? await openNeighbours(ctx, near, photoId, now) : [];
  const refsAfter = new Map<Id<"users">, Set<Id<"faces">>>();
  const changed = new Set<string>();
  const forget: FaceState = {
    userId: undefined,
    how: undefined,
    hasEmbedding: undefined,
    cluster: undefined,
    expiresAt: undefined,
    open: undefined,
  };
  for (const f of faces) {
    const a = assigned.get(f._id);
    const embedding = embeddings.get(f._id);
    const has = embedding !== undefined ? true : undefined;
    let next: FaceState;
    if (a) {
      const ref = isManual(a.how) ? a.ref : undefined;
      next = {
        userId: a.userId,
        how: a.how,
        hasEmbedding: has,
        notMember: undefined,
        ref,
        refScope: ref === true ? a.scope : undefined,
        // "Geen lid" weg, maar dit gezicht wordt nooit een referentie (N3).
        neverRef: f.notMember === true || f.neverRef === true ? true : undefined,
      };
      if (ref === true && embedding !== undefined) {
        const set = refsAfter.get(a.userId) ?? new Set<Id<"faces">>();
        set.add(f._id);
        refsAfter.set(a.userId, set);
      }
    } else if (f.notMember === true) {
      next = { ...forget, notMember: true };
    } else if (mode === "first" && embedding !== undefined && f.userId === undefined && active.length > 0) {
      let best: { cluster: string; score: number } | null = null;
      for (const p of pool) {
        const score = cosine(embedding, p.embedding);
        if (score >= THRESHOLD && (best === null || score > best.score)) best = { cluster: p.cluster, score };
      }
      const cluster = best?.cluster ?? newClusterKey(now);
      pool.push({ cluster, embedding });
      next = { hasEmbedding: true, cluster, expiresAt: now + KEEP_MS, open: true };
    } else if (
      mode === "reassess" &&
      active.length > 0 &&
      f.userId === undefined &&
      f.open === true &&
      embedding !== undefined &&
      (f.expiresAt ?? 0) > now
    ) {
      next = { hasEmbedding: true, cluster: f.cluster, expiresAt: f.expiresAt, open: true };
    } else {
      next = { ...forget };
    }
    if (!a) next.neverRef = f.neverRef;
    // WP53: een gewijzigd gezicht in een groepje → dat groepje opnieuw samenvatten.
    if (await writeState(ctx, f, next)) {
      if (f.cluster !== undefined) changed.add(f.cluster);
      if (next.cluster !== undefined) changed.add(next.cluster);
    }
  }
  if (touched) for (const c of changed) touched.add(c);
  else await touchClusters(ctx, changed);
  return refsAfter;
}

/** Schrijft de nieuwe stand van een gezicht als die verschilt; haalt `recheck` altijd weg. */
async function writeState(ctx: MutationCtx, f: Doc<"faces">, next: FaceState): Promise<boolean> {
  const patch: Record<string, unknown> = {};
  let changed = false;
  for (const key of STATE_KEYS) {
    const before = f[key];
    const after = next[key];
    if (before !== after) {
      patch[key] = after;
      changed = true;
    }
  }
  // WP56: de markering van `assign`/`unassign` is na deze beoordeling klaar.
  if (f.recheck !== undefined) patch.recheck = undefined;
  if (!changed) {
    if (f.recheck !== undefined) await ctx.db.patch(f._id, patch as Partial<Doc<"faces">>);
    return false;
  }
  await ctx.db.patch(f._id, patch as Partial<Doc<"faces">>);
  // De kenmerken volgen: weg als het gezicht ze niet meer mag hebben, en
  // `open` gelijk voor de vector-index.
  if (next.hasEmbedding !== true) {
    if (f.hasEmbedding === true) await dropEmbedding(ctx, f._id);
  } else if (f.open !== next.open) {
    const e = await embeddingOf(ctx, f._id);
    if (e) await ctx.db.patch(e._id, { open: next.open });
  }
  return true;
}

/**
 * Vergelijkt de referenties vóór en na, en plant een nieuwe beoordeling (A4.4):
 * een nieuwe referentie mag een nieuwe ronde van de service geven, een
 * vervallen referentie alleen een beoordeling in Convex.
 */
type ReferenceChanges = Map<Id<"users">, "added" | "lost">;

const referenceChangeArg = v.object({
  userId: v.id("users"),
  kind: v.union(v.literal("added"), v.literal("lost")),
});

function referenceChanges(
  before: Map<Id<"users">, Set<Id<"faces">>> | Set<Id<"users">>,
  after: Map<Id<"users">, Set<Id<"faces">>>,
  into: ReferenceChanges = new Map(),
): ReferenceChanges {
  const users = new Set<Id<"users">>([...(before instanceof Map ? before.keys() : before), ...after.keys()]);
  for (const userId of users) {
    const was = before instanceof Map ? before.get(userId) ?? new Set<Id<"faces">>() : null;
    const now = after.get(userId) ?? new Set<Id<"faces">>();
    const hadAny = before instanceof Map ? (was?.size ?? 0) > 0 : before.has(userId);
    const added = was ? [...now].some((id) => !was.has(id)) : now.size > 0 && !hadAny;
    const lost = was ? [...was].some((id) => !now.has(id)) : hadAny && now.size === 0;
    if (added) into.set(userId, "added");
    else if (lost && into.get(userId) !== "added") into.set(userId, "lost");
  }
  return into;
}

/**
 * Per lid hooguit één beoordeling die nog niet liep (heraudit N1): staat er
 * al een, dan doet een nieuwe niets, of vervangt hem als de nieuwe ook een
 * ronde mag geven en de oude niet. De wachtende beoordeling neemt de nieuwe
 * wijziging vanzelf mee: hij kijkt pas bij het lopen naar de referenties
 * (WP56 §A2.3).
 */
async function scheduleReferenceChanges(
  ctx: MutationCtx,
  changes: ReferenceChanges,
  except: Id<"photos"> | undefined,
): Promise<void> {
  for (const [userId, kind] of changes) {
    const rescan = kind === "added";
    const row = await jobsOf(ctx, userId);
    const replacing = row !== null && (await isPending(ctx, row.reassessJob));
    if (replacing) {
      if (row.reassessRescan === true || !rescan) continue;
      await ctx.scheduler.cancel(row.reassessJob!);
    }
    const jobId = await ctx.scheduler.runAfter(0, internal.faces.reassessUser, {
      userId,
      rescan,
      // Vervangt hij een eerdere, dan telt geen enkele foto als "al gedaan".
      ...(except && rescan && !replacing ? { except } : {}),
    });
    await setJobs(ctx, userId, row, { reassessJob: jobId, reassessRescan: rescan });
  }
}

/** De planning van een lid (A6 "Planning apart"), of null. */
async function jobsOf(ctx: QueryCtx, userId: Id<"users">): Promise<Doc<"faceJobs"> | null> {
  return await ctx.db
    .query("faceJobs")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .first();
}

async function setJobs(
  ctx: MutationCtx,
  userId: Id<"users">,
  row: Doc<"faceJobs"> | null,
  patch: Partial<Omit<Doc<"faceJobs">, "_id" | "_creationTime" | "userId">>,
): Promise<void> {
  if (row) await ctx.db.patch(row._id, patch);
  else await ctx.db.insert("faceJobs", { userId, ...patch });
}

async function afterReferenceChange(
  ctx: MutationCtx,
  before: Map<Id<"users">, Set<Id<"faces">>> | Set<Id<"users">>,
  after: Map<Id<"users">, Set<Id<"faces">>>,
  except: Id<"photos">,
): Promise<void> {
  await scheduleReferenceChanges(ctx, referenceChanges(before, after), except);
}

/** Eén foto opnieuw door de service, los van de stand (telt niet als ronde). */
async function markForService(ctx: MutationCtx, photoId: Id<"photos">): Promise<void> {
  const scan = await ctx.db
    .query("faceScans")
    .withIndex("by_photo", (q) => q.eq("photoId", photoId))
    .first();
  if (scan && (!scan.todo || !scan.again)) await ctx.db.patch(scan._id, { todo: true, again: true });
}

/** Een gezicht dat een nieuwe ronde nodig heeft: geen kenmerken, geen lid, geen "geen lid" (A4.4). */
function needsService(f: Doc<"faces">): boolean {
  return f.hasEmbedding !== true && f.userId === undefined && f.notMember !== true;
}

// --- nieuwe beoordelingen (A4.4, gepland) --------------------------------------------

/**
 * Beoordeelt foto's helemaal opnieuw in Convex (een publicatie, de
 * schakelaar, een lid weg, een nieuw lid). Met `rescan` (een ronde, besluit
 * 15) gaat een foto met een gezicht zonder kenmerken (en zonder lid of
 * markering) ook opnieuw door de service. WP56 §A2.2: de referenties en de
 * leden één keer per aanroep, en elk groepje één keer per aanroep.
 */
export const reassessPhotos = internalMutation({
  args: { photoIds: v.array(v.id("photos")), rescan: v.boolean(), round: v.optional(v.number()) },
  returns: v.null(),
  handler: async (ctx, { photoIds, rescan, round }) => {
    const cache = newCache();
    const touched = new Set<string>();
    const changes: ReferenceChanges = new Map();
    for (const photoId of photoIds) {
      const scan = await ctx.db
        .query("faceScans")
        .withIndex("by_photo", (q) => q.eq("photoId", photoId))
        .first();
      if (scan?.firstResultAt === undefined) continue;
      const faces = await facesOfPhoto(ctx, photoId);
      if (rescan && faces.some(needsService)) {
        await ctx.db.patch(scan._id, { todo: true, again: true });
        await recordRound(ctx, round ?? Date.now());
      }
      const before = referencesOn(faces);
      const after = await classify(ctx, photoId, "reassess", [], cache, touched);
      // WP53: publicaties, de schakelaar of de groep veranderden misschien
      // zonder dat een gezicht veranderde; de groepjes van de foto opnieuw.
      for (const f of await facesOfPhoto(ctx, photoId)) if (f.cluster !== undefined) touched.add(f.cluster);
      referenceChanges(before, after, changes);
    }
    await touchClusters(ctx, touched);
    await scheduleReferenceChanges(ctx, changes, photoIds.length === 1 ? photoIds[0] : undefined);
    return null;
  },
});

/** Het begin van een ronde, één rij per ronde (heraudit N2). */
async function recordRound(ctx: MutationCtx, startedAt: number): Promise<void> {
  const existing = await ctx.db
    .query("faceRounds")
    .withIndex("by_started", (q) => q.eq("startedAt", startedAt))
    .first();
  if (!existing) await ctx.db.insert("faceRounds", { startedAt });
}

async function lastRoundStart(ctx: QueryCtx): Promise<number | undefined> {
  return (await ctx.db.query("faceRounds").withIndex("by_started").order("desc").first())?.startedAt;
}

async function scheduleReassess(
  ctx: MutationCtx,
  photoIds: Id<"photos">[],
  rescan: boolean,
  round?: number,
): Promise<void> {
  for (let i = 0; i < photoIds.length; i += REASSESS_BATCH) {
    await ctx.scheduler.runAfter(0, internal.faces.reassessPhotos, {
      photoIds: photoIds.slice(i, i + REASSESS_BATCH),
      rescan,
      ...(rescan && round !== undefined ? { round } : {}),
    });
  }
}

/** Of een geplande functie nog moet lopen. */
async function isPending(ctx: QueryCtx, jobId: Id<"_scheduled_functions"> | undefined): Promise<boolean> {
  if (!jobId) return false;
  const job = await ctx.db.system.get(jobId);
  return job !== null && (job.state.kind === "pending" || job.state.kind === "inProgress");
}

async function photosInGroup(ctx: QueryCtx, groupId: Id<"groups">): Promise<Id<"photos">[]> {
  const aps = await ctx.db
    .query("albumPhotos")
    .withIndex("by_group", (q) => q.eq("groupId", groupId))
    .collect();
  return aps.map((ap) => ap.photoId);
}

/**
 * Een referentie kwam erbij of ging weg (WP56 §A2.1). Alleen de foto's
 * waarvan de uitkomst door dit lid kan veranderen, gaan opnieuw:
 * - wat in de nieuwste 50 kwam: elk gezicht met kenmerken dat niet met de
 *   hand is aangewezen en geen "geen lid" heeft, en op zo'n referentie lijkt
 *   (de vector-index, in `lookalikes`). Ook een gezicht van een ander lid,
 *   want het indelen gaat per foto (§A1.1);
 * - wat uit de nieuwste 50 ging: de foto's waar het lid automatisch op staat.
 *   Een vervallen referentie kan alleen een gezicht veranderen dat hij won.
 * De vergelijking is met de referenties die de vorige beoordeling verwerkte
 * (`faceJobs.refs`); zonder vorige beoordeling telt alles. Zo neemt één
 * beoordeling alle wijzigingen mee die er sinds de vorige bij kwamen.
 *
 * Met `rescan` (een nieuwe toewijzing met de hand) ook een ronde langs de
 * service, hooguit één per 24 uur voor alle leden samen (besluit 15). Valt
 * hij binnen 24 uur na het begin van de vorige ronde, dan wacht de ronde tot
 * `slot`; rondes op hetzelfde `slot` horen samen. De uitgestelde aanroep
 * doet alleen de ronde.
 */
export const reassessUser = internalMutation({
  args: {
    userId: v.id("users"),
    rescan: v.boolean(),
    except: v.optional(v.id("photos")),
    slot: v.optional(v.number()),
  },
  returns: v.null(),
  handler: async (ctx, { userId, rescan, except, slot }) => {
    if (rescan) await roundFor(ctx, userId, except, slot);
    if (slot !== undefined) return null;
    // Zonder toestemming heeft het lid geen referenties en geen gezichten meer (FC1).
    if (!(await hasConsent(ctx, userId))) return null;
    const window = (await referenceFaces(ctx, userId)).map(referenceEntry);
    const row = await jobsOf(ctx, userId);
    const prev = row?.refs;
    const added = prev ? window.filter((r) => !prev.includes(r)) : window;
    const lost = prev ? prev.some((r) => !window.includes(r)) : true;
    if (added.length === 0 && !lost) return null;
    const seq = (row?.seq ?? 0) + 1;
    await setJobs(ctx, userId, row, { seq });
    const snapshot = { seq, refs: window };
    if (added.length > 0) {
      await ctx.scheduler.runAfter(0, internal.faces.lookalikes, {
        userId,
        added: added.map((r) => faceOfEntry(r) as Id<"faces">),
        lost,
        snapshot,
        ...(except ? { except } : {}),
      });
    } else {
      await reassessStep(ctx, { userId, photoIds: [], auto: AUTO_FROM_START, snapshot, ...(except ? { except } : {}) });
    }
    return null;
  },
});

/** Besluit 15: de ronde nu, of uitgesteld tot 24 uur na het begin van de vorige (hooguit één per lid, N1). */
async function roundFor(
  ctx: MutationCtx,
  userId: Id<"users">,
  except: Id<"photos"> | undefined,
  slot: number | undefined,
): Promise<void> {
  const now = Date.now();
  const lastRound = await lastRoundStart(ctx);
  const allowed =
    lastRound === undefined || now - lastRound >= ROUND_GAP_MS || (slot !== undefined && lastRound >= slot);
  if (allowed) {
    await ctx.scheduler.runAfter(0, internal.faces.markRound, { userId, round: now });
    return;
  }
  // De ronde zelf na de 24 uur (hij gaat niet verloren); hooguit één uitgestelde per lid (heraudit N1).
  const row = await jobsOf(ctx, userId);
  if (row && (await isPending(ctx, row.roundJob))) return;
  const next = lastRound + ROUND_GAP_MS;
  const jobId = await ctx.scheduler.runAt(next, internal.faces.reassessUser, {
    userId,
    rescan: true,
    ...(except ? { except } : {}),
    slot: next,
  });
  await setJobs(ctx, userId, row, { roundJob: jobId });
}

/** WP56: zoveel gezichten per keer bij de ronde en bij de automatische gezichten van een lid. */
const ROUND_PAGE = 200;
const AUTO_PAGE = 100;
/** Na zoveel foto's kijkt een stap naar zijn budget. */
const CHECK_PHOTOS = 10;
/** Het begin van de automatische gezichten van een lid (een cursor op `_creationTime`). */
const AUTO_FROM_START = -1;

/**
 * WP56: een geplande stap leest hooguit dit. Ruim onder de grenzen van Convex
 * en onder 8.000 documenten per aanroep (§A4.3), met ruimte voor het laatste
 * stuk werk en de groepjes.
 */
const WORK: { databaseQueries: number; documentsRead: number; bytesRead: number } = {
  databaseQueries: 2400,
  documentsRead: 5500,
  bytesRead: 5 * 1024 * 1024,
};

/**
 * Besluit 15, de ronde (WP56 §A2.5): de foto's met een gezicht zonder
 * kenmerken, zonder lid en zonder "geen lid" (`faces.by_service`), in een
 * groep van het lid met de schakelaar aan en al eens verwerkt, gaan opnieuw
 * door de service. Hij leest alleen zulke gezichten, niet elke foto van de
 * groepen; in stappen met een cursor.
 */
export const markRound = internalMutation({
  args: { userId: v.id("users"), round: v.number(), after: v.optional(v.number()) },
  returns: v.null(),
  handler: async (ctx, { userId, round, after }) => {
    const groups = new Set<Id<"groups">>();
    for (const m of await ctx.db
      .query("memberships")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect()) {
      if ((await ctx.db.get(m.groupId))?.faceRecognition === true) groups.add(m.groupId);
    }
    if (groups.size === 0) return null;
    const budget = new Budget(ctx, WORK);
    const seen = new Set<Id<"photos">>();
    let cursor = after ?? AUTO_FROM_START;
    let recorded = false;
    for (;;) {
      const page = await ctx.db
        .query("faces")
        .withIndex("by_service", (q) =>
          q.eq("hasEmbedding", undefined).eq("userId", undefined).eq("notMember", undefined).gt("_creationTime", cursor),
        )
        .take(ROUND_PAGE);
      if (page.length === 0) return null;
      for (const f of page) {
        cursor = f._creationTime;
        if (seen.has(f.photoId)) continue;
        seen.add(f.photoId);
        if (!(await groupsOfPhoto(ctx, f.photoId)).some((g) => groups.has(g))) continue;
        const scan = await ctx.db
          .query("faceScans")
          .withIndex("by_photo", (q) => q.eq("photoId", f.photoId))
          .first();
        if (scan?.firstResultAt === undefined) continue;
        if (!scan.todo || !scan.again) await ctx.db.patch(scan._id, { todo: true, again: true });
        if (!recorded) {
          await recordRound(ctx, round);
          recorded = true;
        }
      }
      if (await budget.now()) {
        await ctx.scheduler.runAfter(0, internal.faces.markRound, { userId, round, after: cursor });
        return null;
      }
    }
  },
});

const snapshotArg = v.object({ seq: v.number(), refs: v.array(v.string()) });

const reassessArgs = {
  /** Het lid wiens referenties veranderden. */
  userId: v.id("users"),
  /** De foto's die nog opnieuw moeten. */
  photoIds: v.array(v.id("photos")),
  /** Daarna de foto's waar het lid automatisch op staat, na deze `_creationTime`; weg: niet (meer). */
  auto: v.optional(v.number()),
  except: v.optional(v.id("photos")),
  /** Wijzigingen in de referenties die dit werk zelf gaf (een oordeel dat volgde). */
  changes: v.optional(v.array(referenceChangeArg)),
  /** De groepjes die de vorige stap niet meer herberekende. */
  touch: v.optional(v.array(v.string())),
  /**
   * De referenties waar deze beoordeling van uitgaat, met zijn volgnummer. Gaat
   * mee naar elke stap; pas de laatste legt ze vast (§A10 N1).
   */
  snapshot: v.optional(snapshotArg),
};
const reassessArgsValidator = v.object(reassessArgs);

/**
 * WP56 §A2.1–A2.3: één stap van de beoordeling na een andere referentie. Elke
 * foto helemaal opnieuw (`classify`), maar zonder `touchPhoto`: alleen de
 * gezichten veranderen, en de groepjes van die gezichten één keer per stap.
 * Stopt op zijn budget en gaat verder in een volgende stap; de laatste legt
 * de referenties vast waar de beoordeling van uitging (§A10 N1: faalt een
 * stap, dan ziet de volgende beoordeling van het lid het hele verschil nog) en
 * plant de beoordeling voor de referenties die daarbij veranderden.
 */
async function reassessStep(ctx: MutationCtx, a: Infer<typeof reassessArgsValidator>): Promise<void> {
  const budget = new Budget(ctx, WORK);
  const cache = newCache();
  const touched = new Set<string>(a.touch ?? []);
  const changes: ReferenceChanges = new Map();
  for (const c of a.changes ?? []) changes.set(c.userId, c.kind);
  const seen = new Set<Id<"photos">>(a.except ? [a.except] : []);
  let count = 0;
  const full = async (): Promise<boolean> => ++count % CHECK_PHOTOS === 0 && (await budget.now());
  const one = async (photoId: Id<"photos">): Promise<void> => {
    if (seen.has(photoId)) return;
    seen.add(photoId);
    const scan = await ctx.db
      .query("faceScans")
      .withIndex("by_photo", (q) => q.eq("photoId", photoId))
      .first();
    if (scan?.firstResultAt === undefined) return;
    const before = referencesOn(await facesOfPhoto(ctx, photoId));
    const after = await classify(ctx, photoId, "reassess", [], cache, touched);
    referenceChanges(before, after, changes);
  };

  let stopped = a.touch !== undefined && a.touch.length > 0 && (await budget.now());
  let i = 0;
  while (!stopped && i < a.photoIds.length) {
    await one(a.photoIds[i++]!);
    if (i < a.photoIds.length && (await full())) stopped = true;
  }
  let auto = a.auto;
  while (!stopped && auto !== undefined) {
    const after = auto;
    const page = await ctx.db
      .query("faces")
      .withIndex("by_user_how", (q) => q.eq("userId", a.userId).eq("how", "auto").gt("_creationTime", after))
      .take(AUTO_PAGE);
    if (page.length === 0) {
      auto = undefined;
      break;
    }
    for (const f of page) {
      auto = f._creationTime;
      await one(f.photoId);
      if (await full()) {
        stopped = true;
        break;
      }
    }
  }
  // De groepjes van de gezichten die veranderden, één keer (WP53); wat niet meer past, in de volgende stap.
  const rest = touched.size > 0 && !(await budget.now()) ? await touchWithin(ctx, [...touched], budget) : [...touched];
  const photoIds = a.photoIds.slice(i);
  if (photoIds.length > 0 || auto !== undefined || rest.length > 0) {
    await ctx.scheduler.runAfter(0, internal.faces.reassessSome, {
      userId: a.userId,
      photoIds,
      ...(auto !== undefined ? { auto } : {}),
      ...(a.except ? { except: a.except } : {}),
      ...(changes.size > 0 ? { changes: [...changes].map(([userId, kind]) => ({ userId, kind })) } : {}),
      ...(rest.length > 0 ? { touch: rest } : {}),
      ...(a.snapshot ? { snapshot: a.snapshot } : {}),
    });
    return;
  }
  if (a.snapshot) {
    // Een latere beoordeling die al klaar is, wint (het volgnummer).
    const row = await jobsOf(ctx, a.userId);
    if (row && (row.refsSeq ?? 0) < a.snapshot.seq) {
      await ctx.db.patch(row._id, { refs: a.snapshot.refs, refsSeq: a.snapshot.seq });
    }
  }
  await scheduleReferenceChanges(ctx, changes, undefined);
}

export const reassessSome = internalMutation({
  args: reassessArgs,
  returns: v.null(),
  handler: async (ctx, args) => {
    await reassessStep(ctx, args);
    return null;
  },
});

/** WP56 §A2.1: zoveel treffers geeft de vector-index hooguit per zoekvraag. */
const SEARCH_LIMIT = 256;
/** De vector-index is een voorselectie: wat net onder de drempel valt, telt mee; `classify` rekent zelf na. */
const SEARCH_MARGIN = 0.05;
/** Zoveel treffers zoekt één query op. */
const RESOLVE_BATCH = 500;
/** Zoveel gezichten leest één stap van het doorzoeken (zonder vector-index). */
const SCAN_PAGE = 400;

/** De kenmerken van deze referenties (voor het zoeken in `lookalikes`; verlaten de backend niet). */
export const referenceVectors = internalQuery({
  args: { faceIds: v.array(v.id("faces")) },
  returns: v.array(v.array(v.float64())),
  handler: async (ctx, { faceIds }) => {
    const out: number[][] = [];
    for (const id of faceIds) {
      const e = await embeddingOf(ctx, id);
      if (e) out.push(e.embedding);
    }
    return out;
  },
});

/**
 * WP56 §A1.1: een gezicht waarvan een andere referentie van `userId` de
 * uitkomst kan veranderen: met kenmerken, niet met de hand aangewezen, zonder
 * "geen lid". Een gezicht dat al automatisch van hem is, blijft van hem bij
 * een referentie erbij (het wordt alleen een hogere score).
 */
function mayFollow(f: Doc<"faces">, userId: Id<"users">): boolean {
  return f.hasEmbedding === true && f.notMember !== true && !isManual(f.how) && !(f.how === "auto" && f.userId === userId);
}

/** De foto's van de treffers die `mayFollow` zijn. */
export const lookalikePhotos = internalQuery({
  args: { userId: v.id("users"), ids: v.array(v.id("faceEmbeddings")) },
  returns: v.array(v.id("photos")),
  handler: async (ctx, { userId, ids }) => {
    const out = new Set<Id<"photos">>();
    for (const id of ids) {
      const e = await ctx.db.get(id);
      const f = e ? await ctx.db.get(e.faceId) : null;
      if (f && mayFollow(f, userId)) out.add(f.photoId);
    }
    return [...out];
  },
});

/**
 * WP56 §A2.1, volledig boven de 256: zat een zoekvraag vol, dan loopt dit de
 * gezichten zelf langs, in stappen: `auto` de automatische gezichten van
 * andere leden (`faces.by_how`), `open` de gezichten in een groepje
 * (`faces.by_cluster`). Een foto telt als een gezicht `mayFollow` is en op
 * een van de referenties lijkt.
 */
export const scanLookalikes = internalQuery({
  args: {
    userId: v.id("users"),
    faceIds: v.array(v.id("faces")),
    source: v.union(v.literal("open"), v.literal("auto")),
    cursor: v.union(v.string(), v.null()),
  },
  returns: v.object({ photoIds: v.array(v.id("photos")), next: v.union(v.string(), v.null()) }),
  handler: async (ctx, { userId, faceIds, source, cursor }) => {
    const vectors: number[][] = [];
    for (const id of faceIds) {
      const e = await embeddingOf(ctx, id);
      if (e) vectors.push(e.embedding);
    }
    const query =
      source === "auto"
        ? ctx.db.query("faces").withIndex("by_how", (q) => q.eq("how", "auto"))
        : ctx.db.query("faces").withIndex("by_cluster", (q) => q.gt("cluster", ""));
    const res = await query.paginate({ numItems: SCAN_PAGE, cursor });
    const out = new Set<Id<"photos">>();
    for (const f of res.page) {
      if (out.has(f.photoId) || !mayFollow(f, userId)) continue;
      const e = await embeddingOf(ctx, f._id);
      if (e && vectors.some((r) => cosine(e.embedding, r) >= THRESHOLD)) out.add(f.photoId);
    }
    return { photoIds: [...out], next: res.isDone ? null : res.continueCursor };
  },
});

/**
 * WP56 §A2.1: zoekt de foto's bij de referenties die in de nieuwste 50 van
 * een lid kwamen (alleen een action kan de vector-index gebruiken), en doet
 * dan de eerste stap van de beoordeling (`reassessSome`).
 *
 * Volledig, ook boven de 256 treffers per zoekvraag: zonder filter zoekt hij
 * alle gezichten met kenmerken. Zat geen enkele zoekvraag vol (de laatste
 * treffer onder de drempel), dan heeft hij alles. Anders (een lid met veel
 * eigen gezichten) zoekt hij de open gezichten apart, en de automatische
 * gezichten van anderen loopt hij zelf langs (`scanLookalikes`); zat ook de
 * zoekvraag naar open gezichten vol, dan ook die.
 */
export const lookalikes = internalAction({
  args: {
    userId: v.id("users"),
    added: v.array(v.id("faces")),
    lost: v.boolean(),
    snapshot: snapshotArg,
    except: v.optional(v.id("photos")),
  },
  returns: v.null(),
  handler: async (ctx, { userId, added, lost, snapshot, except }): Promise<null> => {
    const vectors: number[][] = await ctx.runQuery(internal.faces.referenceVectors, { faceIds: added });
    const hits = new Set<Id<"faceEmbeddings">>();
    const search = async (vector: number[], open: boolean): Promise<boolean> => {
      const res = await ctx.vectorSearch("faceEmbeddings", "by_open_embedding", {
        vector,
        limit: SEARCH_LIMIT,
        ...(open ? { filter: (q) => q.eq("open", true) } : {}),
      });
      for (const hit of res) if (hit._score >= THRESHOLD - SEARCH_MARGIN) hits.add(hit._id);
      return res.length >= SEARCH_LIMIT && res[res.length - 1]!._score >= THRESHOLD - SEARCH_MARGIN;
    };
    let crowded = false;
    for (const vector of vectors) if (await search(vector, false)) crowded = true;
    const scans: ("open" | "auto")[] = [];
    if (crowded) {
      scans.push("auto");
      let openCrowded = false;
      for (const vector of vectors) if (await search(vector, true)) openCrowded = true;
      if (openCrowded) scans.push("open");
    }
    const photos = new Set<Id<"photos">>();
    const ids = [...hits];
    for (let i = 0; i < ids.length; i += RESOLVE_BATCH) {
      const found: Id<"photos">[] = await ctx.runQuery(internal.faces.lookalikePhotos, {
        userId,
        ids: ids.slice(i, i + RESOLVE_BATCH),
      });
      for (const p of found) photos.add(p);
    }
    for (const source of scans) {
      let cursor: string | null = null;
      for (let step = 0; ; step++) {
        if (step >= MAX_STEPS) throw new Error("faces/lookalikes: doorzoeken stopt niet");
        const res: { photoIds: Id<"photos">[]; next: string | null } = await ctx.runQuery(
          internal.faces.scanLookalikes,
          { userId, faceIds: added, source, cursor },
        );
        for (const p of res.photoIds) photos.add(p);
        if (res.next === null) break;
        cursor = res.next;
      }
    }
    await ctx.runMutation(internal.faces.reassessSome, {
      userId,
      photoIds: [...photos],
      ...(lost ? { auto: AUTO_FROM_START } : {}),
      snapshot,
      ...(except ? { except } : {}),
    });
    return null;
  },
});

/**
 * Besluit 20, FG2: de schakelaar ging aan. Foto's van de groep die de service
 * nooit had, gaan open voor de eerste verwerking; de rest wordt in Convex
 * opnieuw beoordeeld, en foto's met gezichten zonder kenmerken krijgen een
 * ronde met de poort van besluit 15 (hooguit één per 24 uur, samen met de rest).
 */
export const switchedOn = internalMutation({
  args: { groupId: v.id("groups"), slot: v.optional(v.number()) },
  returns: v.null(),
  handler: async (ctx, { groupId, slot }) => {
    if ((await ctx.db.get(groupId))?.faceRecognition !== true) return null;
    const photoIds = [...new Set(await photosInGroup(ctx, groupId))];
    if (slot === undefined) {
      for (const photoId of photoIds) {
        const scan = await ctx.db
          .query("faceScans")
          .withIndex("by_photo", (q) => q.eq("photoId", photoId))
          .first();
        if (scan && scan.firstResultAt === undefined && !scan.todo) await ctx.db.patch(scan._id, { todo: true });
      }
    }
    const now = Date.now();
    const lastRound = await lastRoundStart(ctx);
    const allowed =
      lastRound === undefined || now - lastRound >= ROUND_GAP_MS || (slot !== undefined && lastRound >= slot);
    if (allowed) {
      await scheduleReassess(ctx, photoIds, true, now);
      return null;
    }
    if (slot === undefined) await scheduleReassess(ctx, photoIds, false);
    // Hooguit één uitgestelde switchedOn per groep (fix-cyclus 6). Zeldzaam
    // pad (binnen 24 uur na een ronde), dus de geplande functies doorzoeken mag.
    const jobs = await ctx.db.system.query("_scheduled_functions").collect();
    const already = jobs.some(
      (j) =>
        j.state.kind === "pending" &&
        j.name.endsWith("switchedOn") &&
        j.scheduledTime > now &&
        JSON.stringify(j.args).includes(groupId),
    );
    if (already) return null;
    const next = lastRound + ROUND_GAP_MS;
    await ctx.scheduler.runAt(next, internal.faces.switchedOn, { groupId, slot: next });
    return null;
  },
});

/** Een nieuw lid met toestemming: de foto's van de groep, in Convex (besluit 15). */
export const reassessGroup = internalMutation({
  args: { groupId: v.id("groups") },
  returns: v.null(),
  handler: async (ctx, { groupId }) => {
    await scheduleReassess(ctx, [...new Set(await photosInGroup(ctx, groupId))], false);
    return null;
  },
});

/**
 * FC1 in stappen: wat niet in de eerste transactie paste. Daarna gaat de
 * rij met `wiping` weg, en kan het lid weer aanzetten (A-keuze 17).
 */
export const wipeUser = internalMutation({
  args: { userId: v.id("users") },
  returns: v.null(),
  handler: async (ctx, { userId }) => {
    await wipeStep(ctx, userId);
    return null;
  },
});

async function wipeStep(ctx: MutationCtx, userId: Id<"users">): Promise<void> {
  if (await wipeFacesOfUser(ctx, userId, WIPE_BATCH)) {
    await ctx.scheduler.runAfter(0, internal.faces.wipeUser, { userId });
    return;
  }
  const rows = await ctx.db
    .query("faceConsents")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .collect();
  for (const r of rows) await ctx.db.delete(r._id);
}

// --- toestemming (A8) -------------------------------------------------------------

export const myConsent = query({
  args: {},
  returns: v.boolean(),
  handler: async (ctx) => {
    const user = await requireCurrentUser(ctx);
    return await hasConsent(ctx, user._id);
  },
});

/**
 * Alleen voor de caller zelf (invariant 15). Uit: de toestemming, alle
 * beslissingen over hem en de koppeling en kenmerken van zijn gezichten gaan
 * meteen weg (FC1); wat niet in deze transactie past, direct daarna. Tot dat
 * klaar is, staat de rij op `wiping` en weigert aanzetten met CONSENT_WIPING
 * (A-keuze 17): zo komt er van vóór het uitzetten niets terug.
 */
export const setConsent = mutation({
  args: { on: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { on }) => {
    const user = await requireCurrentUser(ctx);
    const row = await ctx.db
      .query("faceConsents")
      .withIndex("by_user", (q) => q.eq("userId", user._id))
      .first();
    if (on) {
      if (row?.wiping) throw new ConvexError({ code: "CONSENT_WIPING" });
      if (!row) await ctx.db.insert("faceConsents", { userId: user._id, since: Date.now() });
      return null;
    }
    const now = Date.now();
    if (row && !row.wiping) await ctx.db.patch(row._id, { wiping: true, wipingSince: now });
    else if (!row) await ctx.db.insert("faceConsents", { userId: user._id, since: now, wiping: true, wipingSince: now });
    await wipeStep(ctx, user._id);
    return null;
  },
});

// --- toestemming voor de huidige leden van een groep (WP52) ---------------------------

const SOURCE_MAX_LENGTH = 500;
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

/**
 * WP52 §A1: zet voor elk huidig lid van de groep de toestemming aan, na
 * akkoord buiten de app. Intern, dus alleen met deploy-rechten
 * (`npx convex run`). Een lid dat al toestemming heeft, blijft precies zoals
 * hij is; een lid bij wie het wissen loopt (A-keuze 17 van WP43) of waarvan
 * het account wordt verwijderd, slaat hij over. Een open uitnodiging telt niet
 * (geen lidmaatschap). Alleen de rij, zoals `setConsent`: geen planning.
 * Geeft alleen tellingen terug.
 */
export const grantConsentForGroup = internalMutation({
  args: { groupId: v.id("groups"), source: v.string() },
  returns: v.object({
    granted: v.number(),
    already: v.number(),
    skippedWiping: v.number(),
    skippedDeleting: v.number(),
  }),
  handler: async (ctx, { groupId, source }) => {
    if (!(await ctx.db.get(groupId))) throw new ConvexError({ code: "GROUP_NOT_FOUND" });
    const text = source.trim();
    if (text.length === 0 || text.length > SOURCE_MAX_LENGTH || CONTROL_CHARS.test(text)) {
      throw new ConvexError({ code: "SOURCE_INVALID" });
    }
    const counts = { granted: 0, already: 0, skippedWiping: 0, skippedDeleting: 0 };
    const at = Date.now();
    const members = await ctx.db
      .query("memberships")
      .withIndex("by_group", (q) => q.eq("groupId", groupId))
      .collect();
    for (const m of members) {
      const user = await ctx.db.get(m.userId);
      if (!user || user.deletion) {
        counts.skippedDeleting++;
        continue;
      }
      const row = await ctx.db
        .query("faceConsents")
        .withIndex("by_user", (q) => q.eq("userId", m.userId))
        .first();
      if (row?.wiping) counts.skippedWiping++;
      else if (row) counts.already++;
      else {
        await ctx.db.insert("faceConsents", {
          userId: m.userId,
          since: at,
          source: { kind: "founder", text, at },
        });
        counts.granted++;
      }
    }
    return counts;
  },
});

// --- met de hand (A8) ----------------------------------------------------------------

/**
 * Wie mag beslissen over `userId` op deze foto: het lid zelf (toegang en
 * toestemming), of de oprichter van een groep waarin de foto in een album
 * staat, over een lid van die groep met toestemming. Elk ander geval:
 * NOT_MEMBER (invariant 15); de caller zonder toestemming: NO_CONSENT.
 */
async function requireDecider(
  ctx: MutationCtx,
  photoId: Id<"photos">,
  userId: Id<"users">,
): Promise<{ by: "member" | "founder"; photo: Doc<"photos">; groupId?: Id<"groups"> }> {
  const caller = await requireCurrentUser(ctx);
  const photo = await ctx.db.get(photoId);
  if (!photo) throw new ConvexError(NOT_MEMBER);
  if (userId === caller._id) {
    // Besluit 20: alleen op een foto in een groep met de schakelaar aan waar hij lid van is.
    if (!(await seesFacesOn(ctx, caller._id, photoId))) throw new ConvexError(NOT_MEMBER);
    if (!(await hasConsent(ctx, caller._id))) throw new ConvexError({ code: "NO_CONSENT" });
    return { by: "member", photo };
  }
  for (const groupId of await activeGroupsOfPhoto(ctx, photoId)) {
    const group = await ctx.db.get(groupId);
    if (!group || group.createdBy !== caller._id) continue;
    if (!(await getMembership(ctx, caller._id, groupId))) continue;
    if (!(await getMembership(ctx, userId, groupId))) continue;
    if (!(await hasConsent(ctx, userId))) continue;
    return { by: "founder", photo, groupId };
  }
  throw new ConvexError(NOT_MEMBER);
}

/** Schrijft de beslissing van (foto, lid, door); een oprichter vervangt die van een andere oprichter. */
async function writeDecision(
  ctx: MutationCtx,
  photoId: Id<"photos">,
  userId: Id<"users">,
  by: "member" | "founder",
  on: boolean,
  box: Box | undefined,
  extra: { scope?: string } = {},
): Promise<void> {
  const { member, founder } = await decisionOf(ctx, photoId, userId);
  const existing = by === "member" ? member : founder;
  const doc = {
    photoId,
    userId,
    on,
    by,
    at: Date.now(),
    ...(box ? { box } : {}),
    ...(by === "founder" && extra.scope ? { scope: extra.scope } : {}),
  };
  if (existing) await ctx.db.replace(existing._id, doc);
  else await ctx.db.insert("photoPeople", doc);
}

async function decide(
  ctx: MutationCtx,
  photoId: Id<"photos">,
  userId: Id<"users">,
  on: boolean,
  faceId: Id<"faces"> | undefined,
): Promise<void> {
  const { by, groupId } = await requireDecider(ctx, photoId, userId);
  let face: Doc<"faces"> | null = null;
  if (faceId !== undefined) {
    face = await ctx.db.get(faceId);
    if (!face || face.photoId !== photoId) throw new ConvexError(NOT_MEMBER);
    // Besluit 16b en 18 (en 12): een gezicht dat nu bij een ander lid hoort,
    // automatisch of met de hand, claimt niemand. Eerst zegt dat lid "dit ben
    // ik niet", of haalt de oprichter een automatische toewijzing weg.
    // Besluit 19: dat verraadt alleen "dit gezicht is van iemand".
    if (face.userId !== undefined && face.userId !== userId) {
      throw new ConvexError({ code: "MEMBER_DECIDED" });
    }
  }
  if (by === "founder" && (await decisionOf(ctx, photoId, userId)).member) {
    throw new ConvexError({ code: "MEMBER_DECIDED" });
  }
  await writeDecision(ctx, photoId, userId, by, on, face?.box, groupId ? { scope: groupId } : {});
  // Het aangewezen gezicht heeft geen kenmerken meer (termijn voorbij, "geen
  // lid", eerder lid kwijt): de foto gaat opnieuw door de service, zodat het
  // een referentie wordt (besluit 11).
  if (face && face.hasEmbedding !== true) await markForService(ctx, photoId);

  // WP56 §A3: hier alleen wat de app meteen moet zien. Het indelen van de
  // foto (met de referenties van alle leden) volgt gepland, in
  // `classifyPhotos`; daarna de beoordeling van de referenties (`reassessUser`).
  const faces = (await facesOfPhoto(ctx, photoId)).sort((a, b) => a._creationTime - b._creationTime);
  const touched = new Set<string>();
  let lost = false;
  let marked = false;
  for (const f of faces) {
    if (f._id === face?._id || f.userId !== userId) continue;
    // "Staat erop" zonder gezicht: welk gezicht van hem is, beslist het indelen.
    if (on && face === null) continue;
    // Een ander gezicht, of "staat er niet op": het lid gaat meteen van dit
    // gezicht af, zodat een ander het kan claimen (besluit 18). De kenmerken
    // blijven tot het indelen beslist of een ander lid het krijgt; het telt
    // tot dan niet als open groepje.
    if (f.ref === true && f.hasEmbedding === true && isManual(f.how)) lost = true;
    await ctx.db.patch(f._id, {
      userId: undefined,
      how: undefined,
      ref: undefined,
      refScope: undefined,
      refPending: undefined,
      recheck: Date.now(),
    });
    marked = true;
  }
  if (face) {
    // Meteen van het lid, uit zijn groepje. Opnieuw aanwijzen = opnieuw
    // beoordelen (ook een aanwijzing van vóór het oordeel, R4): het oordeel
    // van besluit 16 volgt ("oordeel volgt", zoals bij assignCluster).
    await ctx.db.patch(face._id, {
      userId,
      how: by,
      refPending: true,
      notMember: undefined,
      neverRef: face.notMember === true || face.neverRef === true ? true : undefined,
      cluster: undefined,
      expiresAt: undefined,
      open: undefined,
    });
    if (face.open === true) {
      const e = await embeddingOf(ctx, face._id);
      if (e?.open) await ctx.db.patch(e._id, { open: undefined });
    }
    if (face.cluster !== undefined) touched.add(face.cluster);
    marked = true;
  } else if (on && !marked && faces.length > 0) {
    // "Staat erop": hij kan nu automatisch een gezicht krijgen, of een
    // aanwijzing met een plek vervalt.
    await ctx.db.patch(faces[0]!._id, { recheck: Date.now() });
    marked = true;
  }
  // Zonder gezicht van hem en "staat er niet op": het indelen verandert niets
  // (hij won hier geen gezicht), dus niets te plannen.
  await touchClusters(ctx, touched);
  if (lost) await scheduleReferenceChanges(ctx, new Map([[userId, "lost" as const]]), undefined);
  if (marked) await scheduleChain(ctx, userId, photoId);
}

/**
 * Plant het indelen na een toewijzing (`classifyPhotos`), tenzij er voor dit
 * lid al een stap klaarstaat: die neemt de nieuwe markeringen mee (hij leest
 * ze pas bij het lopen).
 */
async function scheduleChain(ctx: MutationCtx, owner: Id<"users">, first?: Id<"photos">): Promise<void> {
  const row = await jobsOf(ctx, owner);
  if (row && (await isPending(ctx, row.chainJob))) return;
  const jobId = await ctx.scheduler.runAfter(0, internal.faces.classifyPhotos, { owner, ...(first ? { first } : {}) });
  await setJobs(ctx, owner, row, { chainJob: jobId });
}

/** "Staat erop"; met `faceId`: dit gezicht is dat lid (A8). Haalt "geen lid" weg. */
export const assign = mutation({
  args: { photoId: v.id("photos"), userId: v.id("users"), faceId: v.optional(v.id("faces")) },
  returns: v.null(),
  handler: async (ctx, { photoId, userId, faceId }) => {
    await decide(ctx, photoId, userId, true, faceId);
    return null;
  },
});

/** "Staat er niet op": het lid gaat van de hele foto af, ook van een gezicht (A8). */
export const unassign = mutation({
  args: { photoId: v.id("photos"), userId: v.id("users") },
  returns: v.null(),
  handler: async (ctx, { photoId, userId }) => {
    await decide(ctx, photoId, userId, false, undefined);
    return null;
  },
});

// --- lezen (A8, A16) ------------------------------------------------------------------

/**
 * Het lid van een gezicht zoals het nu geldt, zonder te letten op wie het
 * leest: met toestemming, en automatisch alleen zolang de foto in een groep
 * van het lid staat (besluit 13).
 */
async function currentUserOfFace(
  ctx: QueryCtx,
  face: Doc<"faces">,
  decisions: Map<Id<"users">, Doc<"photoPeople">>,
): Promise<Id<"users"> | null> {
  const userId = face.userId;
  if (userId === undefined) return null;
  if (!(await hasConsent(ctx, userId))) return null;
  if (decisions.get(userId)?.on === false) return null;
  if (isManual(face.how)) return userId;
  return (await inCircle(ctx, userId, face.photoId)) ? userId : null;
}

/** Wie er nu op de foto staat (A4), per gezicht en als lijst. */
async function peopleOf(
  ctx: QueryCtx,
  photoId: Id<"photos">,
): Promise<{
  faces: { face: Doc<"faces">; userId: Id<"users"> | null }[];
  people: Map<Id<"users">, { how: How; score?: number }>;
}> {
  const decisions = await decisionsOf(ctx, photoId);
  const people = new Map<Id<"users">, { how: How; score?: number }>();
  for (const [userId, d] of decisions) {
    if (d.on && (await hasConsent(ctx, userId))) people.set(userId, { how: d.by });
  }
  const faces: { face: Doc<"faces">; userId: Id<"users"> | null }[] = [];
  for (const face of (await facesOfPhoto(ctx, photoId)).sort((a, b) => a._creationTime - b._creationTime)) {
    const userId = await currentUserOfFace(ctx, face, decisions);
    faces.push({ face, userId });
    if (userId !== null) {
      const known = people.get(userId);
      people.set(userId, { how: known?.how ?? face.how ?? "auto", score: face.score });
    }
  }
  return { faces, people };
}

const personView = v.object({ _id: v.id("users"), name: v.optional(v.string()) });

async function personOf(ctx: QueryCtx, userId: Id<"users">): Promise<Infer<typeof personView> | null> {
  const user = await ctx.db.get(userId);
  if (!user) return null;
  return user.name !== undefined ? { _id: user._id, name: user.name } : { _id: user._id };
}

export const onPhoto = query({
  args: { photoId: v.id("photos") },
  returns: v.object({
    scanned: v.boolean(),
    faces: v.array(v.object({ _id: v.id("faces"), box: boxValidator, userId: v.union(v.id("users"), v.null()) })),
    people: v.array(personView),
  }),
  handler: async (ctx, { photoId }) => {
    const caller = await requireCurrentUser(ctx);
    const photo = await ctx.db.get(photoId);
    if (!photo || !(await canAccessPhoto(ctx, caller._id, photo))) throw new ConvexError(NOT_MEMBER);
    // Besluit 20, A-keuze 21: niets, tenzij de foto in een groep met de
    // schakelaar aan staat waar de caller zelf lid van is.
    if (!(await seesFacesOn(ctx, caller._id, photoId))) return { scanned: false, faces: [], people: [] };
    const scan = await ctx.db
      .query("faceScans")
      .withIndex("by_photo", (q) => q.eq("photoId", photoId))
      .first();
    const { faces, people } = await peopleOf(ctx, photoId);
    const visible = new Map<Id<"users">, boolean>();
    const sees = async (userId: Id<"users">) => {
      if (!visible.has(userId)) visible.set(userId, await sharesGroup(ctx, caller._id, userId));
      return visible.get(userId)!;
    };
    const facesOut = [];
    for (const { face, userId } of faces) {
      const { x, y, w, h } = face.box;
      facesOut.push({ _id: face._id, box: { x, y, w, h }, userId: userId !== null && (await sees(userId)) ? userId : null });
    }
    const peopleOut = [];
    for (const userId of people.keys()) {
      if (!(await sees(userId))) continue;
      const person = await personOf(ctx, userId);
      if (person) peopleOut.push(person);
    }
    return { scanned: scan?.firstResultAt !== undefined, faces: facesOut, people: peopleOut };
  },
});

/** De foto's waarop het lid nu staat, met hoe (A4); zonder te letten op wie het leest. */
async function photosWith(
  ctx: QueryCtx,
  userId: Id<"users">,
): Promise<{ photo: Doc<"photos">; how: How; score?: number }[]> {
  if (!(await hasConsent(ctx, userId))) return [];
  const ids = new Set<Id<"photos">>();
  for (const d of await ctx.db
    .query("photoPeople")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .collect()) {
    ids.add(d.photoId);
  }
  for (const f of await ctx.db
    .query("faces")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .collect()) {
    ids.add(f.photoId);
  }
  const out: { photo: Doc<"photos">; how: How; score?: number }[] = [];
  for (const photoId of ids) {
    const photo = await ctx.db.get(photoId);
    if (!photo) continue;
    // Besluit 20: een beslissing of toewijzing slaapt zolang de foto in geen
    // groep met de schakelaar aan staat.
    if ((await activeGroupsOfPhoto(ctx, photoId)).length === 0) continue;
    const found = (await peopleOf(ctx, photoId)).people.get(userId);
    if (found) out.push({ photo, ...found });
  }
  return out.sort((a, b) => (b.photo.takenAt ?? b.photo.createdAt) - (a.photo.takenAt ?? a.photo.createdAt));
}

const photoOfItem = v.object({ photo: photoShape, owner: v.union(publicProfile, v.null()) });
type PhotoOfItem = Infer<typeof photoOfItem>;
const photoOfPage = v.object({ page: v.array(photoOfItem), isDone: v.boolean(), continueCursor: v.string() });
type PhotoOfPage = Infer<typeof photoOfPage>;

/** WP56 §A2.4: zoveel foto's hooguit per pagina, ook als de app om meer vraagt. */
const PHOTOS_PAGE_MAX = 100;

/**
 * De plek van een foto in "Foto's van …": de nieuwste eerst (`takenAt`, anders
 * `createdAt`), bij gelijke datum de nieuwste rij eerst, dan het id. Zo is de
 * volgorde vast en overlappen pagina's niet.
 */
type PhotoKey = [number, number, string];

function photoKey(p: Doc<"photos">): PhotoKey {
  return [p.takenAt ?? p.createdAt, p._creationTime, p._id];
}

function comparePhotoKeys(a: PhotoKey, b: PhotoKey): number {
  if (a[0] !== b[0]) return b[0] - a[0];
  if (a[1] !== b[1]) return b[1] - a[1];
  return a[2] < b[2] ? -1 : a[2] > b[2] ? 1 : 0;
}

/** De cursor is de plek van het laatste item (JSON). Leeg of null: het begin. */
function parsePhotoCursor(cursor: string | null): PhotoKey | null {
  if (cursor === null || cursor === "") return null;
  let x: unknown;
  try {
    x = JSON.parse(cursor);
  } catch {
    x = null;
  }
  if (
    Array.isArray(x) &&
    x.length === 3 &&
    typeof x[0] === "number" &&
    Number.isFinite(x[0]) &&
    typeof x[1] === "number" &&
    Number.isFinite(x[1]) &&
    typeof x[2] === "string"
  ) {
    return x as PhotoKey;
  }
  throw new ConvexError({ code: "INVALID_CURSOR" });
}

/**
 * Eén pagina van "Foto's van …" (WP56 §A2.4). Toegang, filter en vorm zoals
 * WP51 §A2: een lid dat de caller niet mag zien, zonder toestemming of
 * onbekend, of een groep van een ander, uit of weg: een lege, afgeronde
 * pagina. De kandidaten zijn de foto's met een beslissing over het lid of een
 * gezicht van het lid (via de indexen); per foto op de pagina kijkt hij of
 * het lid er nu op staat (A4, zoals `peopleOf`). Leest dus de kandidaten en
 * hun foto's (voor de volgorde), en alleen voor de pagina de rest.
 */
async function photosOfPageFor(
  ctx: QueryCtx,
  userId: Id<"users">,
  groupId: Id<"groups"> | undefined,
  numItems: number,
  cursor: string | null,
): Promise<PhotoOfPage> {
  const caller = await requireCurrentUser(ctx);
  const empty: PhotoOfPage = { page: [], isDone: true, continueCursor: cursor ?? "" };
  if (!(await sharesGroup(ctx, caller._id, userId))) return empty;
  // WP51 §A2: met een groep alleen als de vrager er lid van is en de
  // schakelaar aan staat; een groep van een ander, uit of weg: niets (invariant 4).
  if (groupId !== undefined) {
    const group = await ctx.db.get(groupId);
    if (!group || group.faceRecognition !== true || !(await getMembership(ctx, caller._id, groupId))) return empty;
  }
  if (!(await hasConsent(ctx, userId))) return empty;
  const after = parsePhotoCursor(cursor);
  const limit = Number.isFinite(numItems) ? Math.max(1, Math.min(PHOTOS_PAGE_MAX, Math.floor(numItems))) : PHOTOS_PAGE_MAX;

  // De kandidaten: een beslissing over het lid of een gezicht van het lid.
  const own = new Map<Id<"photos">, Doc<"faces">[]>();
  for (const d of await ctx.db
    .query("photoPeople")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .collect()) {
    if (!own.has(d.photoId)) own.set(d.photoId, []);
  }
  for (const f of await ctx.db
    .query("faces")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .collect()) {
    own.set(f.photoId, [...(own.get(f.photoId) ?? []), f]);
  }
  const ordered: { photo: Doc<"photos">; key: PhotoKey }[] = [];
  for (const photoId of own.keys()) {
    const photo = await ctx.db.get(photoId);
    if (!photo) continue;
    const key = photoKey(photo);
    if (after === null || comparePhotoKeys(key, after) > 0) ordered.push({ photo, key });
  }
  ordered.sort((a, b) => comparePhotoKeys(a.key, b.key));

  const cache = newCache();
  const member = new Map<string, boolean>();
  const isMember = async (who: Id<"users">, g: Id<"groups">): Promise<boolean> => {
    const k = `${who}/${g}`;
    if (!member.has(k)) member.set(k, (await getMembership(ctx, who, g)) !== null);
    return member.get(k)!;
  };
  const owners = new Map<Id<"users">, Infer<typeof publicProfile> | null>();
  const ownerOf = async (ownerId: Id<"users">) => {
    if (!owners.has(ownerId)) {
      const u = await ctx.db.get(ownerId);
      owners.set(ownerId, u ? { ...pick(u, publicProfileFields), ...(await avatarFieldsOf(ctx, u)) } : null);
    }
    return owners.get(ownerId)!;
  };

  const page: PhotoOfItem[] = [];
  let last: PhotoKey | null = after;
  let i = 0;
  for (; i < ordered.length && page.length < limit; i++) {
    const { photo, key } = ordered[i]!;
    last = key;
    // Besluit 20: een beslissing of toewijzing slaapt zolang de foto in geen
    // groep met de schakelaar aan staat.
    const active = await activeGroupsCached(ctx, cache, photo._id);
    if (active.length === 0) continue;
    // Staat het lid er nu op (A4): zijn beslissing (het lid zelf vóór een
    // oprichter), anders een gezicht van hem: met de hand, of automatisch in
    // zijn kring (besluit 13).
    const { member: own1, founder } = await decisionOf(ctx, photo._id, userId);
    const decision = own1 ?? founder;
    let on = decision?.on === true;
    if (decision === null) {
      for (const f of own.get(photo._id) ?? []) {
        if (isManual(f.how)) on = true;
        else for (const g of active) if (await isMember(userId, g)) on = true;
        if (on) break;
      }
    }
    if (!on) continue;
    if (groupId !== undefined) {
      if (!(await groupsOfPhoto(ctx, photo._id)).includes(groupId)) continue;
    } else {
      // Besluit 20: alleen foto's in een groep met de schakelaar aan waar de caller lid van is.
      let sees = false;
      for (const g of active) if (await isMember(caller._id, g)) sees = true;
      if (!sees) continue;
    }
    page.push({ photo: await photoView(ctx, photo), owner: await ownerOf(photo.ownerId) });
  }
  return { page, isDone: i >= ordered.length, continueCursor: last ? JSON.stringify(last) : "" };
}

/**
 * WP56 §A2.4: "Foto's van …" gepagineerd, in de vorm van Convex
 * (`paginationOpts`, `{ page, isDone, continueCursor }`), met een eigen
 * cursor. Per item precies de vorm van `photosOf`. Hooguit 100 per pagina.
 */
export const photosOfPage = query({
  args: { userId: v.id("users"), groupId: v.optional(v.id("groups")), paginationOpts: paginationOptsValidator },
  returns: photoOfPage,
  handler: async (ctx, { userId, groupId, paginationOpts }) =>
    await photosOfPageFor(ctx, userId, groupId, paginationOpts.numItems, paginationOpts.cursor),
});

/**
 * De foto's van een lid, nieuwste eerst (A8). Alleen foto's waar de caller nu
 * toegang toe heeft; een lid dat hij niet mag zien, zonder toestemming of
 * onbekend: `[]` (A-keuze 11). WP56 §A2.4: voor app 2.0.4, zonder paginering;
 * precies de eerste pagina van `photosOfPage`, de nieuwste 100.
 */
export const photosOf = query({
  args: { userId: v.id("users"), groupId: v.optional(v.id("groups")) },
  // WP51 §A2: per foto de foto-vorm van het raster en de eigenaar, zoals
  // albums.listPhotos (photoView, publicProfile met de avatar).
  returns: v.array(photoOfItem),
  handler: async (ctx, { userId, groupId }) =>
    (await photosOfPageFor(ctx, userId, groupId, PHOTOS_PAGE_MAX, null)).page,
});

/** De leden van de groep met toestemming (A8); geen lid: NOT_MEMBER. */
export const consentingMembers = query({
  args: { groupId: v.id("groups") },
  returns: v.array(personView),
  handler: async (ctx, { groupId }) => {
    await requireMemberForRead(ctx, groupId);
    const members = await ctx.db
      .query("memberships")
      .withIndex("by_group", (q) => q.eq("groupId", groupId))
      .collect();
    const out: Infer<typeof personView>[] = [];
    for (const m of members) {
      if (!(await hasConsent(ctx, m.userId))) continue;
      const person = await personOf(ctx, m.userId);
      if (person) out.push(person);
    }
    return out;
  },
});

// --- groepjes, alleen de oprichter (besluit 9, 10; A4 Groepjes) -------------------------

/**
 * Het deel van één groepje in de groep (A4 Groepjes 5, heraudit N4): de
 * gezichten van dat groepje via de index, per gezicht of zijn foto in een
 * album van de groep staat. Nooit kenmerken.
 */
async function openFacesInCluster(
  ctx: QueryCtx,
  groupId: Id<"groups">,
  clusterId: string,
): Promise<Doc<"faces">[]> {
  const now = Date.now();
  const rows = await ctx.db
    .query("faces")
    .withIndex("by_cluster", (q) => q.eq("cluster", clusterId))
    .collect();
  const published = new Map<Id<"photos">, boolean>();
  const out: Doc<"faces">[] = [];
  for (const f of rows) {
    if (f.open !== true || f.userId !== undefined || f.notMember === true || f.hasEmbedding !== true) continue;
    if ((f.expiresAt ?? 0) <= now) continue;
    if (!published.has(f.photoId)) {
      published.set(f.photoId, (await groupsOfPhoto(ctx, f.photoId)).includes(groupId));
    }
    if (published.get(f.photoId)) out.push(f);
  }
  return out.sort((a, b) => a._creationTime - b._creationTime);
}

/**
 * WP54 §A1.2, de ronde: de foto's van het deel van één groepje in de groep,
 * met per foto het eerste open gezicht uit het groepje (oudste eerst). Dit
 * zijn precies de foto's die `assignCluster` langsgaat; `clusterMembers` telt
 * ze als `photoCount`.
 */
async function clusterRound(
  ctx: QueryCtx,
  groupId: Id<"groups">,
  clusterId: string,
): Promise<Map<Id<"photos">, Doc<"faces">>> {
  const perPhoto = new Map<Id<"photos">, Doc<"faces">>();
  for (const f of await openFacesInCluster(ctx, groupId, clusterId)) {
    if (!perPhoto.has(f.photoId)) perPhoto.set(f.photoId, f);
  }
  return perPhoto;
}

/**
 * WP54 §A1.2, de overslaanregel (WP43 A-keuze 14): `assignCluster` slaat een
 * foto voor een lid over als het lid zelf over de foto besliste (ook "ik sta
 * er niet op"), of als het lid al op een ander gezicht van de foto staat. Een
 * beslissing van de oprichter telt niet: die overschrijft `assignCluster`.
 * Puur: de aanroeper leest de gezichten en de beslissing zelf.
 */
function skipsInRound(
  userId: Id<"users">,
  face: Doc<"faces">,
  facesOnPhoto: Doc<"faces">[],
  memberDecided: boolean,
): boolean {
  if (memberDecided) return true;
  return facesOnPhoto.some((f) => f.userId === userId && f._id !== face._id);
}

// --- WP53: de samenvatting van de groepjes -------------------------------------------

const summarySample = v.object({
  _id: v.id("faces"),
  photoId: v.id("photos"),
  box: boxValidator,
  exifOrientation: v.number(),
  hasFormats: v.boolean(),
});

/**
 * WP53 §A3: de groepjes van een groep, gepagineerd, grootste eerst
 * (`by_group_count`, aflopend). Per groepje het aantal foto's en hooguit 3
 * voorbeelden. Alleen de oprichter, en met de schakelaar uit een lege
 * pagina. Leest hooguit `numItems` rijen.
 */
export const clusterSummaries = query({
  args: { groupId: v.id("groups"), paginationOpts: paginationOptsValidator },
  returns: v.object({
    page: v.array(v.object({ clusterId: v.string(), photoCount: v.number(), samples: v.array(summarySample) })),
    isDone: v.boolean(),
    continueCursor: v.string(),
  }),
  handler: async (ctx, { groupId, paginationOpts }) => {
    const { group } = await requireFounder(ctx, groupId);
    if (group.faceRecognition !== true) return { page: [], isDone: true, continueCursor: "" };
    const res = await ctx.db
      .query("clusterSummaries")
      .withIndex("by_group_count", (q) => q.eq("groupId", groupId))
      .order("desc")
      .paginate(paginationOpts);
    return {
      page: res.page.map((r) => ({
        clusterId: r.cluster,
        photoCount: r.photoCount,
        samples: r.samples.map((x) => ({
          _id: x.faceId,
          photoId: x.photoId,
          box: { x: x.box.x, y: x.box.y, w: x.box.w, h: x.box.h },
          exifOrientation: x.exifOrientation,
          hasFormats: x.hasFormats,
        })),
      })),
      isDone: res.isDone,
      continueCursor: res.continueCursor,
    };
  },
});

/** WP53 §A1.4: het aantal groepjes van een groep (de rij "Gezichten indelen"). */
export const clusterCount = query({
  args: { groupId: v.id("groups") },
  // Fix-cyclus 1: hooguit 100 rijen gelezen; meer dan 99 is `{ 99, more }` ("99+").
  returns: v.object({ count: v.number(), more: v.boolean() }),
  handler: async (ctx, { groupId }) => {
    const { group } = await requireFounder(ctx, groupId);
    if (group.faceRecognition !== true) return { count: 0, more: false };
    const rows = await ctx.db
      .query("clusterSummaries")
      .withIndex("by_group_count", (q) => q.eq("groupId", groupId))
      .take(COUNT_LIMIT + 1);
    return rows.length > COUNT_LIMIT ? { count: COUNT_LIMIT, more: true } : { count: rows.length, more: false };
  },
});

const COUNT_LIMIT = 99;

const REBUILD_BATCH = 100;
/** WP55: geschatte index-reads per publicatie bij het opbouwen van de sleutels. */
const PER_PUBLICATION = 2;

/**
 * WP53 §A5: herberekent alle samenvattingen van één groep, of (zonder
 * `groupId`) van elke groep, in stappen. Idempotent; haalt rijen weg die er
 * niet horen (ook in een groep met de schakelaar uit).
 */
export const rebuildClusterSummaries = internalMutation({
  args: {
    groupId: v.optional(v.id("groups")),
    clusters: v.optional(v.array(v.string())),
    // WP55 §A6: de sleutels van de groep in stappen; `scan` is de cursor, `found` wat er al is.
    scan: v.optional(v.number()),
    found: v.optional(v.array(v.string())),
  },
  returns: v.null(),
  handler: async (ctx, { groupId, clusters, scan, found }) => {
    if (groupId === undefined) {
      for (const g of await ctx.db.query("groups").collect()) {
        await ctx.scheduler.runAfter(0, internal.faces.rebuildClusterSummaries, { groupId: g._id });
      }
      return null;
    }
    let keys = clusters;
    if (keys === undefined) {
      const budget = new Budget(ctx, FULL);
      const step = await clustersOfGroup(ctx.db, groupId, scan ?? CLUSTERS_FROM_START, () => budget.used(PER_PUBLICATION));
      const all = [...new Set([...(found ?? []), ...step.keys])];
      if (step.next !== null) {
        await ctx.scheduler.runAfter(0, internal.faces.rebuildClusterSummaries, { groupId, scan: step.next, found: all });
        return null;
      }
      keys = all;
    }
    // Hooguit REBUILD_BATCH per stap, en minder als het budget eerder op is (minstens één).
    // Een groepje van P foto's kost ±11 + P reads: na elke samenvatting de echte stand.
    const budget = new Budget(ctx, FULL);
    let done = 0;
    while (done < keys.length && done < REBUILD_BATCH) {
      await writeSummary(ctx, groupId, keys[done]!);
      done++;
      if (done < keys.length && (await budget.now())) break;
    }
    if (keys.length > done) {
      await ctx.scheduler.runAfter(0, internal.faces.rebuildClusterSummaries, {
        groupId,
        clusters: keys.slice(done),
      });
    }
    return null;
  },
});

/** Of de samenvatting van één (groep, groepje) afwijkt van een herberekening (A2, zonder klok). */
async function summaryDiffers(ctx: { db: QueryCtx["db"] }, groupId: Id<"groups">, cluster: string): Promise<boolean> {
  const want = await computeSummary(ctx, groupId, cluster);
  const row = await ctx.db
    .query("clusterSummaries")
    .withIndex("by_group_cluster", (q) => q.eq("groupId", groupId).eq("cluster", cluster))
    .first();
  return !want ? row !== null : !row || !sameSummary(row, want);
}

const CHECKS_KEPT = 14;
const CHECK_STALE_MS = 48 * 60 * 60 * 1000;
/** Fix-cyclus 2: zoveel groepjes vergelijkt de controle per aanroep. */
export const CHECK_BATCH = 50;
/** Fix-cyclus 2: een verschil telt pas als het er na zoveel tijd nog is. */
const RECHECK_AFTER_MS = 5 * 60 * 1000;

/**
 * WP53 §A6: dagelijks (cron "faces summary check", 04:00 UTC) per groep met
 * de schakelaar aan de opgeslagen samenvattingen tegen een herberekening. De
 * sleutels van een groep worden één keer opgebouwd; per aanroep hooguit
 * CHECK_BATCH groepjes, dan opnieuw gepland. Een verschil wordt 5 minuten
 * later nog eens bekeken (een geplande herberekening telt niet). De uitkomst
 * in `clusterSummaryChecks`; MON1 leest alleen die rij.
 */
export const checkClusterSummaries = internalMutation({
  args: {
    checkId: v.optional(v.id("clusterSummaryChecks")),
    groupId: v.optional(v.id("groups")),
    keys: v.optional(v.array(v.string())),
    after: v.optional(v.string()),
    recheck: v.optional(v.boolean()),
    // WP55 §A6: de sleutels van de groep worden in stappen opgebouwd; dit is de cursor.
    scan: v.optional(v.number()),
  },
  returns: v.null(),
  handler: async (ctx, { checkId, groupId, keys, after, recheck, scan }) => {
    let id = checkId;
    if (id === undefined) {
      id = await ctx.db.insert("clusterSummaryChecks", { startedAt: Date.now(), differing: [], suspects: [] });
      const all = await ctx.db.query("clusterSummaryChecks").withIndex("by_started").order("desc").collect();
      for (const old of all.slice(CHECKS_KEPT)) await ctx.db.delete(old._id);
    }
    const check = await ctx.db.get(id);
    if (!check) return null;
    const suspects = check.suspects ?? [];

    // De tweede vergelijking: wat dan nog afwijkt, telt.
    if (recheck) {
      // Ook in stappen van hooguit CHECK_BATCH (fix-cyclus 3), en minder als
      // het budget eerder op is (WP55: na elk groepje de echte stand).
      const budget = new Budget(ctx, HALF);
      const differing = new Set<string>(check.differing);
      let done = 0;
      while (done < suspects.length && done < CHECK_BATCH) {
        const sus = suspects[done]!;
        const gid = ctx.db.normalizeId("groups", sus.groupId);
        if (gid && (await summaryDiffers(ctx, gid, sus.cluster))) differing.add(sus.groupId);
        done++;
        if (done < suspects.length && (await budget.now())) break;
      }
      const rest = suspects.slice(done);
      if (rest.length > 0) {
        await ctx.db.patch(id, { differing: [...differing], suspects: rest });
        await ctx.scheduler.runAfter(0, internal.faces.checkClusterSummaries, { checkId: id, recheck: true });
        return null;
      }
      await ctx.db.patch(id, { differing: [...differing], suspects: [], finishedAt: Date.now() });
      return null;
    }

    // De sleutels van een groep opbouwen, in stappen (WP55 §A6).
    if (groupId !== undefined && scan !== undefined) {
      const budget = new Budget(ctx, HALF);
      const step = await clustersOfGroup(ctx.db, groupId, scan, () => budget.used(PER_PUBLICATION));
      const all = [...new Set([...(keys ?? []), ...step.keys])];
      await ctx.scheduler.runAfter(0, internal.faces.checkClusterSummaries, {
        checkId: id,
        groupId,
        keys: all,
        ...(after !== undefined ? { after } : {}),
        ...(step.next !== null ? { scan: step.next } : {}),
      });
      return null;
    }

    // Een groep in stappen.
    if (groupId !== undefined && keys !== undefined) {
      // Hooguit CHECK_BATCH groepjes, en minder als het budget eerder op is
      // (WP55: een groepje kan groot zijn, dus na elk groepje de echte stand).
      const budget = new Budget(ctx, HALF);
      const found = [...suspects];
      let done = 0;
      while (done < keys.length && done < CHECK_BATCH) {
        const key = keys[done]!;
        if (await summaryDiffers(ctx, groupId, key)) found.push({ groupId, cluster: key });
        done++;
        if (done < keys.length && (await budget.now())) break;
      }
      if (found.length !== suspects.length) await ctx.db.patch(id, { suspects: found });
      const rest = keys.slice(done);
      await ctx.scheduler.runAfter(
        0,
        internal.faces.checkClusterSummaries,
        rest.length > 0 ? { checkId: id, groupId, keys: rest, after } : { checkId: id, after: groupId },
      );
      return null;
    }

    // De volgende groep met de schakelaar aan.
    const next = (await ctx.db.query("groups").collect())
      .filter((g) => g.faceRecognition === true && (after === undefined || g._id > after))
      .sort((a, b) => (a._id < b._id ? -1 : a._id > b._id ? 1 : 0))[0];
    if (next) {
      await ctx.scheduler.runAfter(0, internal.faces.checkClusterSummaries, {
        checkId: id,
        groupId: next._id,
        keys: [],
        scan: CLUSTERS_FROM_START,
        ...(after !== undefined ? { after } : {}),
      });
      return null;
    }
    if (suspects.length === 0) {
      await ctx.db.patch(id, { finishedAt: Date.now() });
      return null;
    }
    await ctx.scheduler.runAfter(RECHECK_AFTER_MS, internal.faces.checkClusterSummaries, { checkId: id, recheck: true });
    return null;
  },
});

/**
 * Voor MON1: de uitkomst van de laatste afgeronde controle. Herberekent
 * niets. Geen "gezicht" in de regels (andere controles filteren erop).
 */
async function clusterSummaryDriftLines(ctx: { db: QueryCtx["db"] }, now: number): Promise<string[]> {
  const lines: string[] = [];
  const recent = await ctx.db.query("clusterSummaryChecks").withIndex("by_started").order("desc").take(CHECKS_KEPT);
  const last = recent.find((c) => c.finishedAt !== undefined);
  for (const groupId of last?.differing ?? []) {
    lines.push(`groepjes: samenvatting wijkt af in groep ${groupId} (faces:rebuildClusterSummaries)`);
  }
  const anySummary = await ctx.db.query("clusterSummaries").first();
  if (anySummary && (!last || now - last.finishedAt! > CHECK_STALE_MS)) {
    const when = last ? new Date(last.finishedAt!).toISOString() : "nooit";
    lines.push(`groepjes: controle van de samenvatting liep niet in 48 uur (laatste: ${when}; faces:checkClusterSummaries)`);
  }
  return lines;
}

/**
 * Zijn deel van een groepje in één keer aan een lid van de groep met
 * toestemming (A4 Groepjes 5): per foto een beslissing van de oprichter met
 * dat gezicht. Een foto waar het lid zelf over besliste, of waar het lid al
 * op een ander gezicht staat, slaat hij over (A-keuze 14).
 */
export const assignCluster = mutation({
  args: { groupId: v.id("groups"), clusterId: v.string(), userId: v.id("users") },
  returns: v.object({ assigned: v.number() }),
  handler: async (ctx, { groupId, clusterId, userId }) => {
    const { group } = await requireFounder(ctx, groupId);
    if (group.faceRecognition !== true) return { assigned: 0 }; // besluit 20
    if (!(await getMembership(ctx, userId, groupId)) || !(await hasConsent(ctx, userId))) refuse("NOT_MEMBER");
    const perPhoto = await clusterRound(ctx, groupId, clusterId);
    // A6b (WP53 fix-cyclus 2): in deze mutation alleen per foto de beslissing
    // van de oprichter met dat gezicht, en het gezicht uit het groepje (het lid
    // staat er meteen op; de kaart verdwijnt meteen). Het herindelen (het
    // oordeel van besluit 16, referenties, andere foto's, besluit 15) volgt
    // gepland, in stukken van hooguit ASSIGN_STEP foto's.
    const done: Id<"photos">[] = [];
    for (const [photoId, face] of perPhoto) {
      const memberDecided = (await decisionOf(ctx, photoId, userId)).member !== null;
      if (skipsInRound(userId, face, await facesOfPhoto(ctx, photoId), memberDecided)) continue;
      await writeDecision(ctx, photoId, userId, "founder", true, face.box, { scope: groupId });
      // Meteen van het lid (onPhoto), uit het groepje; het oordeel van besluit
      // 16 (`ref`) volgt in de geplande stap.
      await ctx.db.patch(face._id, {
        userId,
        how: "founder",
        refPending: true,
        cluster: undefined,
        expiresAt: undefined,
        open: undefined,
      });
      const e = await embeddingOf(ctx, face._id);
      if (e?.open) await ctx.db.patch(e._id, { open: undefined });
      done.push(photoId);
    }
    await touchClusters(ctx, [clusterId]);
    // De keten (fix-cyclus 3): alleen de eerste stap; die plant de volgende.
    if (done.length > 0) await scheduleChain(ctx, userId);
    return { assigned: done.length };
  },
});

/**
 * WP54: per lid met toestemming op hoeveel foto's van het groepje hij al
 * staat. `photoCount` is het aantal foto's in de ronde van `assignCluster`;
 * `already` het aantal daarvan dat `assignCluster` voor dat lid overslaat
 * (dezelfde ronde en overslaanregel, invariant 2). Toegang zoals
 * `clusterSummaries`; met de schakelaar uit leeg. Leest alleen het deel van
 * het groepje (per foto één keer de gezichten en de beslissingen) en de leden
 * van de groep; nooit kenmerken (invariant 5).
 */
export const clusterMembers = query({
  args: { groupId: v.id("groups"), clusterId: v.string() },
  returns: v.object({
    photoCount: v.number(),
    members: v.array(v.object({ userId: v.id("users"), already: v.number() })),
  }),
  handler: async (ctx, { groupId, clusterId }) => {
    const { group } = await requireFounder(ctx, groupId);
    if (group.faceRecognition !== true) return { photoCount: 0, members: [] }; // besluit 20
    // Invariant 4: dezelfde set als `consentingMembers`.
    const memberIds: Id<"users">[] = [];
    const memberships = await ctx.db
      .query("memberships")
      .withIndex("by_group", (q) => q.eq("groupId", groupId))
      .collect();
    for (const m of memberships) {
      if (memberIds.includes(m.userId)) continue;
      if (!(await hasConsent(ctx, m.userId))) continue;
      if (!(await personOf(ctx, m.userId))) continue;
      memberIds.push(m.userId);
    }
    const already = new Map<Id<"users">, number>(memberIds.map((id) => [id, 0]));
    const round = await clusterRound(ctx, groupId, clusterId);
    for (const [photoId, face] of round) {
      const facesOnPhoto = await facesOfPhoto(ctx, photoId);
      const rows = await ctx.db
        .query("photoPeople")
        .withIndex("by_photo", (q) => q.eq("photoId", photoId))
        .collect();
      const decidedByMember = new Set(rows.filter((r) => r.by === "member").map((r) => r.userId));
      for (const userId of memberIds) {
        if (skipsInRound(userId, face, facesOnPhoto, decidedByMember.has(userId))) {
          already.set(userId, already.get(userId)! + 1);
        }
      }
    }
    return {
      photoCount: round.size,
      members: memberIds.map((userId) => ({ userId, already: already.get(userId)! })),
    };
  },
});

/** A6b: zoveel foto's deelt een stap van de keten na `assignCluster` opnieuw in. */
const ASSIGN_STEP = 10;

/** De foto's met een gemarkeerd gezicht: "oordeel volgt" (`refPending`) of opnieuw indelen (`recheck`). */
async function markedFace(ctx: QueryCtx, take: number): Promise<Doc<"faces">[]> {
  return [
    ...(await ctx.db
      .query("faces")
      .withIndex("by_refPending", (q) => q.eq("refPending", true))
      .take(take)),
    ...(await ctx.db
      .query("faces")
      .withIndex("by_recheck", (q) => q.gte("recheck", 0))
      .take(take)),
  ];
}

/**
 * A6b (fix-cyclus 3): de keten na `assignCluster`, en (WP56 §A3) na `assign`
 * en `unassign`. Elke stap deelt de foto's van hooguit ASSIGN_STEP gemarkeerde
 * gezichten ("oordeel volgt", `refPending`; opnieuw indelen, `recheck`)
 * opnieuw in; de beoordeling haalt de markering weg. De referenties van een
 * lid één keer per stap (cache), en elk groepje één keer per stap. De
 * wijzigingen in de referenties gaan mee naar de volgende stap; alleen de
 * laatste plant `reassessUser` (besluit 15, ontdubbeld per lid). Een gezicht
 * dat in het venster al beoordeeld werd, is geen werk meer. `owner`: het lid
 * voor wie de keten in `faceJobs.chainJob` staat; `first`: de foto van de
 * toewijzing die de keten begon, die gaat voor.
 */
export const classifyPhotos = internalMutation({
  args: {
    changes: v.optional(v.array(referenceChangeArg)),
    owner: v.optional(v.id("users")),
    first: v.optional(v.id("photos")),
  },
  returns: v.null(),
  handler: async (ctx, { changes: carried, owner, first }) => {
    const changes: ReferenceChanges = new Map();
    for (const c of carried ?? []) changes.set(c.userId, c.kind);
    // De foto van de toewijzing eerst, als hij nog gemarkeerd is.
    const start =
      first !== undefined && (await facesOfPhoto(ctx, first)).some((f) => f.refPending === true || f.recheck !== undefined)
        ? [first]
        : [];
    const marked = (await markedFace(ctx, ASSIGN_STEP * 5)).map((f) => f.photoId);
    const photoIds = [...new Set([...start, ...marked])].slice(0, ASSIGN_STEP);
    const cache = newCache();
    const touched = new Set<string>();
    for (const photoId of photoIds) {
      const before = referencesOn(await facesOfPhoto(ctx, photoId));
      const after = await classify(ctx, photoId, "reassess", [], cache, touched);
      referenceChanges(before, after, changes);
    }
    await touchClusters(ctx, touched);
    const more = (await markedFace(ctx, 1)).length > 0;
    if (more && photoIds.length > 0) {
      const next = await ctx.scheduler.runAfter(0, internal.faces.classifyPhotos, {
        changes: [...changes].map(([userId, kind]) => ({ userId, kind })),
        ...(owner ? { owner } : {}),
      });
      // Alleen een bestaande rij (na FC1 of U20 komt er geen nieuwe bij).
      const row = owner ? await jobsOf(ctx, owner) : null;
      if (row) await ctx.db.patch(row._id, { chainJob: next });
      return null;
    }
    await scheduleReferenceChanges(ctx, changes, undefined);
    return null;
  },
});


/** Zijn deel van een groepje als "geen lid" (besluit 10): kenmerken meteen weg, het kader blijft. */
export const markNotMember = mutation({
  args: { groupId: v.id("groups"), clusterId: v.string() },
  returns: v.object({ marked: v.number() }),
  handler: async (ctx, { groupId, clusterId }) => {
    const { group } = await requireFounder(ctx, groupId);
    if (group.faceRecognition !== true) return { marked: 0 }; // besluit 20
    let marked = 0;
    for (const f of await openFacesInCluster(ctx, groupId, clusterId)) {
      await dropEmbedding(ctx, f._id);
      await ctx.db.patch(f._id, {
        notMember: true,
        hasEmbedding: undefined,
        cluster: undefined,
        expiresAt: undefined,
        open: undefined,
      });
      marked++;
    }
    await touchClusters(ctx, [clusterId]); // WP53
    return { marked };
  },
});

// --- de wisronde (FC2) -------------------------------------------------------------------

/** §A10 N3: zoveel rijen van `faceJobs` (één per lid met een planning) bekijkt het vangnet hooguit. */
const JOBS_SCAN = 1000;

/**
 * WP56 §A10 N3, het vangnet: staan er gezichten gemarkeerd voor opnieuw
 * indelen (`recheck`) of "oordeel volgt" (`refPending`), en staat er voor geen
 * lid een stap van de keten klaar (`faceJobs.chainJob`), dan start hij de
 * keten (`classifyPhotos`). Zo houdt een gezicht dat zijn lid verloor zijn
 * kenmerken hooguit een uur, ook als de keten faalde (besluit 11).
 */
async function restartChain(ctx: MutationCtx): Promise<void> {
  if ((await markedFace(ctx, 1)).length === 0) return;
  for (const row of await ctx.db.query("faceJobs").take(JOBS_SCAN)) {
    if (await isPending(ctx, row.chainJob)) return;
  }
  await ctx.scheduler.runAfter(0, internal.faces.classifyPhotos, {});
}

/**
 * Elk uur (cron "faces forget"): de kenmerken van een gezicht zonder lid
 * waarvan de 30 dagen voorbij zijn; het kader blijft, zonder groepje. En runs
 * ouder dan 14 dagen, behalve de laatste geslaagde (die heeft MON1 nodig).
 * WP56 §A10 N3: ook het vangnet voor gemarkeerde gezichten (`restartChain`).
 */
export const forgetExpired = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const now = Date.now();
    await restartChain(ctx);
    const expired = await ctx.db
      .query("faces")
      .withIndex("by_expires", (q) => q.gte("expiresAt", 0).lte("expiresAt", now))
      .take(FORGET_BATCH);
    for (const f of expired) {
      if (f.userId === undefined) await dropEmbedding(ctx, f._id);
      await ctx.db.patch(f._id, {
        cluster: undefined,
        expiresAt: undefined,
        open: undefined,
        ...(f.userId === undefined ? { hasEmbedding: undefined } : {}),
      });
    }
    await touchClusters(
      ctx,
      expired.map((f) => f.cluster),
    ); // WP53
    const lastSuccess = await ctx.db
      .query("faceRuns")
      .withIndex("by_succeeded", (q) => q.gte("succeededAt", 0))
      .order("desc")
      .first();
    const old = await ctx.db
      .query("faceRuns")
      .withIndex("by_started", (q) => q.lt("startedAt", now - RUN_KEEP_MS))
      .take(FORGET_BATCH);
    let removed = 0;
    for (const run of old) {
      if (run._id === lastSuccess?._id) continue;
      await ctx.db.delete(run._id);
      removed++;
    }
    const lastRound = await ctx.db.query("faceRounds").withIndex("by_started").order("desc").first();
    const oldRounds = await ctx.db
      .query("faceRounds")
      .withIndex("by_started", (q) => q.lt("startedAt", now - RUN_KEEP_MS))
      .take(FORGET_BATCH);
    for (const r of oldRounds) if (r._id !== lastRound?._id) await ctx.db.delete(r._id);
    if (expired.length === FORGET_BATCH || removed === FORGET_BATCH || oldRounds.length === FORGET_BATCH) {
      await ctx.scheduler.runAfter(0, internal.faces.forgetExpired, {});
    }
    return null;
  },
});

// --- de runs en de routes van de service (A7) ---------------------------------------------

/** Een gezicht dat het vangnet wist: automatisch toegewezen of in een groepje, met kenmerken. */
function sweepable(f: Doc<"faces">): boolean {
  return f.hasEmbedding === true && (f.how === "auto" || (f.userId === undefined && f.open === true));
}

type SweepCursor = { phase: "groups" | "loose"; groupId?: Id<"groups">; after: number };

/**
 * De foto's die het vangnet en de controle lezen (FG3): die van groepen met
 * de schakelaar uit (via hun publicaties) en die in geen groep. Een groep met
 * de schakelaar aan leest hij niet. Geeft per foto het tijdstip sinds wanneer
 * hij buiten elke groep met de schakelaar aan kan staan.
 *
 * WP55 §A4, §A5: in stappen. Na elke foto geeft hij `full()` een schatting
 * van de index-reads voor die foto (met wat `visit` opgeeft); is het
 * antwoord waar, dan stopt hij en geeft hij een cursor terug (minstens één
 * foto per stap). Een foto in meer groepen die uit staan, komt één keer aan
 * de beurt: via zijn eerste publicatie in de eerste van die groepen. Zo telt
 * de controle hem ook over stappen heen niet dubbel.
 */
async function photosOutsideSwitch(
  ctx: { db: QueryCtx["db"] },
  start: SweepCursor | null,
  full: (reads: number) => Promise<boolean>,
  visit: (photoId: Id<"photos">, since: number, faces: Doc<"faces">[]) => Promise<number>,
): Promise<SweepCursor | null> {
  const db = ctx.db;
  const groups = new Map<Id<"groups">, Doc<"groups"> | null>();
  let reads = 0;
  const groupOf = async (groupId: Id<"groups">): Promise<Doc<"groups"> | null> => {
    if (!groups.has(groupId)) {
      reads++;
      groups.set(groupId, await db.get(groupId));
    }
    return groups.get(groupId)!;
  };
  /** `via`: de publicatie waarlangs hij de foto vond; zonder: een foto in geen groep. */
  const handle = async (photoId: Id<"photos">, via: Doc<"albumPhotos"> | null): Promise<void> => {
    let since = 0;
    let first: Doc<"albumPhotos"> | null = null;
    reads++;
    for (const ap of await db
      .query("albumPhotos")
      .withIndex("by_photo", (q) => q.eq("photoId", photoId))
      .collect()) {
      const g = await groupOf(ap.groupId);
      if (g?.faceRecognition === true) return; // in een groep die aan staat: niet aanraken
      since = Math.max(since, g?.faceRecognitionAt ?? 0);
      if (g === null) continue; // een groep die weg is, loopt hij niet langs
      if (!first || ap.groupId < first.groupId || (ap.groupId === first.groupId && ap._creationTime < first._creationTime)) {
        first = ap;
      }
    }
    if (via !== null && first !== null && first._id !== via._id) return; // komt via een andere publicatie
    reads++;
    const faces = await db
      .query("faces")
      .withIndex("by_photo", (q) => q.eq("photoId", photoId))
      .collect();
    reads += await visit(photoId, since, faces);
  };
  /** Na een foto: de reads sinds de vorige foto aan `full` geven. */
  const done = async (): Promise<boolean> => {
    const n = reads;
    reads = 0;
    return await full(n);
  };

  if (!start || start.phase === "groups") {
    const off = (await db.query("groups").collect())
      .filter((g) => g.faceRecognition !== true)
      .sort((a, b) => (a._id < b._id ? -1 : a._id > b._id ? 1 : 0));
    reads++;
    for (const g of off) {
      groups.set(g._id, g);
      if (start?.groupId && g._id < start.groupId) continue;
      let after = start?.groupId === g._id ? start.after : -1;
      for (;;) {
        reads++;
        const aps = await db
          .query("albumPhotos")
          .withIndex("by_group", (q) => q.eq("groupId", g._id).gt("_creationTime", after))
          .take(100);
        if (aps.length === 0) break;
        for (const ap of aps) {
          await handle(ap.photoId, ap);
          after = ap._creationTime;
          if (await done()) return { phase: "groups", groupId: g._id, after };
        }
      }
    }
    start = null;
  }

  // Foto's in geen groep: alleen die zonder publicatie lezen hun gezichten.
  let after = start?.phase === "loose" ? start.after : -1;
  for (;;) {
    reads++;
    const photos = await db
      .query("photos")
      .withIndex("by_creation_time", (q) => q.gt("_creationTime", after))
      .take(200);
    if (photos.length === 0) break;
    for (const p of photos) {
      after = p._creationTime;
      reads++;
      const published = await db
        .query("albumPhotos")
        .withIndex("by_photo", (q) => q.eq("photoId", p._id))
        .first();
      if (!published) await handle(p._id, null);
      if (await done()) return { phase: "loose", after };
    }
  }
  return null;
}

const sweepCursor = v.object({
  phase: v.union(v.literal("groups"), v.literal("loose")),
  groupId: v.optional(v.id("groups")),
  after: v.number(),
});

/**
 * Het vangnet leest foto's tot dit punt, zodat er tot HALF ruimte blijft om
 * de geraakte groepjes één keer te herberekenen.
 */
const SWEEP_SCAN: { databaseQueries: number; documentsRead: number; bytesRead: number } = {
  databaseQueries: 900,
  documentsRead: 7000,
  bytesRead: 3 * 1024 * 1024,
};

/**
 * Herberekent de groepjes (WP53) tot het budget op is, minstens één; geeft
 * wat overblijft. Een groepje kan groot zijn, dus na elk groepje kijkt hij
 * naar de metrics.
 */
async function touchWithin(ctx: MutationCtx, clusters: string[], budget: Budget): Promise<string[]> {
  for (let i = 0; i < clusters.length; i++) {
    await touchCluster(ctx, clusters[i]!);
    if (i + 1 < clusters.length && (await budget.now())) return clusters.slice(i + 1);
  }
  return [];
}

/**
 * FG3 (besluit 20, vangnet): dagelijks (cron "faces switch sweep"). Wist de
 * kenmerken van automatisch toegewezen gezichten en gezichten in een groepje
 * op foto's in geen groep met de schakelaar aan (FG1 bleef hangen, of data van
 * vóór de schakelaar); automatische toewijzingen daar vervallen. Beslissingen
 * met de hand niet.
 *
 * WP55 §A4: in stappen. Het budget telt elke read (publicaties, groepen,
 * foto's zonder gezichten, het herberekenen van de groepjes); een stap
 * blijft onder de helft van de grenzen en leest hooguit SWEEP_BATCH
 * gezichten, en plant dan zichzelf opnieuw met een cursor. De groepjes die
 * een stap raakt, herberekent hij één keer aan het eind van de stap; wat
 * niet meer past, gaat mee naar de volgende stap (`touch`). `scanned`: alle
 * foto's zijn langs geweest, alleen de groepjes nog.
 */
export const sweepSwitchedOff = internalMutation({
  args: {
    cursor: v.optional(sweepCursor),
    touch: v.optional(v.array(v.string())),
    scanned: v.optional(v.boolean()),
  },
  returns: v.null(),
  handler: async (ctx, { cursor, touch, scanned }) => {
    const budget = new Budget(ctx, HALF);
    const again = async (next: SweepCursor | null, rest: string[]): Promise<null> => {
      if (next || rest.length > 0) {
        await ctx.scheduler.runAfter(0, internal.faces.sweepSwitchedOff, {
          ...(next ? { cursor: next } : {}),
          ...(rest.length > 0 ? { touch: rest } : {}),
          ...(next ? {} : { scanned: true }),
        });
      }
      return null;
    };
    // Eerst wat de vorige stap niet meer herberekende.
    if (touch && touch.length > 0) {
      const rest = await touchWithin(ctx, touch, budget);
      if (rest.length > 0 || scanned) return await again(scanned ? null : (cursor ?? null), rest);
      if (await budget.now()) return await again(cursor ?? null, []);
    } else if (scanned) {
      return null;
    }
    const scan = new Budget(ctx, SWEEP_SCAN);
    let read = 0;
    const touched = new Set<string>();
    const next = await photosOutsideSwitch(
      ctx,
      cursor ?? null,
      async (reads) => read >= SWEEP_BATCH || (await scan.used(reads)),
      async (_photoId, _since, faces) => {
        read += faces.length;
        let reads = 0;
        for (const f of faces) {
          if (!sweepable(f)) continue;
          if (f.cluster !== undefined) touched.add(f.cluster);
          await dropEmbedding(ctx, f._id);
          await ctx.db.patch(f._id, {
            hasEmbedding: undefined,
            cluster: undefined,
            expiresAt: undefined,
            open: undefined,
            ...(f.how === "auto" ? { userId: undefined, how: undefined } : {}),
          });
          reads += 2;
        }
        return reads;
      },
    );
    // WP53: de geraakte groepjes één keer, binnen het budget van de stap.
    const rest = touched.size > 0 && !(await budget.now()) ? await touchWithin(ctx, [...touched], budget) : [...touched];
    return await again(next, rest);
  },
});

// --- de controle buiten MON1 (WP55 §A5) ------------------------------------------------------

const SWITCH_CHECKS_KEPT = 14;
const SWITCH_CHECK_STALE_MS = 48 * 60 * 60 * 1000;

/**
 * WP55 §A5: dagelijks (cron "faces switch check", na het vangnet en vóór
 * MON1) telt hij de gezichten die het vangnet zou wissen en die al langer dan
 * twee uur buiten een groep met de schakelaar aan staan (WP43 §A11). Alleen
 * lezen, in stappen onder de helft van de grenzen; hij schrijft alleen zijn
 * eigen rij in `faceSwitchChecks`. MON1 leest alleen die rij.
 *
 * Zonder `checkId` legt hij alleen het begin vast en plant hij de eerste
 * stap, zodat een stap die vastloopt toch als begonnen telt.
 */
export const checkSwitchedOff = internalMutation({
  args: { checkId: v.optional(v.id("faceSwitchChecks")), cursor: v.optional(sweepCursor) },
  returns: v.null(),
  handler: async (ctx, { checkId, cursor }) => {
    if (checkId === undefined) {
      const id = await ctx.db.insert("faceSwitchChecks", { startedAt: Date.now(), count: 0 });
      const all = await ctx.db.query("faceSwitchChecks").withIndex("by_started").order("desc").collect();
      for (const old of all.slice(SWITCH_CHECKS_KEPT)) await ctx.db.delete(old._id);
      await ctx.scheduler.runAfter(0, internal.faces.checkSwitchedOff, { checkId: id });
      return null;
    }
    const check = await ctx.db.get(checkId);
    if (!check || check.finishedAt !== undefined) return null;
    const now = Date.now();
    const budget = new Budget(ctx, HALF);
    let stuck = 0;
    const next = await photosOutsideSwitch(
      ctx,
      cursor ?? null,
      async (reads) => await budget.used(reads),
      async (_photoId, since, faces) => {
        for (const f of faces) {
          if (sweepable(f) && now - Math.max(since, f._creationTime) > SWITCH_STUCK_MS) stuck++;
        }
        return 0;
      },
    );
    await ctx.db.patch(checkId, { count: check.count + stuck, ...(next ? {} : { finishedAt: Date.now() }) });
    if (next) await ctx.scheduler.runAfter(0, internal.faces.checkSwitchedOff, { checkId, cursor: next });
    return null;
  },
});

/** Of er ergens een gezicht is dat het vangnet zou wissen als zijn foto uit stond (kenmerken, en automatisch of in een groepje). */
async function anySweepableFace(db: QueryCtx["db"]): Promise<boolean> {
  const auto = await db
    .query("faces")
    .withIndex("by_how", (q) => q.eq("how", "auto"))
    .filter((q) => q.eq(q.field("hasEmbedding"), true))
    .first();
  if (auto) return true;
  const open = await db
    .query("faces")
    .withIndex("by_cluster", (q) => q.gt("cluster", ""))
    .filter((q) =>
      q.and(q.eq(q.field("hasEmbedding"), true), q.eq(q.field("open"), true), q.eq(q.field("userId"), undefined)),
    )
    .first();
  return open !== null;
}

/**
 * Voor MON1: de uitkomst van de laatste afgeronde controle (§A5). Rekent
 * niets zelf. "Liep niet": de laatste afgeronde controle is ouder dan 48 uur
 * (of er was er nooit een), en er is een gezicht dat het vangnet zou wissen.
 * Geen "gezicht" en geen "groepjes" in die regel (andere controles filteren
 * op die woorden).
 */
async function switchCheckDriftLines(db: QueryCtx["db"], now: number): Promise<string[]> {
  const lines: string[] = [];
  const recent = await db.query("faceSwitchChecks").withIndex("by_started").order("desc").take(SWITCH_CHECKS_KEPT);
  const last = recent.find((c) => c.finishedAt !== undefined);
  if (last && last.count > 0) {
    lines.push(
      `gezichtskenmerken: ${last.count} gezicht(en) met kenmerken op foto's zonder groep met de schakelaar aan (faces:sweepSwitchedOff)`,
    );
  }
  if ((!last || now - last.finishedAt! > SWITCH_CHECK_STALE_MS) && (await anySweepableFace(db))) {
    const when = last ? new Date(last.finishedAt!).toISOString() : "nooit";
    lines.push(`schakelaar: controle op kenmerken liep niet in 48 uur (laatste: ${when}; faces:checkSwitchedOff)`);
  }
  return lines;
}

/** De run met deze sleutel als hij loopt; een run die 10 minuten stil was, is gestopt. */
async function liveRun(ctx: MutationCtx, key: string, touch: boolean): Promise<Doc<"faceRuns"> | null> {
  const run = await ctx.db
    .query("faceRuns")
    .withIndex("by_key", (q) => q.eq("key", key))
    .first();
  if (!run || run.endedAt !== undefined) return null;
  const now = Date.now();
  if (now - run.lastSeenAt > RUN_IDLE_MS) {
    await ctx.db.patch(run._id, { endedAt: now });
    return null;
  }
  if (touch) await ctx.db.patch(run._id, { lastSeenAt: now });
  return { ...run, lastSeenAt: touch ? now : run.lastSeenAt };
}

async function isLive(ctx: QueryCtx, key: string, cache: Map<string, boolean>): Promise<boolean> {
  if (!cache.has(key)) {
    const run = await ctx.db
      .query("faceRuns")
      .withIndex("by_key", (q) => q.eq("key", key))
      .first();
    cache.set(key, !!run && run.endedAt === undefined && Date.now() - run.lastSeenAt <= RUN_IDLE_MS);
  }
  return cache.get(key)!;
}

/** Of er een run loopt (zoals `startRun` het ziet); schrijft niets. */
function isBusy(latest: Doc<"faceRuns"> | null, now: number): boolean {
  return latest !== null && latest.endedAt === undefined && now - latest.lastSeenAt <= RUN_IDLE_MS;
}

/** Voor `facesRunsRoute`: loopt er een run? Dan 409 zonder eerst werk te zoeken. */
export const runBusy = internalQuery({
  args: {},
  returns: v.boolean(),
  handler: async (ctx) =>
    isBusy(await ctx.db.query("faceRuns").withIndex("by_started").order("desc").first(), Date.now()),
});

/**
 * Besluit 17 (WP55 §A3): `workAtStart` komt van `workAhead`, dat de route in
 * stappen laat lopen vóór deze mutation. Hier alleen: één run, of `busy`.
 */
export const startRun = internalMutation({
  args: { workAtStart: v.boolean() },
  returns: v.union(v.object({ runId: v.string() }), v.object({ busy: v.literal(true) })),
  handler: async (ctx, { workAtStart }) => {
    const now = Date.now();
    const latest = await ctx.db.query("faceRuns").withIndex("by_started").order("desc").first();
    if (isBusy(latest, now)) return { busy: true as const };
    if (latest && latest.endedAt === undefined) await ctx.db.patch(latest._id, { endedAt: now });
    const seq = (latest?.seq ?? 0) + 1;
    const key = `r${seq.toString(36)}${now.toString(36)}${Math.random().toString(36).slice(2, 12)}`;
    await ctx.db.insert("faceRuns", {
      key,
      seq,
      startedAt: now,
      lastSeenAt: now,
      finished: false,
      workAtStart,
      claimed: 0,
      stored: 0,
      failed: 0,
      skipped: 0,
    });
    return { runId: key };
  },
});

// --- werk zoeken in stappen (WP55 §A3) ---------------------------------------------------

/**
 * Waar het zoeken naar werk was. `new`: foto's die nog geen rij in
 * `faceScans` hebben (alleen bij het begin, om te kijken); `todo`: open rijen,
 * op `photoCreatedAt`; `model`: rijen van een ander model dan nu (A1.6), op
 * (`model`, `_creationTime`).
 */
const workCursor = v.object({
  phase: v.union(v.literal("new"), v.literal("todo"), v.literal("model")),
  after: v.number(),
  model: v.optional(v.string()),
});
type WorkCursor = Infer<typeof workCursor>;
type Claimable = { photoId: Id<"photos">; orientation: number };

const WORK_PAGE = 50;
/** WP55: geschatte index-reads per rij bij werk zoeken (foto, formaten, publicaties, groep, run). */
const PER_ROW = 6;
const TODO_START: WorkCursor = { phase: "todo", after: -1 };

/** Of de foto in een album van een groep met de schakelaar aan staat (besluit 20); groepen één keer gelezen. */
async function inActiveGroup(
  ctx: QueryCtx,
  photoId: Id<"photos">,
  cache: Map<Id<"groups">, boolean>,
): Promise<boolean> {
  for (const groupId of await groupsOfPhoto(ctx, photoId)) {
    let on = cache.get(groupId);
    if (on === undefined) {
      on = (await ctx.db.get(groupId))?.faceRecognition === true;
      cache.set(groupId, on);
    }
    if (on) return true;
  }
  return false;
}

/**
 * Foto's die nog geen rij in `faceScans` hebben (nieuw sinds de vorige keer)
 * krijgen er een, alle foto's (§A2.2), in stappen van een pagina. Waar als nu
 * elke foto een rij heeft; onwaar als het budget van de transactie op is.
 */
async function registerNewPhotos(ctx: MutationCtx): Promise<boolean> {
  for (;;) {
    const last = await ctx.db.query("faceScans").withIndex("by_photoCreated").order("desc").first();
    const after = last?.photoCreatedAt ?? -1;
    const fresh = await ctx.db
      .query("photos")
      .withIndex("by_creation_time", (q) => q.gt("_creationTime", after))
      .take(REGISTER_BATCH);
    for (const p of fresh) {
      const existing = await ctx.db
        .query("faceScans")
        .withIndex("by_photo", (q) => q.eq("photoId", p._id))
        .first();
      if (existing) continue;
      await ctx.db.insert("faceScans", {
        photoId: p._id,
        photoCreatedAt: p._creationTime,
        todo: p.video === undefined,
        failures: 0,
      });
    }
    if (fresh.length < REGISTER_BATCH) return true;
    if (await spent(ctx, FULL)) return false;
  }
}

/** De volgende rijen van een ander model dan nu, na de cursor (A1.6). */
async function modelPage(ctx: QueryCtx, cursor: WorkCursor): Promise<Doc<"faceScans">[]> {
  let model = cursor.model ?? "";
  let after = cursor.after;
  for (;;) {
    if (model !== "") {
      const rest = await ctx.db
        .query("faceScans")
        .withIndex("by_model", (q) => q.eq("model", model).gt("_creationTime", after))
        .take(WORK_PAGE);
      if (rest.length > 0) return rest;
    }
    let next = await ctx.db
      .query("faceScans")
      .withIndex("by_model", (q) => q.gt("model", model))
      .first();
    if (next?.model === FACES_MODEL) {
      next = await ctx.db
        .query("faceScans")
        .withIndex("by_model", (q) => q.gt("model", FACES_MODEL))
        .first();
    }
    if (!next?.model) return [];
    model = next.model;
    after = -1;
  }
}

/**
 * Zoekt vanaf `start` de foto's die nu te verwerken zijn, hooguit `limit`,
 * tot het budget van de transactie op is. Met `writer` komen ze op naam van
 * die run, en krijgt wat overgeslagen wordt `todo: false` (zodat een volgende
 * stap het niet overdoet); zonder wordt er alleen gekeken (besluit 17).
 * `next` is null als er na deze stap niets meer te vinden is.
 */
async function seekWork(
  ctx: QueryCtx,
  writer: { db: MutationCtx["db"]; key: string } | null,
  limit: number,
  start: WorkCursor,
): Promise<{ photos: Claimable[]; next: WorkCursor | null }> {
  const out: Claimable[] = [];
  const live = new Map<string, boolean>();
  const groups = new Map<Id<"groups">, boolean>();
  const budget = new Budget(ctx, FULL);
  const skip = async (scan: Doc<"faceScans">): Promise<void> => {
    if (scan.todo && writer) await writer.db.patch(scan._id, { todo: false });
  };

  /** Geen filmpje, met formaten, nog niet verwerkt voor de stand en het model, niet al op naam van een lopende run. */
  const consider = async (scan: Doc<"faceScans">): Promise<void> => {
    if (out.some((x) => x.photoId === scan.photoId)) return;
    const photo = await ctx.db.get(scan.photoId);
    if (!photo) return;
    if (photo.video) return await skip(scan);
    if (!(await hasCompleteFormats(ctx, photo))) return; // wacht op formaten
    // Besluit 20: alleen een foto in een groep met de schakelaar aan. Gaat
    // er een aan (FG2) of komt de foto in zo'n groep, dan gaat hij weer open.
    if (!(await inActiveGroup(ctx, photo._id, groups))) return await skip(scan);
    const orientation = orientationOf(photo);
    const done = scan.firstResultAt !== undefined && scan.orientation === orientation && scan.model === FACES_MODEL;
    if (done && scan.again !== true) return await skip(scan);
    if (scan.failedOrientation === orientation && scan.failures >= MAX_ATTEMPTS) return await skip(scan);
    if (scan.claim && scan.claim.orientation === orientation && (await isLive(ctx, scan.claim.run, live))) return;
    if (writer) await writer.db.patch(scan._id, { claim: { run: writer.key, orientation }, todo: true });
    out.push({ photoId: photo._id, orientation });
  };

  /** Een foto zonder rij (fase `new`): zou de eerste claim hem krijgen? */
  const isNewWork = async (photo: Doc<"photos">): Promise<boolean> => {
    if (photo.video !== undefined) return false;
    if (!(await inActiveGroup(ctx, photo._id, groups))) return false;
    if (!(await hasCompleteFormats(ctx, photo))) return false;
    const existing = await ctx.db
      .query("faceScans")
      .withIndex("by_photo", (q) => q.eq("photoId", photo._id))
      .first();
    return existing === null;
  };

  let cursor = start;
  for (;;) {
    if (cursor.phase === "new") {
      const last = await ctx.db.query("faceScans").withIndex("by_photoCreated").order("desc").first();
      const from = Math.max(cursor.after, last?.photoCreatedAt ?? -1);
      const page = await ctx.db
        .query("photos")
        .withIndex("by_creation_time", (q) => q.gt("_creationTime", from))
        .take(WORK_PAGE);
      if (page.length === 0) {
        cursor = TODO_START;
        continue;
      }
      for (const photo of page) {
        cursor = { phase: "new", after: photo._creationTime };
        if (await isNewWork(photo)) out.push({ photoId: photo._id, orientation: orientationOf(photo) });
        if (out.length >= limit || (await budget.used(PER_ROW))) return { photos: out, next: cursor };
      }
      continue;
    }
    if (cursor.phase === "todo") {
      const after = cursor.after;
      const page = await ctx.db
        .query("faceScans")
        .withIndex("by_todo_created", (q) => q.eq("todo", true).gt("photoCreatedAt", after))
        .take(WORK_PAGE);
      if (page.length === 0) {
        cursor = { phase: "model", after: -1, model: "" };
        continue;
      }
      for (const scan of page) {
        cursor = { phase: "todo", after: scan.photoCreatedAt };
        await consider(scan);
        if (out.length >= limit || (await budget.used(PER_ROW))) return { photos: out, next: cursor };
      }
      continue;
    }
    const page = await modelPage(ctx, cursor);
    if (page.length === 0) return { photos: out, next: null };
    for (const scan of page) {
      cursor = { phase: "model", after: scan._creationTime, model: scan.model };
      // Een open rij kwam al aan de beurt in de fase `todo`.
      if (!scan.todo) await consider(scan);
      if (out.length >= limit || (await budget.used(PER_ROW))) return { photos: out, next: cursor };
    }
  }
}

/**
 * Besluit 17, in stappen: is er bij het begin een foto die de eerste claim
 * zou krijgen, ook achter duizenden andere? Schrijft niets. De route
 * (`facesRunsRoute`) gaat door met `next` tot `found` of `next` null.
 */
export const workAhead = internalQuery({
  args: { cursor: v.optional(workCursor) },
  returns: v.object({ found: v.boolean(), next: v.union(v.null(), workCursor) }),
  handler: async (ctx, { cursor }) => {
    const { photos, next } = await seekWork(ctx, null, 1, cursor ?? { phase: "new", after: -1 });
    return { found: photos.length > 0, next: photos.length > 0 ? null : next };
  },
});

/**
 * `claim` (A7): foto's die verwerkt moeten worden, op naam van de run. Geen
 * filmpje, met formaten, nog niet verwerkt voor de huidige stand en het
 * huidige model, niet al drie keer mislukt voor die stand, niet al op naam
 * van een lopende run.
 *
 * WP55 §A3: één stap. Eerst krijgen nieuwe foto's een rij, dan worden de
 * rijen vanaf `cursor` langsgegaan, tot `limit` of tot het budget van de
 * transactie op is. `next` null: na deze stap is er niets meer te claimen.
 * De route gaat door met `next` zolang een stap niets vond, zodat een leeg
 * antwoord voor de service echt "geen werk" betekent.
 */
export const claimPhotos = internalMutation({
  args: { run: v.string(), limit: v.number(), cursor: v.optional(workCursor) },
  returns: v.union(
    v.null(),
    v.object({
      photos: v.array(v.object({ photoId: v.id("photos"), orientation: v.number() })),
      next: v.union(v.null(), workCursor),
    }),
  ),
  handler: async (ctx, { run: key, limit, cursor }) => {
    const run = await liveRun(ctx, key, true);
    if (!run) return null;
    const start = cursor ?? TODO_START;
    // Registreren gaat voor; is het budget daarbij op, dan verder in de volgende stap.
    if (!(await registerNewPhotos(ctx))) return { photos: [], next: start };
    const { photos, next } = await seekWork(ctx, { db: ctx.db, key }, limit, start);
    if (photos.length > 0) await ctx.db.patch(run._id, { claimed: run.claimed + photos.length });
    return { photos, next };
  },
});

/** Op naam van deze lopende run en nog dezelfde stand: de scan-rij en de foto. */
async function claimedBy(
  ctx: MutationCtx,
  key: string,
  photoIdText: string,
): Promise<{ scan: Doc<"faceScans">; photo: Doc<"photos"> } | null> {
  const photoId = ctx.db.normalizeId("photos", photoIdText);
  if (!photoId) return null;
  const photo = await ctx.db.get(photoId);
  if (!photo || photo.video) return null;
  const scan = await ctx.db
    .query("faceScans")
    .withIndex("by_photo", (q) => q.eq("photoId", photoId))
    .first();
  if (!scan?.claim || scan.claim.closed || scan.claim.run !== key || scan.claim.orientation !== orientationOf(photo)) {
    return null;
  }
  // Besluit 20: de groep ging intussen uit; geen beeld, geen resultaat.
  if ((await activeGroupsOfPhoto(ctx, photo._id)).length === 0) return null;
  return { scan, photo };
}

/** `image` (A7): het storage-id van *groot*, alleen voor een foto op naam van deze run. */
export const imageFor = internalMutation({
  args: { run: v.string(), photo: v.string() },
  returns: v.union(v.id("_storage"), v.null()),
  handler: async (ctx, { run: key, photo: photoIdText }) => {
    if (!(await liveRun(ctx, key, true))) return null;
    const found = await claimedBy(ctx, key, photoIdText);
    return found?.photo.formats?.groot ?? null;
  },
});

const resultFace = v.object({ box: boxValidator, score: v.number(), embedding: v.array(v.float64()) });
const resultOutcome = v.union(
  v.object({ kind: v.literal("faces"), faces: v.array(resultFace), near: v.array(v.id("faceEmbeddings")) }),
  v.object({ kind: v.literal("error") }),
);

/**
 * `result` (A7): alleen voor een foto die nog bestaat, op naam van deze
 * lopende run staat en dezelfde stand heeft (A-invariant 5); anders
 * `skipped`. De gezichten vervangen de vorige; daarna het indelen (A4).
 * `near`: open gezichten uit de vector-index, dichtbij de nieuwe gezichten.
 */
export const storeResult = internalMutation({
  args: {
    run: v.string(),
    photo: v.string(),
    outcome: resultOutcome,
  },
  returns: v.union(v.literal("stored"), v.literal("skipped")),
  handler: async (ctx, { run: key, photo: photoIdText, outcome }) => {
    const run = await liveRun(ctx, key, true);
    if (!run) return "skipped" as const;
    const found = await claimedBy(ctx, key, photoIdText);
    if (!found) {
      await ctx.db.patch(run._id, { skipped: run.skipped + 1 });
      return "skipped" as const;
    }
    const { scan, photo } = found;
    const orientation = orientationOf(photo);
    const now = Date.now();

    if (outcome.kind === "error") {
      const failures = (scan.failedOrientation === orientation ? scan.failures : 0) + 1;
      await ctx.db.patch(scan._id, {
        failures,
        failedOrientation: orientation,
        // Niet nog eens in deze run (A7: "niet al op naam van een lopende run, ook deze").
        claim: { ...scan.claim!, closed: true },
        todo: failures < MAX_ATTEMPTS,
      });
      await ctx.db.patch(run._id, { failed: run.failed + 1 });
      return "stored" as const;
    }

    const old = await facesOfPhoto(ctx, photo._id);
    const before = new Set(referencesOn(old).keys());
    const marked = old.filter((f) => f.notMember === true).map((f) => f.box);
    // N3: "nooit een referentie" gaat ook mee naar het gezicht op dezelfde plek.
    const neverRef = old.filter((f) => f.neverRef === true).map((f) => f.box);
    for (const f of old) {
      await dropEmbedding(ctx, f._id);
      await ctx.db.delete(f._id);
    }
    for (const f of outcome.faces) {
      const notMember = marked.some((b) => overlap(b, f.box) >= MIN_OVERLAP);
      const never = neverRef.some((b) => overlap(b, f.box) >= MIN_OVERLAP);
      const faceId = await ctx.db.insert("faces", {
        photoId: photo._id,
        box: f.box,
        score: f.score,
        ...(notMember ? { notMember: true } : { hasEmbedding: true }),
        ...(never ? { neverRef: true } : {}),
      });
      // Een gezicht met "geen lid" krijgt geen kenmerken (besluit 10).
      if (!notMember) await ctx.db.insert("faceEmbeddings", { faceId, embedding: f.embedding });
    }
    const first = scan.firstResultAt === undefined;
    await ctx.db.patch(scan._id, {
      todo: false,
      orientation,
      model: FACES_MODEL,
      firstResultAt: scan.firstResultAt ?? now,
      failures: 0,
      failedOrientation: undefined,
      claim: undefined,
      again: undefined,
    });
    const after = await classify(ctx, photo._id, first ? "first" : "again", outcome.near);
    // WP53: de groepjes van de vervangen gezichten (een nieuwe ronde vergeet ze).
    await touchClusters(
      ctx,
      old.map((f) => f.cluster),
    );
    await afterReferenceChange(ctx, before, after, photo._id);
    await ctx.db.patch(run._id, { stored: run.stored + 1 });
    return "stored" as const;
  },
});

/**
 * `finish` (A7): geslaagd als niet elke aangeboden foto mislukte, en hij iets
 * claimde als er bij het begin werk openstond (A11, besluit 17).
 */
export const finishRun = internalMutation({
  args: { run: v.string() },
  returns: v.null(),
  handler: async (ctx, { run: key }) => {
    const run = await liveRun(ctx, key, false);
    if (!run) return null;
    const now = Date.now();
    const succeeded = (run.stored > 0 || run.failed === 0) && (run.workAtStart !== true || run.claimed > 0);
    await ctx.db.patch(run._id, {
      endedAt: now,
      lastSeenAt: now,
      finished: true,
      ...(succeeded ? { succeededAt: now } : {}),
    });
    return null;
  },
});

// --- de HTTP-routes (convex/http.ts) ------------------------------------------------------

const SECRET_HEADER = "X-Faces-Secret";

// Eén weigering voor elke oorzaak (invariant 11, A7.1): zelfde status, body en
// headers. Noemt geen geheim, env-var of header.
const refused = () => Response.json({ error: "Forbidden" }, { status: 403 });
const notFound = () => Response.json({ error: "Not found" }, { status: 404 });
const invalid = (error: string) => Response.json({ error }, { status: 400 });
const tooLarge = () => Response.json({ error: "body: groter dan 256 KiB" }, { status: 413 });
const notRunning = () => Response.json({ error: "not running" }, { status: 409 });

/**
 * Of het verzoek het geheim heeft. Weigert bij elke oorzaak: geen of een te
 * kort `FACES_SECRET`, geen `X-Faces-Secret`, een fout of onvolledig geheim
 * (ook met `Bearer ` ervoor), het geheim alleen in `Authorization`. De
 * vergelijking stopt niet vroeg. Er wordt niets van het verzoek bekeken.
 */
function hasAccess(request: Request): boolean {
  const expected = process.env.FACES_SECRET ?? "";
  const given = request.headers.get(SECRET_HEADER) ?? "";
  const equal = constantTimeEqual(given, expected);
  return equal && given.length > 0 && expected.length >= MIN_SECRET_LENGTH;
}

type Parsed = { ok: true; value: unknown } | { ok: false; response: Response };

/** De grootte (413) vóór de vorm (400); een kapotte body boven de grens is ook 413. */
async function readJson(request: Request): Promise<Parsed> {
  const declared = Number(request.headers.get("Content-Length") ?? "");
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return { ok: false, response: tooLarge() };
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await request.arrayBuffer());
  } catch {
    return { ok: false, response: invalid("body: niet volledig ontvangen") };
  }
  if (bytes.byteLength > MAX_BODY_BYTES) return { ok: false, response: tooLarge() };
  if (bytes.byteLength === 0) return { ok: true, value: {} };
  try {
    return { ok: true, value: JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) };
  } catch {
    return { ok: false, response: invalid("body: geen geldige JSON") };
  }
}

function isObject(x: unknown): x is Record<string, unknown> {
  return typeof x === "object" && x !== null && !Array.isArray(x);
}

function isId(x: unknown): x is string {
  return typeof x === "string" && x.length > 0 && x.length <= 200;
}

const finite = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const EPS = 1e-9;

function parseBox(x: unknown): Box | null {
  if (!isObject(x)) return null;
  const { x: bx, y, w, h } = x;
  if (!finite(bx) || !finite(y) || !finite(w) || !finite(h)) return null;
  if (bx < 0 || y < 0 || w <= 0 || h <= 0 || bx + w > 1 + EPS || y + h > 1 + EPS) return null;
  return { x: bx, y, w, h };
}

type ResultBody =
  | { runId: string; photoId: string; kind: "faces"; faces: Infer<typeof resultFace>[] }
  | { runId: string; photoId: string; kind: "error" };

/** A7: de vorm van een resultaat. De reden noemt nooit een waarde uit de body. */
function parseResult(raw: unknown): { ok: true; value: ResultBody } | { ok: false; error: string } {
  if (!isObject(raw)) return { ok: false, error: "body: geen object" };
  if (!isId(raw.runId)) return { ok: false, error: "runId: ontbreekt" };
  if (!isId(raw.photoId)) return { ok: false, error: "photoId: ontbreekt" };
  const base = { runId: raw.runId, photoId: raw.photoId };
  if ("error" in raw) {
    if ("faces" in raw || "model" in raw) return { ok: false, error: "error: niet samen met faces of model" };
    if (typeof raw.error !== "string" || raw.error.length > MAX_ERROR_LENGTH) {
      return { ok: false, error: `error: tekst van hooguit ${MAX_ERROR_LENGTH} tekens` };
    }
    return { ok: true, value: { ...base, kind: "error" } };
  }
  if (raw.model !== FACES_MODEL) return { ok: false, error: "model: ontbreekt of onbekend" };
  if (!Array.isArray(raw.faces)) return { ok: false, error: "faces: geen lijst" };
  if (raw.faces.length > MAX_FACES) return { ok: false, error: `faces: meer dan ${MAX_FACES}` };
  const faces: Infer<typeof resultFace>[] = [];
  for (let i = 0; i < raw.faces.length; i++) {
    const f: unknown = raw.faces[i];
    if (!isObject(f)) return { ok: false, error: `faces[${i}]: geen object` };
    const box = parseBox(f.box);
    if (!box) return { ok: false, error: `faces[${i}].box: ongeldig of buiten het beeld` };
    if (!finite(f.score) || f.score < 0 || f.score > 1) return { ok: false, error: `faces[${i}].score: niet tussen 0 en 1` };
    const e = f.embedding;
    if (!Array.isArray(e) || e.length !== DIM || !e.every(finite)) {
      return { ok: false, error: `faces[${i}].embedding: niet precies ${DIM} getallen` };
    }
    faces.push({ box, score: f.score, embedding: e as number[] });
  }
  return { ok: true, value: { ...base, kind: "faces", faces } };
}

/** `POST /faces/runs`: 200 `{ runId }`, of 409 als er al een run loopt. */
export async function facesRunsRoute(ctx: ActionCtx, request: Request): Promise<Response> {
  if (!hasAccess(request)) return refused();
  const body = await readJson(request);
  if (!body.ok) return body.response;
  // Loopt er al een run, dan meteen 409, zonder werk te zoeken. `startRun`
  // kijkt daarna nog eens in dezelfde transactie als het begin.
  if (await ctx.runQuery(internal.faces.runBusy, {})) return Response.json({ error: "busy" }, { status: 409 });
  // Besluit 17 (WP55 §A3): in stappen kijken of er werk is, ook achter duizenden foto's.
  let workAtStart = false;
  let cursor: WorkCursor | undefined;
  for (let step = 0; ; step++) {
    if (step >= MAX_STEPS) throw new Error("faces/runs: werk zoeken stopt niet");
    const ahead = await ctx.runQuery(internal.faces.workAhead, cursor ? { cursor } : {});
    if (ahead.found) workAtStart = true;
    if (ahead.found || ahead.next === null) break;
    cursor = ahead.next;
  }
  const started = await ctx.runMutation(internal.faces.startRun, { workAtStart });
  if ("busy" in started) return Response.json({ error: "busy" }, { status: 409 });
  return Response.json({ runId: started.runId }, { status: 200 });
}

/** `POST /faces/claim`: body `{ runId, limit? }`. */
export async function facesClaimRoute(ctx: ActionCtx, request: Request): Promise<Response> {
  if (!hasAccess(request)) return refused();
  const body = await readJson(request);
  if (!body.ok) return body.response;
  const raw = body.value;
  if (!isObject(raw) || !isId(raw.runId)) return invalid("runId: ontbreekt");
  let limit = CLAIM_DEFAULT;
  if (raw.limit !== undefined) {
    if (!finite(raw.limit) || !Number.isInteger(raw.limit) || raw.limit < 1) {
      return invalid("limit: geen geheel getal vanaf 1");
    }
    limit = Math.min(raw.limit, CLAIM_MAX);
  }
  // WP55 §A3: verder in een volgende transactie zolang een stap niets vond
  // en er nog werk kan zijn. Een leeg antwoord betekent dus: geen werk meer.
  const runId = raw.runId;
  let cursor: WorkCursor | undefined;
  for (let step = 0; ; step++) {
    if (step >= MAX_STEPS) throw new Error("faces/claim: werk zoeken stopt niet");
    const res = await ctx.runMutation(internal.faces.claimPhotos, { run: runId, limit, ...(cursor ? { cursor } : {}) });
    if (res === null) return notRunning();
    if (res.photos.length > 0 || res.next === null) return Response.json({ photos: res.photos }, { status: 200 });
    cursor = res.next;
  }
}

/** `GET /faces/image?run=…&photo=…`: de bytes van *groot*; al het andere dezelfde 404. */
export async function facesImageRoute(ctx: ActionCtx, request: Request): Promise<Response> {
  if (!hasAccess(request)) return refused();
  const params = new URL(request.url).searchParams;
  const run = params.get("run") ?? "";
  const photo = params.get("photo") ?? "";
  if (!isId(run) || !isId(photo)) return notFound();
  const storageId = await ctx.runMutation(internal.faces.imageFor, { run, photo });
  if (!storageId) return notFound();
  const blob = await ctx.storage.get(storageId);
  if (!blob) return notFound();
  return new Response(blob, {
    status: 200,
    headers: {
      "Content-Type": "image/jpeg",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

/** `POST /faces/result`: 200 `{ result: "stored" | "skipped" }`, 400 vorm, 413 te groot. */
export async function facesResultRoute(ctx: ActionCtx, request: Request): Promise<Response> {
  if (!hasAccess(request)) return refused();
  const body = await readJson(request);
  if (!body.ok) return body.response;
  const parsed = parseResult(body.value);
  if (!parsed.ok) return invalid(parsed.error);
  const value = parsed.value;
  let outcome: Infer<typeof resultOutcome> = { kind: "error" };
  if (value.kind === "faces") {
    // Buren in open groepjes (A4 Groepjes 1). Alleen een voorselectie: de
    // mutation kijkt na of ze nog open zijn en rekent de cosinus zelf.
    const near = new Set<Id<"faceEmbeddings">>();
    for (const f of value.faces) {
      const hits = await ctx.vectorSearch("faceEmbeddings", "by_open_embedding", {
        vector: f.embedding,
        limit: NEIGHBOURS,
        filter: (q) => q.eq("open", true),
      });
      for (const hit of hits) if (hit._score >= THRESHOLD - 0.05) near.add(hit._id);
    }
    outcome = { kind: "faces", faces: value.faces, near: [...near] };
  }
  const result = await ctx.runMutation(internal.faces.storeResult, {
    run: value.runId,
    photo: value.photoId,
    outcome,
  });
  return Response.json({ result }, { status: 200 });
}

/** `POST /faces/finish`: body `{ runId }`; 200, ook als de run al gestopt was. */
export async function facesFinishRoute(ctx: ActionCtx, request: Request): Promise<Response> {
  if (!hasAccess(request)) return refused();
  const body = await readJson(request);
  if (!body.ok) return body.response;
  const raw = body.value;
  if (!isObject(raw) || !isId(raw.runId)) return invalid("runId: ontbreekt");
  await ctx.runMutation(internal.faces.finishRun, { run: raw.runId });
  return Response.json({ ok: true }, { status: 200 });
}

// --- bewaking (A11, MON1) -------------------------------------------------------------------

/**
 * De regels voor de dagelijkse controle (convex/monitoring.ts,
 * collectDriftLines). Alleen met `FACES_SECRET` op de deployment: geen
 * geslaagde run in 48 uur, en foto's die drie keer mislukten voor hun huidige
 * stand. Altijd: kenmerken zonder lid die ouder zijn dan 31 dagen.
 *
 * WP55 §A5: leest geen hele tabellen. De telling van de kenmerken buiten de
 * schakelaar en de samenvatting van de groepjes komen uit de uitkomst van
 * hun controles in stappen.
 */
export async function faceDriftLines(ctx: { db: QueryCtx["db"] }): Promise<string[]> {
  const now = Date.now();
  const lines: string[] = [];
  if ((process.env.FACES_SECRET ?? "") !== "") {
    const last = await ctx.db
      .query("faceRuns")
      .withIndex("by_succeeded", (q) => q.gte("succeededAt", 0))
      .order("desc")
      .first();
    if (!last || now - last.succeededAt! > NO_SUCCESS_MS) {
      const when = last ? new Date(last.succeededAt!).toISOString() : "nooit";
      lines.push(`gezichtsherkenning: geen geslaagde run in 48 uur (laatste: ${when})`);
    }
    const failing = await ctx.db
      .query("faceScans")
      .withIndex("by_failures", (q) => q.gte("failures", MAX_ATTEMPTS))
      .collect();
    for (const scan of failing) {
      const photo = await ctx.db.get(scan.photoId);
      if (!photo || scan.failedOrientation !== orientationOf(photo)) continue;
      lines.push(`photos/${photo._id}: gezichten mislukt (${scan.failures} pogingen)`);
    }
  }
  // WP56 §A10 N3: gezichten die al meer dan twee uur op opnieuw indelen
  // wachten (de keten faalde, en ook het vangnet van elk uur). Via de index,
  // niet de hele tabel.
  const waiting = await ctx.db
    .query("faces")
    .withIndex("by_recheck", (q) => q.gte("recheck", 0).lt("recheck", now - RECHECK_STUCK_MS))
    .take(RECHECK_COUNT + 1);
  if (waiting.length > 0) {
    const count = waiting.length > RECHECK_COUNT ? `${RECHECK_COUNT}+` : `${waiting.length}`;
    lines.push(`opnieuw indelen: ${count} gezicht(en) wachten er al langer dan 2 uur op (faces:classifyPhotos)`);
  }
  // Heraudit N3: een toestemming die langer dan een uur op "wissen" staat
  // (FC1 blijft hangen); het lid kan dan niet aanzetten (A-keuze 17).
  for (const c of await ctx.db.query("faceConsents").collect()) {
    if (c.wiping !== true || now - (c.wipingSince ?? c.since) <= WIPE_STUCK_MS) continue;
    const since = new Date(c.wipingSince ?? c.since).toISOString();
    lines.push(`toestemming: wissen loopt al langer dan een uur voor lid ${c.userId} (sinds ${since})`);
  }
  // Besluit 20: kenmerken buiten een groep met de schakelaar aan, al meer dan
  // twee uur (FC2 loopt niet of FG1 bleef hangen). WP55 §A5: de telling komt
  // uit de controle in stappen (`checkSwitchedOff`); MON1 leest alleen zijn rij.
  lines.push(...(await switchCheckDriftLines(ctx.db, now)));
  // WP53 §A6: de samenvatting van de groepjes tegen een herberekening.
  lines.push(...(await clusterSummaryDriftLines(ctx, now)));
  const overdue = await ctx.db
    .query("faces")
    .withIndex("by_expires", (q) => q.gte("expiresAt", 0).lt("expiresAt", now - OVERDUE_MS))
    .collect();
  const kept = overdue.filter((f) => f.userId === undefined && f.hasEmbedding === true).length;
  if (kept > 0) {
    lines.push(`gezichtskenmerken: ${kept} gezicht(en) zonder lid langer dan 31 dagen bewaard (faces:forgetExpired)`);
  }
  return lines;
}

// --- de testfunctie (A9, intern) ----------------------------------------------------------------

/** Tellingen voor `npx convex run faces:status`. Geen kenmerken (invariant 12). */
export const status = internalQuery({
  args: {},
  returns: v.object({
    photos: v.number(),
    todo: v.number(),
    scanned: v.number(),
    failed: v.number(),
    faces: v.number(),
    assigned: v.number(),
    consenting: v.number(),
    openClusters: v.number(),
    unassignedWithEmbedding: v.number(),
    oldestUnassignedExpiresAt: v.union(v.number(), v.null()),
    notMember: v.number(),
    lastRun: v.union(
      v.null(),
      v.object({
        startedAt: v.number(),
        endedAt: v.union(v.number(), v.null()),
        finished: v.boolean(),
        succeeded: v.boolean(),
        claimed: v.number(),
        stored: v.number(),
        failed: v.number(),
        skipped: v.number(),
      }),
    ),
  }),
  handler: async (ctx) => {
    const photos = (await ctx.db.query("photos").collect()).filter((p) => !p.video);
    const scans = new Map((await ctx.db.query("faceScans").collect()).map((s) => [s.photoId, s]));
    let todo = 0;
    let scanned = 0;
    let failed = 0;
    for (const p of photos) {
      const s = scans.get(p._id);
      const o = orientationOf(p);
      if (s?.failedOrientation === o && s.failures >= MAX_ATTEMPTS) failed++;
      else if (!s || s.firstResultAt === undefined || s.orientation !== o || s.model !== FACES_MODEL || s.todo) todo++;
      if (s?.firstResultAt !== undefined) scanned++;
    }
    const faces = await ctx.db.query("faces").collect();
    const open = faces.filter((f) => f.userId === undefined && f.hasEmbedding === true);
    const expiries = open.map((f) => f.expiresAt ?? 0);
    const lastRun = await ctx.db.query("faceRuns").withIndex("by_started").order("desc").first();
    return {
      photos: photos.length,
      todo,
      scanned,
      failed,
      faces: faces.length,
      assigned: faces.filter((f) => f.userId !== undefined).length,
      consenting: (await ctx.db.query("faceConsents").collect()).length,
      openClusters: new Set(open.filter((f) => f.open === true).map((f) => f.cluster)).size,
      unassignedWithEmbedding: open.length,
      oldestUnassignedExpiresAt: expiries.length > 0 ? Math.min(...expiries) : null,
      notMember: faces.filter((f) => f.notMember === true).length,
      lastRun: lastRun
        ? {
            startedAt: lastRun.startedAt,
            endedAt: lastRun.endedAt ?? null,
            finished: lastRun.finished,
            succeeded: lastRun.succeededAt !== undefined,
            claimed: lastRun.claimed,
            stored: lastRun.stored,
            failed: lastRun.failed,
            skipped: lastRun.skipped,
          }
        : null,
    };
  },
});

/** De foto's van een lid voor de steekproef (gate-stap 1). Geen kenmerken. */
export const inspect = internalQuery({
  args: { userId: v.id("users") },
  returns: v.object({
    userId: v.id("users"),
    consent: v.boolean(),
    photos: v.array(
      v.object({
        photoId: v.id("photos"),
        albums: v.array(v.object({ albumId: v.id("albums"), name: v.string() })),
        takenAt: v.union(v.number(), v.null()),
        how: v.union(v.literal("auto"), v.literal("member"), v.literal("founder")),
        score: v.union(v.number(), v.null()),
      }),
    ),
  }),
  handler: async (ctx, { userId }) => {
    const out = [];
    for (const { photo, how, score } of await photosWith(ctx, userId)) {
      const aps = await ctx.db
        .query("albumPhotos")
        .withIndex("by_photo", (q) => q.eq("photoId", photo._id))
        .collect();
      const albums = [];
      for (const ap of aps) {
        const album = await ctx.db.get(ap.albumId);
        if (album) albums.push({ albumId: album._id, name: album.name });
      }
      out.push({ photoId: photo._id, albums, takenAt: photo.takenAt ?? null, how, score: score ?? null });
    }
    return { userId, consent: await hasConsent(ctx, userId), photos: out };
  },
});

/** De foto's voor de steekproef (zie `sample`), met het storage-id van *groot*. */
export const sampleItems = internalQuery({
  args: { userId: v.id("users"), limit: v.number() },
  returns: v.array(
    v.object({
      photoId: v.id("photos"),
      groot: v.union(v.id("_storage"), v.null()),
      orientation: v.number(),
      box: v.union(boxValidator, v.null()),
      how: v.union(v.literal("auto"), v.literal("member"), v.literal("founder")),
    }),
  ),
  handler: async (ctx, { userId, limit }) => {
    const out = [];
    for (const { photo, how } of (await photosWith(ctx, userId)).slice(0, limit)) {
      const decisions = await decisionsOf(ctx, photo._id);
      let box: Box | null = null;
      for (const f of await facesOfPhoto(ctx, photo._id)) {
        if ((await currentUserOfFace(ctx, f, decisions)) === userId) {
          box = { x: f.box.x, y: f.box.y, w: f.box.w, h: f.box.h };
          break;
        }
      }
      out.push({ photoId: photo._id, groot: photo.formats?.groot ?? null, orientation: orientationOf(photo), box, how });
    }
    return out;
  },
});

/**
 * Voor het steekproef-script (A9, gate-stap 1; scripts/wp43/steekproef.py):
 * van de nieuwste `limit` foto's van een lid de bytes van *groot* (base64), de
 * stand en de plek van zijn gezicht (in ruwe pixels). Intern, dus alleen met
 * `npx convex run` (dashboard-rechten). Geen kenmerken en geen storage-link
 * (besluit 17): deze action leest de bytes zelf.
 */
const sampleOut = v.object({
  photoId: v.id("photos"),
  image: v.union(v.string(), v.null()),
  orientation: v.number(),
  box: v.union(boxValidator, v.null()),
  how: v.union(v.literal("auto"), v.literal("member"), v.literal("founder")),
});
type SampleItem = {
  photoId: Id<"photos">;
  groot: Id<"_storage"> | null;
  orientation: number;
  box: Box | null;
  how: How;
};

export const sample = internalAction({
  args: { userId: v.id("users"), limit: v.optional(v.number()) },
  returns: v.array(sampleOut),
  handler: async (ctx, { userId, limit }): Promise<Infer<typeof sampleOut>[]> => {
    // R3: hooguit 10 foto's per aanroep.
    const n = Math.max(1, Math.min(10, Math.floor(limit ?? 10)));
    const items: SampleItem[] = await ctx.runQuery(internal.faces.sampleItems, { userId, limit: n });
    const out: Infer<typeof sampleOut>[] = [];
    for (const { groot, ...rest } of items) {
      const blob = groot ? await ctx.storage.get(groot) : null;
      out.push({ ...rest, image: blob ? base64(new Uint8Array(await blob.arrayBuffer())) : null });
    }
    return out;
  },
});

function base64(bytes: Uint8Array): string {
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(text);
}
