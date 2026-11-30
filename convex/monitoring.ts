import { v } from "convex/values";
import { internalAction, internalMutation } from "./_generated/server";
import type { Doc, Id, TableNames } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import { getWebmasterEmails } from "./lib/auth";
import { INFO_SENDER, sendMailjetMessage } from "./lib/mailjet";
import { ACCOUNT_DELETION_REPORT_AFTER_MS } from "./lib/constants";
import { faceDriftLines } from "./faces";
import {
  monitorDriftAlertTemplate,
  monitorHeartbeatTemplate,
} from "./lib/emailTemplates";

// WP10 — integrity-check / monitoring.
//
// Eén daily `internal.monitoring.integrityCheck` internalMutation (04:30 UTC,
// gespreid na IB2 04:00) scant de volledige DB-staat op stille datakorruptie in
// vier categorieën — storage-orphans, aggregate-drift, FK-integriteit, en
// geen-self-healing — en queue't bij drift één samenvattende alert-email naar
// WEBMASTER_EMAILS. Zie docs/work-packages/WP10-integrity-monitoring.md.
//
// Architectuur-rationale:
//   - Eén Convex-mutation = één transactie = één consistente snapshot van álle
//     tabellen ⇒ invariant 11 (race-resistentie) structureel cadeau: er is geen
//     tussen-read waarin een gelijktijdige user-mutation een vals-positief kan
//     injecteren. De hele scan draait daarom in deze ene mutation; opsplitsen
//     over meerdere mutations/actions zou de invariant breken.
//   - Read-only-discipline (invariant 10 + 2d): de mutation schrijft uitsluitend
//     naar `monitoringRuns` en queue't de alert-action. Géén writes naar
//     bron-tabellen — detect-only, nooit self-healing.
//   - De Mailjet-send gebeurt in een aparte internalAction (sendProblemReport-
//     patroon): mutation queue't via ctx.scheduler.runAfter(0, …), action doet
//     de externe call. `emailSent` = "gequeue'd", niet "afgeleverd".

const HEARTBEAT_INTERVAL_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Élke foreign key die deze scan controleert, in één lijst.
 *
 * `required: true` = altijd gezet én resolvend. `required: false` =
 * `v.optional(v.id(...))`: alleen drift wanneer gezet én niet-resolvend; een
 * ongezette optionele FK is géén dangling FK. Géén storage-refs hier — die
 * vallen onder de storage-orphan-categorie (2a), niet onder FK-integriteit (2c).
 *
 * Deze lijst is **de autoriteit** voor de migratie-tooling (WP12 fix-cyclus 2,
 * R2-3): wat hier dagelijks op prod gecontroleerd wordt, bepaalt waar de tooling
 * op moet werken — de leeg-preconditie van `load-records`, wat `reset`
 * leegmaakt, wat `verify` telt, en wat de transform referentieel gesloten moet
 * opleveren. Er is dus geen tweede lijst die stil kan achterlopen; wie hier een
 * FK bijschrijft, ziet dat vanzelf in `tests/migration/sharedLists.test.ts`
 * terug tegen de handmatige oracle.
 */
