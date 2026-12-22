import { ConvexError, v } from "convex/values";
import { paginationOptsValidator } from "convex/server";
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
import { requireCurrentUser } from "./users";
import { getMembership, NOT_MEMBER, refuse } from "./groups";
import { requireWebmaster } from "./lib/auth";
import { canAccessPhoto } from "./lib/photoAccess";
import {
  allFlagFields,
  hasFormatsField,
  ownFlagFields,
  photo as photoShape,
  photoFields,
  pick,
  publicProfile,
  publicProfileFields,
  videoField,
} from "./lib/shapes";
import { avatarFieldsOf } from "./lib/profilePhoto";
import { removeOriginalsOfPhoto } from "./lib/filmOriginals";
import { removeFacesOfPhoto, scanAfterRotate } from "./lib/faceCascade";
import { touchPhoto } from "./lib/clusterSummaries";
import { PLACE_NAME_RETRY_DELAYS_MS, lookupPlaceName } from "./lib/placeName";
import { hasCompleteFormats, photoView, videoView } from "./lib/formatSet";
import {
  applyOrientation,
  rotationSwapsDimensions,
} from "./lib/exifOrientation";

const DAY_MS = 24 * 60 * 60 * 1000;
const FLAG_DELETE_DAYS = 14;
const DENY_DELETE_DAYS = 7;
/** WP20 A-invariant 7: de webmaster leest de reden; de publieke API begrenst hem. */
const FLAG_REASON_MAX_LENGTH = 500;
/**
 * WP20 besluit 6, S2: ondergrens voor index-ranges op flaggedAt. Elke
 * flaggedAt is een tijdstip (ms sinds 1970, ook gemigreerde meldingen); een
 * rij zonder flaggedAt valt eronder.
 */
const FLAGGED_AT_MIN = 0;
/**
 * De controle na de upload: zoveel later kijkt `retryFormatsIfMissing` of de
 * formaten er zijn. Ruim binnen het uur van de integriteits-check
 * (`FORMATS_GRACE_MS` in monitoring.ts), zodat een herkansing die slaagt geen
 * melding geeft.
 */
export const FORMATS_RETRY_DELAY_MS = 15 * 60 * 1000;

// WP23: foto-toegang (definitie in lib/photoAccess). Eén error voor "foto
// bestaat niet" en "geen toegang" (invariant 4).
const NO_PHOTO_ACCESS = "Geen toegang tot deze foto";

export async function requirePhotoAccess(
  ctx: QueryCtx,
  photoId: Id<"photos">,
): Promise<{ user: Doc<"users">; photo: Doc<"photos"> }> {
  const user = await requireCurrentUser(ctx);
  const photo = await ctx.db.get(photoId);
  if (!photo || !(await canAccessPhoto(ctx, user._id, photo))) {
    throw new Error(NO_PHOTO_ACCESS);
  }
  return { user, photo };
}

// WP17a invariant 7: de foto-reads achter het detail geven bij geen toegang
// en bij een onbekende of gewiste foto dezelfde ConvexError met code
// NOT_MEMBER (zoals de album- en groep-reads). Mutations houden
// requirePhotoAccess.
async function requirePhotoAccessForRead(
  ctx: QueryCtx,
  photoId: Id<"photos">,
): Promise<{ user: Doc<"users">; photo: Doc<"photos"> }> {
  const user = await requireCurrentUser(ctx);
  const photo = await ctx.db.get(photoId);
  if (!photo || !(await canAccessPhoto(ctx, user._id, photo))) {
    throw new ConvexError(NOT_MEMBER);
  }
  return { user, photo };
}

// Cat-1 join-on-read: photo + owner data, vervangt denormalized
// user-velden op photos uit DynamoDB. Cascade matrix row U3.
// WP23: owner als publiek profiel (geen email/subject).
export const getWithOwner = query({
  args: { photoId: v.id("photos") },
  returns: v.object({ ...photoFields, ...hasFormatsField, ...videoField, owner: v.union(publicProfile, v.null()) }),
  handler: async (ctx, { photoId }) => {
    const { photo } = await requirePhotoAccessForRead(ctx, photoId);
    const owner = await ctx.db.get(photo.ownerId);
    return {
      ...(await photoView(ctx, photo)),
      owner: owner
        ? { ...pick(owner, publicProfileFields), ...(await avatarFieldsOf(ctx, owner)) }
        : null,
    };
  },
});

export const getById = query({
  args: { photoId: v.id("photos") },
  returns: photoShape,
  handler: async (ctx, { photoId }) => {
    const { photo } = await requirePhotoAccessForRead(ctx, photoId);
    return await photoView(ctx, photo);
  },
});

// WP23: alleen eigen foto's. Een andere ownerId geeft een lege lijst; geen
// scherm toont foto's van een ander per eigenaar.
export const listByOwner = query({
  args: { ownerId: v.id("users") },
  returns: v.array(photoShape),
  handler: async (ctx, { ownerId }) => {
    const user = await requireCurrentUser(ctx);
    if (ownerId !== user._id) return [];
    const rows = await ctx.db
      .query("photos")
      .withIndex("by_owner", (q) => q.eq("ownerId", ownerId))
      .collect();
    return await Promise.all(rows.map((p) => photoView(ctx, p)));
  },
});

// WP17c: Mijn foto's. Alleen foto's van de caller (geen user-id als arg),
// nieuwste upload eerst (A-keuze 1); bij dezelfde uploaddatum de vaste
// volgorde van de index. Met `withoutAlbum` alleen de foto's zonder enige
// publicatie (A-keuze 2): dat filter loopt ná het bladeren, dus een pagina
// kan kleiner zijn dan gevraagd (nooit groter), en bladeren blijft volledig.
export const listMine = query({
  args: {
    paginationOpts: paginationOptsValidator,
    withoutAlbum: v.optional(v.boolean()),
  },
  returns: v.object({
    page: v.array(photoShape),
    isDone: v.boolean(),
    continueCursor: v.string(),
    splitCursor: v.optional(v.union(v.string(), v.null())),
    pageStatus: v.optional(
      v.union(
        v.literal("SplitRecommended"),
        v.literal("SplitRequired"),
        v.null(),
      ),
    ),
  }),
  handler: async (ctx, { paginationOpts, withoutAlbum }) => {
    const user = await requireCurrentUser(ctx);
    const result = await ctx.db
      .query("photos")
      .withIndex("by_owner_and_createdAt", (q) => q.eq("ownerId", user._id))
      .order("desc")
      .paginate(paginationOpts);
    const rows = withoutAlbum
      ? (
          await Promise.all(
            result.page.map(async (p) => {
              const ap = await ctx.db
                .query("albumPhotos")
                .withIndex("by_photo", (q) => q.eq("photoId", p._id))
                .first();
              return ap ? null : p;
            }),
          )
        ).filter((p): p is Doc<"photos"> => p !== null)
      : result.page;
    return {
      ...result,
      page: await Promise.all(rows.map((p) => photoView(ctx, p))),
    };
  },
});

/**
 * Test fixture helper voor photo creation met client-parsed EXIF args.
 * Productie-flow gaat via POST /upload (httpAction in convex/http.ts) met
 * server-mediated EXIF extractie en geocoding. Deze mutation wordt momenteel
 * door tests gebruikt als fixture om photo records te creëren zonder de hele
 * upload-pipeline te doorlopen.
 *
 * NB: Photo-limit gate gebruikt typed sentinel "PHOTO_LIMIT_REACHED" voor
 * consistency met createFromUploadInternal. Match exact ===, niet substring.
 *
 * WP24 invariant 8: intern, want een publieke variant maakte de caller
 * eigenaar van elk beeld-id dat hij kende. Eigenaar blijft de ingelogde
 * caller (fixtures roepen hem via withUser aan). Geen beeld-gate hier: er
 * komt geen user-input binnen.
 */
// P6: photo create increments user.photoCount (cat-2 transactional aggregate).
export const create = internalMutation({
  args: {
    storageId: v.id("_storage"),
    filename: v.optional(v.string()),
    mimeType: v.optional(v.string()),
    width: v.optional(v.number()),
    height: v.optional(v.number()),
    takenAt: v.optional(v.number()),
    latitude: v.optional(v.number()),
    longitude: v.optional(v.number()),
    locationLabel: v.optional(v.string()),
  },
  returns: v.id("photos"),
  handler: async (ctx, args) => {
    const user = await requireCurrentUser(ctx);

    if (user.photoCount >= user.photoLimit) {
      throw new Error("PHOTO_LIMIT_REACHED");
    }

    const photoId = await ctx.db.insert("photos", {
      ownerId: user._id,
      storageId: args.storageId,
      filename: args.filename,
      mimeType: args.mimeType,
      width: args.width,
      height: args.height,
      takenAt: args.takenAt,
      latitude: args.latitude,
      longitude: args.longitude,
      locationLabel: args.locationLabel,
      createdAt: Date.now(),
    });

    await ctx.db.patch(user._id, { photoCount: user.photoCount + 1 });

    return photoId;
  },
});

// Internal mutation aangeroepen door POST /upload (convex/http.ts) na
// ctx.storage.store(blob). Maakt een minimal photo record en queue't
// extractMetadata voor server-side EXIF-parsing + geocoding.
//
// Audit-cyclus-1: deze mutation patcht óók de reservation naar status=
// "completed" in dezelfde transactie als de photo-insert. Atomair: een
// commit-failure laat geen window open waarin photo bestaat maar
// reservation nog in_progress is. De httpAction passeert de reservationId.
//
// Geen idempotency-check hier: die zit in de httpAction (reserve mutation
// pre-flight). Auth + ownerId-resolutie ook in de httpAction.
//
// P6: increment user.photoCount + photoLimit-gate. Typed sentinel
// "PHOTO_LIMIT_REACHED" laat de httpAction storage-blob + reservation
// opruimen.
//
// WP18 A-keuze 1: met `albumId` komen de foto en zijn plek in het album in
// deze ene transactie, of geen van beide. Het lidmaatschap wordt hier
// opnieuw getoetst (de httpAction toetste vóór reservering en opslag); is het
// weg, dan de sentinel "NO_ALBUM_ACCESS" en ruimt de httpAction op. De
// uploader is de toevoeger; `addedAt` laat de teller bij de andere leden
// oplopen (AP1).
// WP18 A-keuze 2 en vraag 2: `takenAt`, `latitude` en `longitude` uit de
// headers. `extractMetadata` overschrijft ze alleen met waarden uit het
// bestand zelf (`patchMetadata` slaat ontbrekende velden over).
//
// WP18 A-invariant 23: de reservering moet er nog zijn en "nog bezig" staan.
// Een late stap van een poging waarvan de reservering verlopen is (een
// herhaling kreeg een verse), maakt geen tweede foto: sentinel
// "RESERVATION_GONE", de httpAction ruimt het beeld op en geeft 409.
export const UPLOAD_NO_ALBUM_ACCESS = "NO_ALBUM_ACCESS";
export const UPLOAD_RESERVATION_GONE = "RESERVATION_GONE";

export const createFromUploadInternal = internalMutation({
  args: {
    storageId: v.id("_storage"),
    ownerId: v.id("users"),
    reservationId: v.id("uploadIdempotency"),
    filename: v.optional(v.string()),
    mimeType: v.optional(v.string()),
    albumId: v.optional(v.id("albums")),
    takenAt: v.optional(v.number()),
    latitude: v.optional(v.number()),
    longitude: v.optional(v.number()),
  },
  returns: v.id("photos"),
  handler: async (
    ctx,
    {
      storageId,
      ownerId,
      reservationId,
      filename,
      mimeType,
      albumId,
      takenAt,
      latitude,
      longitude,
    },
  ) => {
    const reservation = await ctx.db.get(reservationId);
    if (
      !reservation ||
      reservation.ownerId !== ownerId ||
      reservation.status !== "in_progress"
    ) {
      throw new Error(UPLOAD_RESERVATION_GONE);
    }

    const user = await ctx.db.get(ownerId);
    // WP29 A-invariant 1: geen nieuwe foto als het account wordt verwijderd.
    if (!user || user.deletion) throw new Error("User bestaat niet");
    if (user.photoCount >= user.photoLimit) {
      // Audit-cyclus-1: typed sentinel string i.p.v. Nederlandstalige
      // "limiet"-substring match in de http handler.
      throw new Error("PHOTO_LIMIT_REACHED");
    }

    let album: Doc<"albums"> | null = null;
    if (albumId) {
      album = await ctx.db.get(albumId);
      const membership = album
        ? await getMembership(ctx, ownerId, album.groupId)
        : null;
      if (!album || !membership) throw new Error(UPLOAD_NO_ALBUM_ACCESS);
    }

    const now = Date.now();
    const photoId = await ctx.db.insert("photos", {
      ownerId,
      storageId,
      filename,
      mimeType,
      takenAt,
      latitude,
      longitude,
      createdAt: now,
    });

    await ctx.db.patch(ownerId, { photoCount: user.photoCount + 1 });

    if (album) {
      await ctx.db.insert("albumPhotos", {
        albumId: album._id,
        photoId,
        groupId: album.groupId,
        addedAt: now,
        addedBy: ownerId,
      });
    }

    await ctx.db.patch(reservationId, {
      status: "completed",
      photoId,
      completedAt: now,
    });

    await ctx.scheduler.runAfter(0, internal.photoMetadata.extractMetadata, {
      photoId,
    });
    // WP25 invariant 2: de formaten (en de stand uit het bestand, A-inv. 12)
    // komen kort na de upload, ongeacht wie uploadt.
    await ctx.scheduler.runAfter(0, internal.photoFormats.makeFormats, {
      photoId,
    });
    // Herkansing: een latere controle, los van de eerste poging, zodat hij
    // ook loopt als die action halverwege afbrak (geheugen, timeout).
    await ctx.scheduler.runAfter(FORMATS_RETRY_DELAY_MS, internal.photos.retryFormatsIfMissing, {
      photoId,
    });

    return photoId;
  },
});

// Owner-only update — manuele EXIF-correctie. Strict subset van velden, owner
// check binnen. WP17d A-invariant 4: geen plek en geen plaatsnaam meer; die
// zet alleen `setLocation` (de validator weigert de velden).
export const update = mutation({
  args: {
    photoId: v.id("photos"),
    width: v.optional(v.number()),
    height: v.optional(v.number()),
    takenAt: v.optional(v.number()),
  },
  handler: async (ctx, { photoId, ...rest }) => {
    const user = await requireCurrentUser(ctx);
    const photo = await ctx.db.get(photoId);
    if (!photo) throw new Error("Foto bestaat niet");
    if (photo.ownerId !== user._id) {
      throw new Error("Alleen eigenaar kan foto wijzigen");
    }

    const patch: Partial<Doc<"photos">> = {};
    for (const k of ["width", "height", "takenAt"] as const) {
      if (rest[k] !== undefined) (patch[k] as unknown) = rest[k];
    }
    if (Object.keys(patch).length > 0) await ctx.db.patch(photoId, patch);
  },
});