export const MONITORED_FKS: Array<{
  table: TableNames;
  field: string;
  required: boolean;
}> = [
  { table: "groups", field: "createdBy", required: true },
  { table: "groups", field: "coverPhotoId", required: false },
  { table: "memberships", field: "userId", required: true },
  { table: "memberships", field: "groupId", required: true },
  { table: "albums", field: "groupId", required: true },
  { table: "albums", field: "createdBy", required: true },
  { table: "albums", field: "coverPhotoId", required: false },
  { table: "photos", field: "ownerId", required: true },
  { table: "photos", field: "flaggedBy", required: false },
  { table: "albumPhotos", field: "albumId", required: true },
  { table: "albumPhotos", field: "photoId", required: true },
  { table: "albumPhotos", field: "groupId", required: true },
  { table: "albumPhotos", field: "addedBy", required: true },
  { table: "invites", field: "invitedBy", required: true },
  { table: "invites", field: "groupId", required: false },
  { table: "features", field: "submittedBy", required: true },
  { table: "featureUpvotes", field: "featureId", required: true },
  { table: "featureUpvotes", field: "userId", required: true },
  { table: "albumLastSeen", field: "userId", required: true },
  { table: "albumLastSeen", field: "albumId", required: true },
  // WP12b: de migratie vult het bezoek uit v1 in `userVisits`. Daarmee valt de
  // tabel onder reset, de leeg-preconditie en de telling van verify.
  { table: "userVisits", field: "userId", required: true },
  { table: "uploadIdempotency", field: "ownerId", required: true },
  { table: "uploadIdempotency", field: "photoId", required: false },
  // WP38: filmprojecten en hun inzendingen. Elk wis-pad haalt ze mee, dus een
  // losse verwijzing is drift. `albumId` is optioneel: alleen projecten van
  // vóór besluit 27 (dev) hebben het; gaat dat album weg, dan gaat de
  // verwijzing eruit (besluit 27: album verwijderen mag altijd). De import
  // vult deze tabellen niet; de tooling telt en leegt ze wel.
  { table: "filmProjects", field: "groupId", required: true },
  { table: "filmProjects", field: "albumId", required: false },
  { table: "filmOriginals", field: "projectId", required: true },
  { table: "filmOriginals", field: "groupId", required: true },
  { table: "filmOriginals", field: "ownerId", required: true },
  { table: "filmOriginals", field: "photoId", required: true },
  // WP41: de afrekeningen uit het clubboek. Groep weg haalt ze mee (G6), dus
  // een losse verwijzing is drift. De import vult de tabel niet; een reset
  // leegt hem (daarna stuurt het clubboek ze opnieuw).
  { table: "settlements", field: "groupId", required: true },
  // WP43 §A11: gezichtsherkenning. Foto weg (P12) en account weg (U20) halen
  // ze mee, dus een losse verwijzing is drift. `faces.userId` is optioneel:
  // een gezicht zonder lid is een plek zonder toewijzing. De import vult deze
  // tabellen niet; een reset leegt ze (daarna doet de service de backfill
  // opnieuw). `faceRuns` heeft geen verwijzing en staat er niet in.
  { table: "faceConsents", field: "userId", required: true },
  { table: "faceScans", field: "photoId", required: true },
  { table: "faces", field: "photoId", required: true },
  { table: "faces", field: "userId", required: false },
  { table: "photoPeople", field: "photoId", required: true },
  { table: "photoPeople", field: "userId", required: true },
  // WP43 fix-cyclus 1: de kenmerken staan apart, met een verwijzing naar hun gezicht.
  { table: "faceEmbeddings", field: "faceId", required: true },
  // WP53 §A2: de samenvatting van de groepjes; groep weg haalt ze mee.
  { table: "clusterSummaries", field: "groupId", required: true },
  // WP43 A6 "Planning apart": de planning per lid; toestemming uit en account
  // weg ruimen de rij op.
  { table: "faceJobs", field: "userId", required: true },
  // WP45: de declaraties. Groep weg (G7) en account weg (U19) halen ze mee,
  // dus een losse verwijzing is drift. Uit de groep gaan laat verzonden
  // declaraties staan; de gebruiker bestaat dan nog. De import vult de tabel
  // niet; een reset leegt hem.
  { table: "expenseClaims", field: "groupId", required: true },
  { table: "expenseClaims", field: "memberId", required: true },
  // WP49: de stand van de declaraties per groep. Groep weg haalt hem mee
  // (G8), dus een losse verwijzing is drift. De import vult de tabel niet;
  // een reset leegt hem (daarna dicht tot het clubboek hem opnieuw zet).
  { table: "claimWindows", field: "groupId", required: true },
  // Bewust niet hier (WP38 fix-cyclus 2, cascade-matrix U17 en U18):
  // `videoUploadRequests` en `originalRequests`, dus ook niet in de reset van
  // de migratie-tooling. Het zijn tellers voor een daggrens: een tijdstip per
  // aanroep, zonder inhoud, alleen geteld voor hun eigen user. Account
  // verwijderen wist ze, en een rij van een user die niet meer bestaat doet
  // niets. `photos.originalBlockedAt` is een tijdstip, geen verwijzing.
];

// Tabellen waarvan de scan een aggregate of een storage-referentie herrekent
// zonder dat er een FK op staat. `users` is de enige die niet al uit MONITORED_
// FKS volgt (photoCount + profilePhotoStorageId); `photos` en `features` staan
// er voor de volledigheid bij, zodat de reden expliciet is en niet toevallig.
const AGGREGATE_TABLES: TableNames[] = ["users", "photos", "features"];

/**
 * Élke tabel die deze scan aanraakt: afgeleid uit `MONITORED_FKS` plus de
 * aggregate-tabellen. Afgeleid en niet met de hand opgesomd, zodat een tabel die
 * er via een nieuwe FK bijkomt nergens nog bijgeschreven hoeft te worden (WP12
 * fix-cyclus 2, R2-3). `convex/migration.ts` telt en leegt precies deze set.
 */
export const MONITORED_TABLES: TableNames[] = [
  ...new Set<TableNames>([...MONITORED_FKS.map((fk) => fk.table), ...AGGREGATE_TABLES]),
];