// ── WP17d: de plek van een foto ──────────────────────────────────────

const spot = v.object({ latitude: v.number(), longitude: v.number() });

/** Beide coördinaten, of null. Een halve plek telt niet als plek. */
function spotOf(photo: Doc<"photos">): { latitude: number; longitude: number } | null {
  return photo.latitude !== undefined && photo.longitude !== undefined
    ? { latitude: photo.latitude, longitude: photo.longitude }
    : null;
}

// Eigenaar-poort voor de plek (A-invariant 2 en 3): een foto van een ander,
// ook met toegang, een onbekende en een gewiste foto geven dezelfde
// NOT_PHOTO_OWNER. Geen bestaans-orakel.
async function requirePhotoOwner(
  ctx: QueryCtx,
  photoId: Id<"photos">,
): Promise<Doc<"photos">> {
  const user = await requireCurrentUser(ctx);
  const photo = await ctx.db.get(photoId);
  if (!photo || photo.ownerId !== user._id) refuse("NOT_PHOTO_OWNER");
  return photo;
}

// WP17d A-invariant 2: de exacte plek van een eigen foto, voor "Locatie
// wijzigen" (ook vanuit Mijn foto's, waar geen album is).
export const getLocation = query({
  args: { photoId: v.id("photos") },
  returns: v.union(spot, v.null()),
  handler: async (ctx, { photoId }) => {
    const photo = await requirePhotoOwner(ctx, photoId);
    return spotOf(photo);
  },
});

function validSpot(s: { latitude: number; longitude: number }): boolean {
  return (
    Number.isFinite(s.latitude) &&
    Number.isFinite(s.longitude) &&
    s.latitude >= -90 &&
    s.latitude <= 90 &&
    s.longitude >= -180 &&
    s.longitude <= 180
  );
}

// WP17d A-invariant 3: het enige pad voor de plek. Alleen de eigenaar, en die
// check komt vóór de waarden. Een nieuwe plek wist meteen de oude plaatsnaam;
// de nieuwe komt van Geoapify, na deze mutation. `null` haalt plek en
// plaatsnaam weg.
export const setLocation = mutation({
  args: { photoId: v.id("photos"), location: v.union(spot, v.null()) },
  returns: v.null(),
  handler: async (ctx, { photoId, location }) => {
    await requirePhotoOwner(ctx, photoId);
    if (location === null) {
      await ctx.db.patch(photoId, {
        latitude: undefined,
        longitude: undefined,
        locationLabel: undefined,
      });
      return null;
    }
    if (!validSpot(location)) refuse("LOCATION_INVALID");
    const { latitude, longitude } = location;
    await ctx.db.patch(photoId, { latitude, longitude, locationLabel: undefined });
    await ctx.scheduler.runAfter(0, internal.photos.labelLocation, {
      photoId,
      latitude,
      longitude,
    });
    return null;
  },
});

// De plaatsnaam bij een nieuwe of gewijzigde plek. De dienst faalt: geen
// plaatsnaam en geen fout (de plek blijft), wel een volgende poging.
// `attempt` telt de herkansingen; afwezig is de eerste poging.
export const labelLocation = internalAction({
  args: {
    photoId: v.id("photos"),
    latitude: v.number(),
    longitude: v.number(),
    attempt: v.optional(v.number()),
  },
  returns: v.null(),
  handler: async (ctx, { attempt = 0, ...spot }) => {
    // Foto gewist of plek gewijzigd of weggehaald: niets meer opvragen.
    const photo: Doc<"photos"> | null = await ctx.runQuery(internal.photos.getByIdInternal, {
      photoId: spot.photoId,
    });
    if (photo?.latitude !== spot.latitude || photo.longitude !== spot.longitude) return null;
    const place = await lookupPlaceName(spot.latitude, spot.longitude);
    if (place.kind === "found") {
      await ctx.runMutation(internal.photos.applyLocationLabel, { ...spot, label: place.label });
    } else if (place.kind === "failed") {
      const delay = PLACE_NAME_RETRY_DELAYS_MS[attempt];
      if (delay !== undefined) {
        await ctx.scheduler.runAfter(delay, internal.photos.labelLocation, { ...spot, attempt: attempt + 1 });
      }
    }
    return null;
  },
});

/** Per ronde hoogstens zoveel foto's: ruim onder de gratis 3.000 aanvragen per dag. */
export const PLACE_NAMES_PER_ROUND = 1000;
/** Geoapify staat 5 aanvragen per seconde toe: 5 tegelijk, dan 2 seconden rust. */
const PLACE_NAMES_PER_STEP = 5;
const PLACE_NAMES_STEP_DELAY_MS = 2000;

/** Foto's en filmpjes met een plek maar zonder plaatsnaam. */
export const withoutPlaceName = internalQuery({
  args: {},
  returns: v.array(v.id("photos")),
  handler: async (ctx) => {
    const photos = await ctx.db
      .query("photos")
      .withIndex("by_label_and_latitude", (q) => q.eq("locationLabel", undefined).gte("latitude", -90))
      .take(PLACE_NAMES_PER_ROUND);
    return photos.filter((p) => p.longitude !== undefined).map((p) => p._id);
  },
});

/**
 * Dagelijkse cron: ontbrekende plaatsnamen alsnog invullen, in stappen.
 * Zonder `photoIds` begint een nieuwe ronde. Antwoordt de dienst een hele stap
 * lang niet, dan stopt de ronde tot de volgende dag. Een plek zonder plaats
 * (op zee) wordt elke dag opnieuw gevraagd; dat zijn er weinig.
 */
export const fillMissingPlaceNames = internalAction({
  args: { photoIds: v.optional(v.array(v.id("photos"))) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const photoIds: Id<"photos">[] = args.photoIds ?? (await ctx.runQuery(internal.photos.withoutPlaceName, {}));
    const step = photoIds.slice(0, PLACE_NAMES_PER_STEP);
    const rest = photoIds.slice(PLACE_NAMES_PER_STEP);
    const kinds = await Promise.all(
      step.map(async (photoId) => {
        const photo: Doc<"photos"> | null = await ctx.runQuery(internal.photos.getByIdInternal, { photoId });
        if (photo?.latitude === undefined || photo.longitude === undefined || photo.locationLabel) return "done";
        const { latitude, longitude } = photo;
        const place = await lookupPlaceName(latitude, longitude);
        if (place.kind === "found") {
          await ctx.runMutation(internal.photos.applyLocationLabel, {
            photoId,
            latitude,
            longitude,
            label: place.label,
          });
        }
        return place.kind;
      }),
    );
    if (rest.length === 0) return null;
    if (kinds.every((kind) => kind === "failed")) {
      console.error(`[placeName] ronde gestopt: geen antwoord; nog ${photoIds.length} zonder plaatsnaam`);
      return null;
    }
    await ctx.scheduler.runAfter(PLACE_NAMES_STEP_DELAY_MS, internal.photos.fillMissingPlaceNames, {
      photoIds: rest,
    });
    return null;
  },
});

// Een late plaatsnaam hoort bij een plek die niet meer geldt (gewijzigd,
// weggehaald, of de foto is weg): niet bewaren.
export const applyLocationLabel = internalMutation({
  args: {
    photoId: v.id("photos"),
    latitude: v.number(),
    longitude: v.number(),
    label: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, { photoId, latitude, longitude, label }) => {
    const photo = await ctx.db.get(photoId);
    if (!photo || photo.latitude !== latitude || photo.longitude !== longitude) return null;
    await ctx.db.patch(photoId, { locationLabel: label });
    return null;
  },
});

// Internal helper: doet de volle cascade voor één photo. Aangeroepen
// door photos.remove (na auth check) en door users.deleteSelf voor
// transitieve cascade door alle photos van de user heen.
//
// Cascade matrix rows P3, P4, P5, P7 + storage cleanup queue (U7).
export async function internalRemovePhoto(
  ctx: MutationCtx,
  photoId: Id<"photos">,
): Promise<void> {
  const photo = await ctx.db.get(photoId);
  if (!photo) return;

  // P3: cascade albumPhotos die naar deze photo verwijzen
  const aps = await ctx.db
    .query("albumPhotos")
    .withIndex("by_photo", (q) => q.eq("photoId", photoId))
    .collect();
  for (const ap of aps) await ctx.db.delete(ap._id);

  // WP18 A-invariant 22: de upload-reservering die naar deze foto wijst.
  // Anders meldt de integriteitscheck een dangling photoId, en geeft een
  // herhaling met die upload-id een foto die niet meer bestaat.
  // A-invariant 26: alleen de reservering(en) van deze foto lezen, niet alle
  // van de eigenaar; anders leest `users.deleteSelf` foto's × uploads.
  const reservations = await ctx.db
    .query("uploadIdempotency")
    .withIndex("by_photo", (q) => q.eq("photoId", photoId))
    .collect();
  for (const r of reservations) await ctx.db.delete(r._id);

  // P5: cover-ref cleanup. Oude AWS handler gebruikte coverIndex GSI (zie
  // /blob-images-api/handlersDBstreams/photoDelToCover.js + dynamodb-lib-photo.js
  // listPhotoCovers). Bewust gedowngrade naar full-scan bij huidige schaal
  // (~16 users, tientallen groups/albums). TODO: by_cover index bij groei.
  const groups = await ctx.db.query("groups").collect();
  for (const g of groups) {
    if (g.coverPhotoId === photoId) {
      await ctx.db.patch(g._id, { coverPhotoId: undefined });
    }
  }
  const albums = await ctx.db.query("albums").collect();
  for (const a of albums) {
    if (a.coverPhotoId === photoId) {
      await ctx.db.patch(a._id, { coverPhotoId: undefined });
    }
  }
  // WP17b A-keuze 1: ook elke profielfoto die het beeld van deze foto is, van
  // elke user (v1 deed dat ook). Het beeld gaat hieronder uit storage, dus de
  // profielfoto zou anders naar niets wijzen. Full-scan zoals hierboven.
  const users = await ctx.db.query("users").collect();
  for (const u of users) {
    if (u.profilePhotoStorageId === photo.storageId) {
      await ctx.db.patch(u._id, { profilePhotoStorageId: undefined });
    }
  }

  // P7: decrement owner.photoCount (eigenaar kan al gedeleted zijn als
  // we vanuit users.deleteSelf komen — dan slaan we 'm gewoon over).
  const owner = await ctx.db.get(photo.ownerId);
  if (owner) {
    await ctx.db.patch(photo.ownerId, {
      photoCount: Math.max(0, owner.photoCount - 1),
    });
  }

  // U7-style storage cleanup (best-effort async). WP25 invariant 8: de
  // formaten gaan mee; het origineel en de formaten zijn van deze foto alleen.
  await ctx.scheduler.runAfter(0, internal.photos.cleanupStorage, {
    storageIds: [photo.storageId, ...formatStorageIds(photo)],
  });
  // WP37 invariant 6, A-invariant 21: een filmpje gaat ook uit R2. Elk wis-pad
  // (remove, removeFlagged, de ronde na 14 dagen, account verwijderen) komt
  // hier langs. Mislukt R2, dan is de rij toch weg; de dagelijkse R2-check
  // ziet het wees-object.
  if (photo.video) {
    await ctx.scheduler.runAfter(0, internal.videos.deleteObjects, { keys: [photo.video.key] });
    // WP38 besluit 16: het filmpje in het album verwijderen haalt ook het
    // origineel weg (rij, object en open upload in R2). "Uit album" niet.
    await removeOriginalsOfPhoto(ctx, photoId);
  }

  // WP43 P12 (invariant 16): de gezichten, de verwerking en de beslissingen
  // van deze foto. Was een gezicht een referentie, dan worden de foto's van
  // dat lid opnieuw beoordeeld (A4.4).
  await removeFacesOfPhoto(ctx, photoId);

  await ctx.db.delete(photoId);
}

export const remove = mutation({
  args: { photoId: v.id("photos") },
  handler: async (ctx, { photoId }) => {
    const user = await requireCurrentUser(ctx);
    const photo = await ctx.db.get(photoId);
    if (!photo) throw new Error("Foto bestaat niet");
    if (photo.ownerId !== user._id) {
      throw new Error("Alleen eigenaar kan foto verwijderen");
    }
    await internalRemovePhoto(ctx, photoId);
  },
});

// WP8 (EXIF-only): roteer/spiegel een foto door `exifOrientation` te
// herberekenen via de canonieke 8-staat-arithmetiek (convex/lib/exifOrientation).
// Geen pixel-manipulatie: het bestand (`storageId`) en alle nevenstaat blijven
// onaangeroerd. Een 90°/270°-rotatie wisselt `width`/`height` in dezelfde
// transactie zodat de DB-row consistent blijft.
//
// Delta-semantiek: elke call past de transformatie één keer toe bovenop de
// bestaande oriëntatie (rotate(90)×2 = 180°; rotate(90)→rotate(270) = terug).
// Géén idempotency.
//
// Auth (A3-verstrakking t.o.v. v1): owner OF group-admin van een group waarin de
// foto via albumPhotos gepubliceerd staat. Geen webmaster-bypass, geen
// member-zonder-admin. Owner-check eerst; group-walk alleen als de caller niet
// de owner is.
export const rotate = mutation({
  args: {
    photoId: v.id("photos"),
    rotation: v.union(
      v.literal(0),
      v.literal(90),
      v.literal(180),
      v.literal(270),
    ),
    flipY: v.boolean(),
  },
  handler: async (ctx, { photoId, rotation, flipY }) => {
    const user = await requireCurrentUser(ctx);
    const photo = await ctx.db.get(photoId);
    if (!photo) throw new Error("Foto bestaat niet");

    if (photo.ownerId !== user._id) {
      // A9: group-admin-pad. albumPhotos draagt groupId direct (gedupliceerd),
      // dus geen album-hop nodig. Admin in één publicatie-group volstaat.
      const aps = await ctx.db
        .query("albumPhotos")
        .withIndex("by_photo", (q) => q.eq("photoId", photoId))
        .collect();
      const groupIds = [...new Set(aps.map((ap) => ap.groupId))];
      let isAdmin = false;
      for (const groupId of groupIds) {
        const membership = await ctx.db
          .query("memberships")
          .withIndex("by_user_and_group", (q) =>
            q.eq("userId", user._id).eq("groupId", groupId),
          )
          .unique();
        if (membership?.role === "admin") {
          isAdmin = true;
          break;
        }
      }
      if (!isAdmin) {
        throw new Error("Alleen eigenaar of group-admin kan foto roteren");
      }
    }
    // WP37 A-invariant 16: een filmpje draait niet (de poster zou anders anders
    // staan dan het filmpje). Na de rechten-check, zodat het geen orakel is.
    if (photo.video) throw new Error("Een filmpje kan niet gedraaid worden");

    const patch: Partial<Doc<"photos">> = {
      exifOrientation: applyOrientation(photo.exifOrientation, rotation, flipY),
    };
    if (rotationSwapsDimensions(rotation)) {
      patch.width = photo.height;
      patch.height = photo.width;
    }
    await ctx.db.patch(photoId, patch);
    // WP43 P8 (invariant 16): een andere stand, dus opnieuw door de service.
    await scanAfterRotate(ctx, photoId, patch.exifOrientation);
  },
});