const REQUIRED_FKS = MONITORED_FKS.filter((fk) => fk.required);
// Tabellen waarvan de verplichte FK's per unieke waarde één keer worden
// opgezocht (WP45 F2). Zelfde uitkomst, minder db-aanroepen.
const DEDUPED_FK_TABLES = new Set<TableNames>(["expenseClaims"]);
const OPTIONAL_FKS = MONITORED_FKS.filter((fk) => !fk.required);

type DriftRow = { table: string; id: string; detail: string };

// WP25 A-invariant 14: zo lang mag een nieuwe foto zonder formaten zijn.
const FORMATS_GRACE_MS = 60 * 60 * 1000;

/**
 * De verwezen storage: `photos.storageId`, de twee formaten van elke foto
 * (WP25 A-invariant 15), `users.profilePhotoStorageId` en de foto van een
 * afrekening (`settlements.imageStorageId`, WP41c C1.1). Eén definitie voor
 * de wees-controle hier en `storageInventory` in convex/migration.ts, zodat
 * `prune-storage` en WP10 nooit iets anders verwezen vinden.
 */
export function referencedStorageIds(
  photos: Doc<"photos">[],
  users: Doc<"users">[],
  settlements: Pick<Doc<"settlements">, "imageStorageId">[],
): Set<string> {
  const referenced = new Set<string>();
  for (const p of photos) {
    referenced.add(p.storageId);
    if (p.formats) {
      referenced.add(p.formats.klein);
      referenced.add(p.formats.groot);
    }
  }
  for (const u of users) {
    if (u.profilePhotoStorageId) referenced.add(u.profilePhotoStorageId);
  }
  for (const s of settlements) {
    if (s.imageStorageId) referenced.add(s.imageStorageId);
  }
  return referenced;
}

// Stabiele, korte signature (djb2) over de gesorteerde drift-regels. Twee runs
// met identieke drift ⇒ identieke signature ⇒ dedup. Eén drift erbij/eraf ⇒
// andere signature ⇒ nieuwe alert.
function hashSignature(lines: string[]): string {
  const joined = lines.join("\n");
  let h = 5381;
  for (let i = 0; i < joined.length; i++) {
    h = ((h << 5) + h + joined.charCodeAt(i)) | 0;
  }
  return (h >>> 0).toString(16);
}

/**
 * De scan zelf, los van de mutation eromheen. Read-only: hij leest alleen en
 * schrijft niets, zodat WP12's `verify` hem als internalQuery kan hergebruiken
 * (`internal.migration.integrityReport`) zonder een monitoringRuns-rij te
 * schrijven of een drift-mail te queue'n. `integrityCheck` blijft de enige
 * plek die dat wél doet.
 *
 * Levert de gesorteerde drift-regels op; leeg = schoon.
 */