// U7: best-effort storage cleanup voor photos die door cascade
// (users.deleteSelf, photos.remove) verwijderd zijn. Mutation is
// transactioneel; deze action draait erna en kan idempotent gefaald
// worden. Orphans in storage worden door integrity check opgemerkt.
export const cleanupStorage = internalAction({
  args: { storageIds: v.array(v.id("_storage")) },
  handler: async (ctx, { storageIds }) => {
    for (const id of storageIds) {
      try {
        await ctx.storage.delete(id);
      } catch {
        // Best-effort. Volgende integrity-check ruimt deze op.
      }
    }
  },
});

// Internal patch-helper voor extractMetadata. Action kan niet direct
// ctx.db.patch doen, dus delegate via een internal mutation. No-op als
// photo intussen verwijderd is (cleanup-race). Geen `exifOrientation`: die
// zet alleen `attachFormats`, samen met de formaten (WP25 A-invariant 12).
//
// WP17d besluit 4 (A-invariant 3): `seen` is de plek die extractMetadata op de
// rij las, vóór de vraag om de plaatsnaam. Heeft de eigenaar de plek in dat venster
// gewijzigd of weggehaald, dan schrijft deze patch geen plek en geen
// plaatsnaam: die horen bij een plek die niet meer geldt. `setLocation` vraagt
// zelf de plaatsnaam van de nieuwe plek aan.
export const patchMetadata = internalMutation({
  args: {
    photoId: v.id("photos"),
    width: v.optional(v.number()),
    height: v.optional(v.number()),
    takenAt: v.optional(v.number()),
    latitude: v.optional(v.number()),
    longitude: v.optional(v.number()),
    locationLabel: v.optional(v.string()),
    seen: v.optional(
      v.object({
        latitude: v.optional(v.number()),
        longitude: v.optional(v.number()),
      }),
    ),
  },
  handler: async (ctx, { photoId, seen, ...rest }) => {
    const photo = await ctx.db.get(photoId);
    if (!photo) return;
    const placeMoved =
      seen !== undefined &&
      (photo.latitude !== seen.latitude || photo.longitude !== seen.longitude);
    const patch: Partial<Doc<"photos">> = {};
    for (const k of [
      "width",
      "height",
      "takenAt",
      "latitude",
      "longitude",
      "locationLabel",
    ] as const) {
      if (placeMoved && (k === "latitude" || k === "longitude" || k === "locationLabel")) continue;
      if (rest[k] !== undefined) (patch[k] as unknown) = rest[k];
    }
    if (Object.keys(patch).length > 0) {
      await ctx.db.patch(photoId, patch);
    }
  },
});

// `extractMetadata` internalAction is verhuisd naar `convex/photoMetadata.ts`
// met `"use node";` directive (WP7-gate fix 2026-05-18 — exif-parser vereist
// Node's Buffer-global die ontbreekt in Convex isolate-runtime). Scheduler-
// call in `createFromUploadInternal` r.153 wijst nu naar
// `internal.photoMetadata.extractMetadata`. `isHeicLike` helper is mee-
// verhuisd; `patchMetadata`, `getByIdInternal` en `reverseGeocode` blijven
// hier (mutations + isolate-actions).

// ── WP25: formaten ───────────────────────────────────────────────────

/** De storage-objecten van de formaten van een foto (leeg zonder formaten). */
export function formatStorageIds(photo: Doc<"photos">): Id<"_storage">[] {
  return photo.formats ? [photo.formats.klein, photo.formats.groot] : [];
}

function validOrientation(o: number | undefined): number | undefined {
  return o !== undefined && Number.isInteger(o) && o >= 1 && o <= 8 ? o : undefined;
}

/**
 * Legt een set formaten vast (A-invariant 12 en 17). Eén schrijfactie: de
 * formaten, plus de stand uit het bestand en de afmetingen als die nog leeg
 * zijn. Een stand die er al staat (draaien, WP8) blijft staan.
 *
 * De eerste set blijft. Heeft de foto al formaten, of is hij weg, dan wordt de
 * nieuwe set niet vastgelegd en verdwijnen zijn objecten uit storage: er
 * blijft geen wees achter van een stap die te laat kwam.
 */
export const attachFormats = internalMutation({
  args: {
    photoId: v.id("photos"),
    klein: v.id("_storage"),
    groot: v.id("_storage"),
    width: v.optional(v.number()),
    height: v.optional(v.number()),
    exifOrientation: v.optional(v.number()),
  },
  returns: v.union(v.literal("attached"), v.literal("alreadyDone"), v.literal("gone")),
  handler: async (ctx, { photoId, klein, groot, width, height, exifOrientation }) => {
    // A-invariant 22: nooit een id vastleggen van een object dat er niet is
    // (bv. `prune-storage` terwijl de action liep). Gooien = niets geschreven;
    // de stap ruimt zijn eigen objecten op en meldt `failed`.
    for (const id of [klein, groot]) {
      if ((await ctx.db.system.get(id)) === null) {
        throw new Error(`attachFormats: nieuw object ${id} bestaat niet`);
      }
    }
    const photo = await ctx.db.get(photoId);
    if (!photo || (await hasCompleteFormats(ctx, photo))) {
      await ctx.storage.delete(klein);
      await ctx.storage.delete(groot);
      return photo ? "alreadyDone" : "gone";
    }
    // Een set met een ontbrekend object wordt vervangen; wat er van over is, gaat weg.
    for (const id of formatStorageIds(photo)) {
      if ((await ctx.db.system.get(id)) !== null) await ctx.storage.delete(id);
    }
    // Met formaten is een aftekening voorbij (A-invariant 25).
    const patch: Partial<Doc<"photos">> = { formats: { klein, groot }, noFormatsAcceptedAt: undefined };
    const orientation = validOrientation(exifOrientation);
    if (photo.exifOrientation === undefined && orientation !== undefined) {
      patch.exifOrientation = orientation;
    }
    if (photo.width === undefined && width !== undefined) patch.width = width;
    if (photo.height === undefined && height !== undefined) patch.height = height;
    await ctx.db.patch(photoId, patch);
    // WP53: `hasFormats` in de voorbeelden van de groepjes.
    await touchPhoto(ctx, photoId);
    return "attached";
  },
});

/** Wat de formaat-stap van een foto moet weten. `null`: de foto is weg. */
export const formatInfo = internalQuery({
  args: { photoId: v.id("photos") },
  returns: v.union(v.object({ storageId: v.id("_storage"), hasFormats: v.boolean() }), v.null()),
  handler: async (ctx, { photoId }) => {
    const photo = await ctx.db.get(photoId);
    if (!photo) return null;
    return { storageId: photo.storageId, hasFormats: await hasCompleteFormats(ctx, photo) };
  },
});

/**
 * De herkansing van de formaat-stap, ingepland door `createFromUploadInternal`
 * (`FORMATS_RETRY_DELAY_MS` na de upload). Een mutation in V8: bij een gewone
 * upload leest hij alleen en plant niets. Heeft de foto dan nog geen volledige
 * set (A-invariant 22) en is hij niet afgetekend (A-invariant 25), dan plant
 * hij `makeFormats` één keer opnieuw. Hij plant zichzelf nooit opnieuw: een
 * foto die ook de tweede keer mislukt, blijft voor de integriteits-check.
 */
export const retryFormatsIfMissing = internalMutation({
  args: { photoId: v.id("photos") },
  returns: v.union(v.literal("retried"), v.literal("hasFormats"), v.literal("accepted"), v.literal("gone")),
  handler: async (ctx, { photoId }) => {
    const photo = await ctx.db.get(photoId);
    if (!photo) return "gone";
    if (await hasCompleteFormats(ctx, photo)) return "hasFormats";
    if (isAccepted(photo)) return "accepted";
    console.warn(`[photoFormats] herkansing photoId=${photoId}: na de upload nog geen formaten`);
    await ctx.scheduler.runAfter(0, internal.photoFormats.makeFormats, { photoId });
    return "retried";
  },
});

/**
 * Afgetekend (A-invariant 25): het veld gezet én geen `formats`-veld. Een rij
 * met het veld en een (dangling) set telt als niet afgetekend; de backfill
 * herstelt die set, en `attachFormats` wist dan het veld.
 */
function isAccepted(photo: Doc<"photos">): boolean {
  return photo.noFormatsAcceptedAt !== undefined && photo.formats === undefined;
}

const formatStatusShape = {
  photos: v.number(),
  withFormats: v.number(),
  withoutFormats: v.number(),
  withExifOrientation: v.number(),
  acceptedWithoutFormats: v.number(),
};

async function countFormatStatus(ctx: QueryCtx, photos: Doc<"photos">[]) {
  // Een set met een ontbrekend object telt niet mee (A-invariant 22).
  let withFormats = 0;
  let acceptedWithoutFormats = 0;
  for (const p of photos) {
    if (await hasCompleteFormats(ctx, p)) withFormats += 1;
    else if (isAccepted(p)) acceptedWithoutFormats += 1;
  }
  return {
    photos: photos.length,
    withFormats,
    withoutFormats: photos.length - withFormats,
    withExifOrientation: photos.filter((p) => p.exifOrientation !== undefined).length,
    acceptedWithoutFormats,
  };
}

/**
 * De telling voor de backfill en de pre-flight (invariant 2). `withoutFormats`
 * is elke foto zonder volledige set, ook de afgetekende; die staan daarnaast
 * apart in `acceptedWithoutFormats` (A-invariant 25).
 */
export const formatStatus = internalQuery({
  args: {},
  returns: v.object(formatStatusShape),
  handler: async (ctx) => countFormatStatus(ctx, await ctx.db.query("photos").collect()),
});

/**
 * WP31 B1: dezelfde telling per pagina. `formatStatus` leest per foto twee
 * storage-objecten in één query; op dev brak die bij 1001 foto's af op de
 * limiet voor systeemoperaties, en prod heeft er ~1544. `formaten` telt
 * daarom met deze query en telt de pagina's zelf op.
 */
export const formatStatusPage = internalQuery({
  args: { cursor: v.union(v.string(), v.null()), batchSize: v.number() },
  returns: v.object({ ...formatStatusShape, cursor: v.union(v.string(), v.null()) }),
  handler: async (ctx, { cursor, batchSize }) => {
    const page = await ctx.db
      .query("photos")
      .paginate({ cursor, numItems: Math.max(1, Math.floor(batchSize)) });
    return {
      ...(await countFormatStatus(ctx, page.page)),
      cursor: page.isDone ? null : page.continueCursor,
    };
  },
});

/** De id's van de afgetekende foto's zonder volledige set; `formaten` drukt ze af. */
export const acceptedWithoutFormats = internalQuery({
  args: {},
  returns: v.array(v.id("photos")),
  handler: async (ctx) => {
    const ids: Id<"photos">[] = [];
    for (const p of await ctx.db.query("photos").collect()) {
      if (isAccepted(p)) ids.push(p._id);
    }
    return ids;
  },
});

/**
 * A-invariant 25: legt per foto vast dat hij zonder formaten mag (de tijd in
 * `noFormatsAcceptedAt`). Alles of niets: is één id geen foto, of heeft hij een
 * `formats`-veld (volledig of dangling), dan gooit hij met dat id en schrijft
 * niets. Een dangling set herstelt een gewone run eerst (invariant 22).
 */
export const acceptNoFormats = internalMutation({
  args: { photoIds: v.array(v.id("photos")) },
  returns: v.number(),
  handler: async (ctx, { photoIds }) => {
    const unique = [...new Set(photoIds)];
    for (const id of unique) {
      const photo = await ctx.db.get(id);
      // ConvexError: de tekst (met het id) komt ook op prod bij de CLI aan.
      if (!photo) throw new ConvexError(`acceptNoFormats: ${id} is geen foto; niets afgetekend`);
      if (photo.formats !== undefined) {
        throw new ConvexError(
          `acceptNoFormats: ${id} heeft al een formaat-veld; niets afgetekend. ` +
            `Draai eerst \`formaten\` zonder de vlag.`,
        );
      }
    }
    const now = Date.now();
    for (const id of unique) await ctx.db.patch(id, { noFormatsAcceptedAt: now });
    return unique.length;
  },
});

/**
 * A-invariant 25: draait de aftekening terug (`formaten --unaccept`); de
 * volgende batch probeert de foto weer. Alles of niets: is één id geen foto,
 * of niet afgetekend, dan gooit hij met dat id en schrijft niets.
 */
export const unacceptNoFormats = internalMutation({
  args: { photoIds: v.array(v.id("photos")) },
  returns: v.number(),
  handler: async (ctx, { photoIds }) => {
    const unique = [...new Set(photoIds)];
    for (const id of unique) {
      const photo = await ctx.db.get(id);
      if (!photo) throw new ConvexError(`unacceptNoFormats: ${id} is geen foto; niets teruggedraaid`);
      if (!isAccepted(photo)) {
        throw new ConvexError(`unacceptNoFormats: ${id} is niet afgetekend; niets teruggedraaid`);
      }
    }
    for (const id of unique) await ctx.db.patch(id, { noFormatsAcceptedAt: undefined });
    return unique.length;
  },
});

/**
 * Eén pagina foto's voor de backfill, in vaste volgorde (`_creationTime`).
 * Alleen het id, of er al een volledige set is, en of hij is afgetekend; de
 * action haalt de rest per foto.
 */
export const formatBatch = internalQuery({
  args: { cursor: v.union(v.string(), v.null()), batchSize: v.number() },
  returns: v.object({
    photos: v.array(
      v.object({ photoId: v.id("photos"), hasFormats: v.boolean(), noFormatsAccepted: v.boolean() }),
    ),
    cursor: v.union(v.string(), v.null()),
  }),
  handler: async (ctx, { cursor, batchSize }) => {
    const page = await ctx.db
      .query("photos")
      .paginate({ cursor, numItems: Math.max(1, Math.floor(batchSize)) });
    const photos = [];
    for (const p of page.page) {
      photos.push({
        photoId: p._id,
        hasFormats: await hasCompleteFormats(ctx, p),
        noFormatsAccepted: isAccepted(p),
      });
    }
    return {
      photos,
      cursor: page.isDone ? null : page.continueCursor,
    };
  },
});

// Internal query helper — actions kunnen niet direct ctx.db.get gebruiken.
export const getByIdInternal = internalQuery({
  args: { photoId: v.id("photos") },
  handler: async (ctx, { photoId }) => {
    return await ctx.db.get(photoId);
  },
});

// De plaatsnaam bij een plek, of null als er geen is of de dienst faalt.
// Gebruikt door `extractMetadata` (Node); zie lib/placeName.
export const reverseGeocode = internalAction({
  args: { latitude: v.number(), longitude: v.number() },
  returns: v.union(v.string(), v.null()),
  handler: async (_ctx, { latitude, longitude }) => {
    const place = await lookupPlaceName(latitude, longitude);
    return place.kind === "found" ? place.label : null;
  },
});