export async function collectDriftLines(ctx: {
  db: QueryCtx["db"];
}): Promise<string[]> {
  const now = Date.now();
  const driftRows: DriftRow[] = [];

  // Snapshot van alle bron-tabellen die de scan nodig heeft. Eén consistente
  // read binnen deze transactie (invariant 11).
  const allUsers = await ctx.db.query("users").collect();
  const allPhotos = await ctx.db.query("photos").collect();
  const allFeatures = await ctx.db.query("features").collect();
  const allUpvotes = await ctx.db.query("featureUpvotes").collect();

  // ── (2a) Storage-orphans ──────────────────────────────────────────
  // Referentie-set = photos.storageId ∪ photos.formats ∪
  // users.profilePhotoStorageId ∪ settlements.imageStorageId. Een blob die in
  // géén ervan voorkomt is orphan. profilePhotoStorageId meenemen is
  // kritisch: anders is élke profielfoto een vals-positief. Zo ook de
  // formaten (WP25 A-invariant 15) en de foto van een afrekening (WP41c).
  const allSettlements = await ctx.db.query("settlements").collect();
  const referencedStorage = referencedStorageIds(allPhotos, allUsers, allSettlements);
  const storageDocs = await ctx.db.system.query("_storage").collect();
  for (const s of storageDocs) {
    if (!referencedStorage.has(s._id)) {
      driftRows.push({ table: "_storage", id: s._id, detail: "orphan blob" });
    }
  }

  // ── WP25: ontbrekende formaten (A-invariant 14) ────────────────────
  // Een foto ouder dan een uur zonder (bestaande) formaten toont in de app
  // het trage origineel. Niet stil: een melding tot de formaten er zijn of
  // de foto weg is. Het uur geeft de stap na de upload ruimte.
  const presentStorage = new Set<string>(storageDocs.map((s) => s._id));
  for (const p of allPhotos) {
    if (p.createdAt > now - FORMATS_GRACE_MS) continue;
    if (!p.formats) {
      // A-invariant 25: bewust afgetekend (`formaten --accept-no-formats`).
      if (p.noFormatsAcceptedAt !== undefined) continue;
      driftRows.push({ table: "photos", id: p._id, detail: "formaten ontbreken" });
    } else if (!presentStorage.has(p.formats.klein) || !presentStorage.has(p.formats.groot)) {
      driftRows.push({ table: "photos", id: p._id, detail: "formaten dangling" });
    }
  }

  // ── (2b) Aggregate-drift: users.photoCount ────────────────────────
  const photoCountByOwner = new Map<string, number>();
  for (const p of allPhotos) {
    photoCountByOwner.set(p.ownerId, (photoCountByOwner.get(p.ownerId) ?? 0) + 1);
  }
  for (const u of allUsers) {
    const actual = photoCountByOwner.get(u._id) ?? 0;
    if (u.photoCount !== actual) {
      driftRows.push({
        table: "users",
        id: u._id,
        detail: `photoCount stored=${u.photoCount} recompute=${actual}`,
      });
    }
  }

  // ── WP29 A-invariant 7: een account dat blijft hangen in verwijderen ──
  // Normaal is de rij binnen minuten weg. Staat hij er na een uur nog, dan is
  // Clerk (of een opruimstap) blijvend mislukt; jonger is geen melding.
  for (const u of allUsers) {
    if (u.deletion && now - u.deletion.startedAt > ACCOUNT_DELETION_REPORT_AFTER_MS) {
      driftRows.push({
        table: "users",
        id: u._id,
        detail: `wordt verwijderd sinds ${new Date(u.deletion.startedAt).toISOString()} (users:retryAccountDeletion)`,
      });
    }
  }

  // ── (2b) Aggregate-drift: features.upvoteCount ─────────────────────
  const upvotesByFeature = new Map<string, number>();
  for (const fu of allUpvotes) {
    upvotesByFeature.set(
      fu.featureId,
      (upvotesByFeature.get(fu.featureId) ?? 0) + 1,
    );
  }
  for (const f of allFeatures) {
    const actual = upvotesByFeature.get(f._id) ?? 0;
    if (f.upvoteCount !== actual) {
      driftRows.push({
        table: "features",
        id: f._id,
        detail: `upvoteCount stored=${f.upvoteCount} recompute=${actual}`,
      });
    }
  }

  // ── (2c) FK-integriteit ────────────────────────────────────────────
  for (const { table, field } of REQUIRED_FKS) {
    const docs = await ctx.db.query(table).collect();
    // WP45 F2: veel declaraties wijzen naar weinig groepen en leden. Elke
    // verwijzing één keer opzoeken houdt de scan binnen de 4096 db-aanroepen
    // van één functie (tests/expenseClaims/scale.test.ts).
    const seen = DEDUPED_FK_TABLES.has(table) ? new Map<string, boolean>() : null;
    for (const doc of docs) {
      const ref = (doc as Record<string, unknown>)[field];
      if (ref === undefined || ref === null) {
        driftRows.push({ table, id: doc._id, detail: `${field} ontbreekt` });
        continue;
      }
      let exists = seen?.get(ref as string);
      if (exists === undefined) {
        exists = (await ctx.db.get(ref as Id<TableNames>)) !== null;
        seen?.set(ref as string, exists);
      }
      if (!exists) {
        driftRows.push({ table, id: doc._id, detail: `${field} dangling` });
      }
    }
  }
  for (const { table, field } of OPTIONAL_FKS) {
    const docs = await ctx.db.query(table).collect();
    for (const doc of docs) {
      const ref = (doc as Record<string, unknown>)[field];
      if (ref === undefined || ref === null) continue; // ongezet = geen drift
      const target = await ctx.db.get(ref as Id<TableNames>);
      if (target === null) {
        driftRows.push({ table, id: doc._id, detail: `${field} dangling` });
      }
    }
  }

  // ── WP43 §A11: gezichtsherkenning ──────────────────────────────────
  // Met FACES_SECRET: geen geslaagde run in 48 uur, foto's die drie keer
  // mislukten. Altijd: kenmerken zonder lid van meer dan 31 dagen (FC2).
  const faceLines = await faceDriftLines(ctx);

  return [...driftRows.map((r) => `${r.table}/${r.id}: ${r.detail}`), ...faceLines].sort();
}