// FL2: non-owner kan andermans photo flaggen. Idempotent — tweede flag
// op al-geflagde photo is no-op (eerste flagger en timestamps blijven).
// Sets countdown van 14 dagen. Bron: oude AWS handler flagPhoto.js.
export const flag = mutation({
  args: {
    photoId: v.id("photos"),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, { photoId, reason }) => {
    // WP24 invariant 2: foto-toegang. Onbekend id en geen toegang geven
    // dezelfde error (invariant 3); het stille "al gemeld" komt pas daarna,
    // zodat de meld-status niet lekt (A-keuze 4).
    const { user, photo } = await requirePhotoAccess(ctx, photoId);
    if (photo.ownerId === user._id) {
      throw new Error("Eigen foto kan niet geflagd worden");
    }
    // WP20 A-invariant 7: getrimd, hoogstens 500 tekens; leeg = geen reden.
    // De grens komt vóór "al gemeld": anders zou een te lange reden verraden
    // of de foto al gemeld is (invariant 4).
    const trimmed = reason?.trim();
    if (trimmed !== undefined && [...trimmed].length > FLAG_REASON_MAX_LENGTH) {
      throw new ConvexError({ code: "REASON_TOO_LONG" });
    }
    if (photo.flaggedAt !== undefined) return;

    const now = Date.now();
    await ctx.db.patch(photoId, {
      flaggedAt: now,
      flaggedBy: user._id,
      flagReason: trimmed ? trimmed : undefined,
      flaggedDeleteDate: now + FLAG_DELETE_DAYS * DAY_MS,
    });
    // WP20 besluit 1, A-invariant 10: alleen bij de eerste melding een mail
    // aan de eigenaar (best-effort; een mislukte mail laat de melding staan).
    await ctx.scheduler.runAfter(0, internal.photos.sendFlagReportedEmail, {
      photoId,
    });
  },
});

// FL2: owner gaat in beroep tegen een flag. Pauzeert countdown door
// flaggedDeleteDate te clearen. Niet meer mogelijk na een denied
// appeal (anders kan owner countdown oneindig pauzeren).
// Bron: oude AWS handler flagPhotoAppeal.js.
export const appeal = mutation({
  args: { photoId: v.id("photos") },
  handler: async (ctx, { photoId }) => {
    const user = await requireCurrentUser(ctx);
    const photo = await ctx.db.get(photoId);
    // WP20 A-invariant 8: "bestaat niet" en "niet jouw foto" geven dezelfde
    // fout; anders is appeal een bestaans-orakel.
    if (!photo || photo.ownerId !== user._id) {
      throw new Error("Foto bestaat niet");
    }
    if (photo.flaggedAt === undefined) {
      throw new Error("Foto is niet geflagd");
    }
    if (photo.flaggedAppealDenyDate !== undefined) {
      throw new Error("Beroep is al afgewezen");
    }
    if (photo.flaggedAppealDate !== undefined) return;

    await ctx.db.patch(photoId, {
      flaggedAppealDate: Date.now(),
      flaggedDeleteDate: undefined,
    });
  },
});

// FL2: webmaster beslist over een appeal.
//   approve = clear alle flag-velden (volledige clean state). WP20 besluit 2
//             (A-invariant 11): ook zonder bezwaar.
//   deny    = set flaggedAppealDenyDate, restart 7d countdown,
//             queue email-action naar owner. Alleen na een bezwaar.
// Bron: oude AWS handler flagPhotoDecide.js. Afwijking van oude code:
// alleen email bij deny (cascade-matrix FL2).
export const decideFlag = mutation({
  args: {
    photoId: v.id("photos"),
    approve: v.boolean(),
  },
  handler: async (ctx, { photoId, approve }) => {
    await requireWebmaster(ctx);

    const photo = await ctx.db.get(photoId);
    if (!photo) throw new Error("Foto bestaat niet");
    if (photo.flaggedAt === undefined) {
      throw new Error("Foto is niet geflagd");
    }
    if (!approve && photo.flaggedAppealDate === undefined) {
      throw new Error("Geen appeal om over te beslissen");
    }

    // Audit-9 §2: approve-pad komt vóór de deny-idempotent guard zodat
    // webmaster eigen deny kan overrulen door alsnog approve te beslissen.
    if (approve) {
      await ctx.db.patch(photoId, {
        flaggedAt: undefined,
        flaggedBy: undefined,
        flagReason: undefined,
        flaggedDeleteDate: undefined,
        flaggedAppealDate: undefined,
        flaggedAppealDenyDate: undefined,
      });
      return;
    }

    // Audit-9 §2: deny-na-deny is idempotent. Voorkomt dat een dubbel-click
    // owner een tweede mail bezorgt en de 7d countdown effectief verlengt.
    if (photo.flaggedAppealDenyDate !== undefined) {
      return;
    }

    const now = Date.now();
    await ctx.db.patch(photoId, {
      flaggedAppealDenyDate: now,
      flaggedDeleteDate: now + DENY_DELETE_DAYS * DAY_MS,
    });
    await ctx.scheduler.runAfter(0, internal.photos.sendFlagDecisionEmail, {
      photoId,
      approve: false,
    });
  },
});

// WP20 besluit 2, A-invariant 12: de webmaster laat een gemelde foto meteen
// verwijderen, in elke fase (gemeld, bezwaar, afgewezen), met dezelfde cascade
// als de cron (FL1). Webmaster-gate eerst (invariant 3). Een foto die niet
// gemeld is, weigert hij: dit is geen algemene wis-knop.
// A-invariant 13: de eigenaar krijgt een mail. De foto is dan al weg, dus de
// action krijgt de eigenaar mee, niet de foto.
export const removeFlagged = mutation({
  args: { photoId: v.id("photos") },
  returns: v.null(),
  handler: async (ctx, { photoId }) => {
    await requireWebmaster(ctx);
    const photo = await ctx.db.get(photoId);
    if (!photo) throw new Error("Foto bestaat niet");
    if (photo.flaggedAt === undefined) {
      throw new Error("Foto is niet geflagd");
    }
    await internalRemovePhoto(ctx, photoId);
    await ctx.scheduler.runAfter(0, internal.photos.sendFlagRemovedEmail, {
      ownerId: photo.ownerId,
    });
    return null;
  },
});

// Eigen photos die door anderen geflagd zijn (Inappropriate.jsx).
// WP23: foto-vorm + flag-datums voor het bezwaar; geen melder of reden.
const MY_FLAGGED_FIELDS = { ...photoFields, ...ownFlagFields };
export const listMyFlagged = query({
  args: {},
  returns: v.array(v.object({ ...MY_FLAGGED_FIELDS, ...hasFormatsField, ...videoField })),
  handler: async (ctx) => {
    const user = await requireCurrentUser(ctx);
    // WP20 besluit 6, S2: alleen de gemelde foto's lezen. Een ontbrekende
    // flaggedAt sorteert in de index vóór elk getal, dus de ondergrens laat
    // de niet-gemelde foto's buiten de range.
    const owned = await ctx.db
      .query("photos")
      .withIndex("by_owner_and_flagged", (q) =>
        q.eq("ownerId", user._id).gte("flaggedAt", FLAGGED_AT_MIN),
      )
      .collect();
    return await Promise.all(
      owned
        .filter((p) => p.flaggedAt !== undefined)
        .map(async (p) => ({ ...pick(p, MY_FLAGGED_FIELDS), hasFormats: await hasCompleteFormats(ctx, p), ...videoView(p) })),
    );
  },
});