export const integrityCheck = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const now = Date.now();

    // ── Drift-samenvatting + signature ─────────────────────────────────
    const lines = await collectDriftLines(ctx);
    const driftFound = lines.length > 0;
    const signature = driftFound ? hashSignature(lines) : "";

    // ── Dedup-state + heartbeat-klok uit de direct voorgaande run ──────
    const lastRun = await ctx.db
      .query("monitoringRuns")
      .withIndex("by_runAt")
      .order("desc")
      .first();

    // Drift-mail alleen wanneer de drift-signature verschilt van die van de
    // DIRECT voorgaande run (strict-consecutive dedup, invariant 4 / audit
    // S-1). Een schone tussenrun zet de vorige signature op "" ⇒ terugkerende
    // identieke drift ná een clean is conceptueel een nieuw event en re-
    // alarmeert. Persistente identieke drift over opeenvolgende runs houdt
    // dezelfde signature en blijft dus één mail (storm-onderdrukking intact).
    const previousSignature = lastRun?.driftSignature ?? null;
    const driftEmail = driftFound && signature !== previousSignature;

    // Heartbeat (invariant 6, A's inline-keuze): als deze run géén drift-mail
    // queue'de én ≥30d sinds de laatste monitor-mail. Op de allereerste run is
    // er nog geen klok — initialiseer op `now` zodat hij niet meteen vuurt.
    const prevHeartbeatAt = lastRun?.lastHeartbeatAt ?? now;
    const heartbeatEmail =
      !driftEmail && now - prevHeartbeatAt >= HEARTBEAT_INTERVAL_MS;

    const emailSent = driftEmail || heartbeatEmail;
    // lastHeartbeatAt reset bij élke monitor-mail (drift óf heartbeat); anders
    // dragen we de vorige klok mee.
    const lastHeartbeatAt = emailSent ? now : prevHeartbeatAt;

    // ── Dashboard-log altijd autoritatief (invariant 5) ────────────────
    console.log(
      `[integrityCheck] runAt=${now} driftFound=${driftFound} driftRows=${lines.length} driftEmail=${driftEmail} heartbeat=${heartbeatEmail}`,
    );
    for (const line of lines) {
      console.log(`[integrityCheck] drift: ${line}`);
    }

    // ── State-write (enige write naar eigen tabel) ─────────────────────
    await ctx.db.insert("monitoringRuns", {
      runAt: now,
      driftFound,
      driftSignature: signature,
      emailSent,
      lastHeartbeatAt,
    });

    // ── Eén samenvattende mail per run (invariant 8) ───────────────────
    if (driftEmail) {
      await ctx.scheduler.runAfter(0, internal.monitoring.sendMonitoringAlert, {
        kind: "drift",
        lines,
        runAt: now,
        driftPresent: true,
      });
    } else if (heartbeatEmail) {
      // driftPresent geeft de heartbeat-tekst een waarschuwings-tak: een
      // heartbeat die op een gededupte-drift-run vuurt mag niet "geen drift"
      // suggereren — er ís openstaande drift (invariant 6 / audit N-1).
      await ctx.scheduler.runAfter(0, internal.monitoring.sendMonitoringAlert, {
        kind: "heartbeat",
        lines: [],
        runAt: now,
        driftPresent: driftFound,
      });
    }

    return null;
  },
});

// Mailjet-action voor drift-alert + heartbeat. Best-effort: lege/ontbrekende
// WEBMASTER_EMAILS → no-op zonder throw (mag scheduler niet stuk maken), gelijk
// aan sendProblemReport. Verstuurt vanaf INFO_SENDER (consistent met problem-
// report), één Mailjet-call met alle webmasters als TO's.
export const sendMonitoringAlert = internalAction({
  args: {
    kind: v.union(v.literal("drift"), v.literal("heartbeat")),
    lines: v.array(v.string()),
    runAt: v.number(),
    driftPresent: v.boolean(),
  },
  handler: async (_ctx, { kind, lines, runAt, driftPresent }) => {
    const webmasters = getWebmasterEmails();
    if (webmasters.length === 0) {
      console.log(`[sendMonitoringAlert] geen WEBMASTER_EMAILS geconfigureerd, skipping`);
      return;
    }

    const timestamp = new Date(runAt).toISOString();
    const tpl =
      kind === "drift"
        ? monitorDriftAlertTemplate({ lines, timestamp })
        : monitorHeartbeatTemplate({ timestamp, driftPresent });

    await sendMailjetMessage({
      from: { email: INFO_SENDER },
      to: webmasters.map((email) => ({ email })),
      subject: tpl.subject,
      htmlPart: tpl.htmlPart,
      textPart: tpl.textPart,
    });
  },
});