// Webmaster queue: alle photos waar flaggedAt gezet is
// (InappropriateAdmin.jsx).
// WP23: foto-vorm + alle flag-velden, incl. melder en reden (invariant 9:
// melder-identiteit alleen voor de webmaster).
const ALL_FLAGGED_FIELDS = { ...photoFields, ...allFlagFields };
export const listAllFlagged = query({
  args: {},
  returns: v.array(v.object({ ...ALL_FLAGGED_FIELDS, ...hasFormatsField, ...videoField })),
  handler: async (ctx) => {
    await requireWebmaster(ctx);
    // WP20 besluit 6, S2: `by_flagged` is niet sparse (WP17a vraag 9); de
    // ondergrens houdt de niet-gemelde foto's buiten de range.
    const all = await ctx.db
      .query("photos")
      .withIndex("by_flagged", (q) => q.gte("flaggedAt", FLAGGED_AT_MIN))
      .collect();
    return await Promise.all(
      all
        .filter((p) => p.flaggedAt !== undefined)
        .map(async (p) => ({ ...pick(p, ALL_FLAGGED_FIELDS), hasFormats: await hasCompleteFormats(ctx, p), ...videoView(p) })),
    );
  },
});

// FL1: dagelijkse cron. Verwijdert photos waar flaggedDeleteDate <= now:
// photo wordt verwijderd op of na deletion-deadline. Boundary inclusief
// deadline-tijdstip zelf, consistent met Invites expiresAt <= now is
// verlopen. Photos onder appeal hebben flaggedDeleteDate undefined (door
// appeal gewist) en zijn dus niet zichtbaar in de sparse
// `by_flagged_delete` index — geen aparte filter nodig.
// internalRemovePhoto verzorgt de transitieve cascade (P3-P5+P7) +
// storage cleanup.
export const cleanupFlaggedPhotos = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const ripe = await ctx.db
      .query("photos")
      .withIndex("by_flagged_delete", (q) => q.lte("flaggedDeleteDate", now))
      .collect();
    for (const photo of ripe) {
      if (photo.flaggedDeleteDate === undefined) continue;
      await internalRemovePhoto(ctx, photo._id);
    }
  },
});

// FL2: photo-owner krijgt mail bij deny-decision (cascade-matrix FL2).
// Approve-pad stuurt geen mail (bewuste afwijking van oude AWS).
//
// FK-walk via internalQuery (action heeft geen ctx.db). Graceful skip
// als photo of owner inmiddels weg is (cascade-race).

// WP20: ook de huidige verwijderdatum, voor de mail bij melden en afwijzen.
// Geen melder of reden (invariant 1).
export const getPhotoOwnerForEmail = internalQuery({
  args: { photoId: v.id("photos") },
  handler: async (ctx, { photoId }) => {
    const photo = await ctx.db.get(photoId);
    if (!photo) return null;
    const owner = await ctx.db.get(photo.ownerId);
    // WP20 besluit 6, N3: geen mail aan een eigenaar wiens account wordt
    // verwijderd (WP29). Deze query draait bij het versturen, dus het telt
    // ook als het verwijderen begon nadat de mail was ingepland.
    if (!owner || owner.deletion !== undefined) return null;
    return {
      ownerName: owner.name ?? owner.email,
      ownerEmail: owner.email,
      flaggedDeleteDate: photo.flaggedDeleteDate ?? null,
    };
  },
});

// WP20 A-invariant 13: de eigenaar op user-id; de foto is al weg.
export const getOwnerForEmail = internalQuery({
  args: { ownerId: v.id("users") },
  handler: async (ctx, { ownerId }) => {
    const owner = await ctx.db.get(ownerId);
    // WP20 besluit 6, N3: zie getPhotoOwnerForEmail.
    if (!owner || owner.deletion !== undefined) return null;
    return { ownerName: owner.name ?? owner.email, ownerEmail: owner.email };
  },
});

export const sendFlagDecisionEmail = internalAction({
  args: {
    photoId: v.id("photos"),
    approve: v.boolean(),
  },
  handler: async (ctx, { photoId, approve }) => {
    // Approve: cascade-matrix FL2 — geen mail. Bewuste afwijking van oude AWS.
    if (approve) return;

    const data = await ctx.runQuery(internal.photos.getPhotoOwnerForEmail, {
      photoId,
    });
    if (!data) {
      console.log(
        `[sendFlagDecisionEmail] photo/owner niet meer gevonden photoId=${photoId}, skipping`,
      );
      return;
    }

    // Lazy-import om module-load-order te ontkoppelen.
    const { INFO_SENDER, sendMailjetMessage } = await import("./lib/mailjet");
    const { flagDecisionDenyTemplate } = await import("./lib/emailTemplates");

    // WP20 A-invariant 6: de mail noemt de datum (zonder datum: "binnenkort").
    const tpl = flagDecisionDenyTemplate({
      ownerName: data.ownerName,
      deleteAt: data.flaggedDeleteDate,
    });
    await sendMailjetMessage({
      from: { email: INFO_SENDER },
      to: [{ email: data.ownerEmail }],
      subject: tpl.subject,
      htmlPart: tpl.htmlPart,
      textPart: tpl.textPart,
    });
  },
});

// WP20 besluit 1, A-invariant 10: mail aan de eigenaar bij de eerste melding,
// met de datum waarop de foto verdwijnt en waar hij bezwaar maakt. Geen melder
// of reden. Is de foto inmiddels weg, goedgekeurd of onder bezwaar (geen
// verwijderdatum meer), dan geen mail.
export const sendFlagReportedEmail = internalAction({
  args: { photoId: v.id("photos") },
  handler: async (ctx, { photoId }) => {
    const data = await ctx.runQuery(internal.photos.getPhotoOwnerForEmail, {
      photoId,
    });
    if (!data || data.flaggedDeleteDate === null) {
      console.log(
        `[sendFlagReportedEmail] photo/owner/verwijderdatum niet meer gevonden photoId=${photoId}, skipping`,
      );
      return;
    }
    const { INFO_SENDER, sendMailjetMessage } = await import("./lib/mailjet");
    const { flagReportedTemplate } = await import("./lib/emailTemplates");
    const tpl = flagReportedTemplate({
      ownerName: data.ownerName,
      deleteAt: data.flaggedDeleteDate,
    });
    await sendMailjetMessage({
      from: { email: INFO_SENDER },
      to: [{ email: data.ownerEmail }],
      subject: tpl.subject,
      htmlPart: tpl.htmlPart,
      textPart: tpl.textPart,
    });
  },
});

// WP20 besluit 2, A-invariant 13: mail aan de eigenaar dat de webmaster zijn
// gemelde foto meteen liet verwijderen. Hangt niet van de foto-rij af.
export const sendFlagRemovedEmail = internalAction({
  args: { ownerId: v.id("users") },
  handler: async (ctx, { ownerId }) => {
    const data = await ctx.runQuery(internal.photos.getOwnerForEmail, { ownerId });
    if (!data) {
      console.log(
        `[sendFlagRemovedEmail] owner niet meer gevonden ownerId=${ownerId}, skipping`,
      );
      return;
    }
    const { INFO_SENDER, sendMailjetMessage } = await import("./lib/mailjet");
    const { flagRemovedTemplate } = await import("./lib/emailTemplates");
    const tpl = flagRemovedTemplate({ ownerName: data.ownerName });
    await sendMailjetMessage({
      from: { email: INFO_SENDER },
      to: [{ email: data.ownerEmail }],
      subject: tpl.subject,
      htmlPart: tpl.htmlPart,
      textPart: tpl.textPart,
    });
  },
});
