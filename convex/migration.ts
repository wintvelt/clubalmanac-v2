import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";
import { formatStorageIds } from "./photos";
import type { Doc, Id, TableNames } from "./_generated/dataModel";
import { collectDriftLines, MONITORED_TABLES, pushMessagesWithPhoto, referencedStorageIds } from "./monitoring";
import { deletePushPhoto } from "./lib/pushRows";
import { deleteSettlementImage } from "./lib/settlementImage";

// WP12 — migratie-only Convex-functies (data-import vanuit AWS).
//
// Zie docs/work-packages/WP12-data-migratie-tooling.md §Migratiecode in convex/.
// Aangeroepen door scripts/migrate/* met een admin-key; nooit door een client.
//
// Afspraken (Wouter, 2026-08-23):
//   - Alles in dit ene bestand. Niets verspreid over de domein-modules.
//   - Uitsluitend internalMutation / internalQuery: zonder deploy key niet
//     aanroepbaar, dus geen auth-check-omweg die een user kan bereiken.
//   - **Weg na T+30**, samen met de rest van de cutover-opruiming. Staat als
//     stap in het fase 5-stappenplan in docs/migratie-status.md.
//
// Deze functies omzeilen bewust de normale auth-checks (requireWebmaster e.d.)
// én de aggregate-onderhoudende mutations: de aggregates (`users.photoCount`,
// `features.upvoteCount`) worden door de transform berekend
// en hier één-op-één weggeschreven. Zou de import via de gewone mutations
// lopen, dan zou elke insert de tellers opnieuw bijwerken en zouden ze twee
// keer geteld worden.

/** De tabellen die de import zelf vult, in laad-volgorde. */
const LOAD_TABLES = [
  "users",
  "userVisits",
  "groups",
  "memberships",
  "albums",
  "photos",
  "albumPhotos",
  "invites",
  "features",
  "featureUpvotes",
  "albumLastSeen",
] as const;

/**
 * De volledige set die de tooling telt en leegmaakt: de laad-tabellen plus élke
 * andere tabel waarop WP10's `integrityCheck` een controle doet (WP12
 * fix-cyclus 1, B-2).
 *
 * **Afgeleid, niet overgeschreven** (WP12 fix-cyclus 2, R2-3). `MONITORED_TABLES`
 * in convex/monitoring.ts is de autoriteit: wat daar dagelijks gecontroleerd
 * wordt, is wat hier geteld en geleegd moet worden. Een tabel die daar bijkomt
 * valt hier vanzelf onder; een tweede handbijgehouden lijst zou stil kunnen
 * achterlopen, en dat is precies wat er met `uploadIdempotency` gebeurd is.
 *
 * Die tabel is ook meteen het voorbeeld van het verschil met `LOAD_TABLES`. WP10
 * controleert er twee FK's op (`ownerId` verplicht, `photoId` optioneel), maar
 * de import vult hem nooit: hij hoort bij de upload-flow, niet bij de brondata.
 * Tellen en leegmaken wél, invoegen niet. Zat hij hier niet in, dan zou de
 * preconditie "alle doel-tabellen leeg" een uitspraak over een deelverzameling
 * zijn en zou `reset` de rijen niet weg kunnen halen — waarna hun `ownerId`'s na
 * een seed naar verwijderde users wijzen en de dagelijkse scan dangling FK's
 * meldt. De dev-deployment heeft zulke rijen aantoonbaar:
 * tests/integration/uploads/uploadRoundtrip.test.ts schrijft ze.
 *
 * De laad-tabellen staan vooraan zodat de telling in laad-volgorde leest; de
 * insluiting `MIGRATION_TABLES ⊇ MONITORED_TABLES` volgt uit de constructie.
 */
const MIGRATION_TABLES: readonly TableNames[] = [
  ...LOAD_TABLES,
  ...MONITORED_TABLES.filter((table) => !(LOAD_TABLES as readonly string[]).includes(table)),
];

type LoadTable = (typeof LOAD_TABLES)[number];
type MigrationTable = TableNames;

function assertMigrationTable(table: string): MigrationTable {
  if (!(MIGRATION_TABLES as readonly string[]).includes(table)) {
    throw new Error(
      `[migration] '${table}' is geen migratie-tabel. Toegestaan: ${MIGRATION_TABLES.join(", ")}`,
    );
  }
  return table as MigrationTable;
}

function assertLoadTable(table: string): LoadTable {
  if (!(LOAD_TABLES as readonly string[]).includes(table)) {
    throw new Error(
      `[migration] '${table}' wordt niet door de import gevuld. Toegestaan: ${LOAD_TABLES.join(", ")}`,
    );
  }
  return table as LoadTable;
}

// ── load-records ──────────────────────────────────────────────────────

/**
 * Batch-insert. De rijen komen kant-en-klaar binnen: FK's zijn al vervangen
 * door echte Convex-`_id`s en storage-sleutels door `_storage`-ids (dat doet
 * het script met zijn ID-map). Retourneert per rij het gemunte `_id`, zodat de
 * ID-map van de volgende laadstap gevuld kan worden.
 */
export const insertRows = internalMutation({
  args: {
    table: v.string(),
    rows: v.array(v.object({ sourceKey: v.string(), doc: v.any() })),
  },
  returns: v.array(v.object({ sourceKey: v.string(), id: v.string() })),
  handler: async (ctx, { table, rows }) => {
    const name = assertLoadTable(table);
    const out: Array<{ sourceKey: string; id: string }> = [];
    for (const row of rows) {
      const id = await ctx.db.insert(name, row.doc as Doc<LoadTable>);
      out.push({ sourceKey: row.sourceKey, id });
    }
    return out;
  },
});

/**
 * Tweede pass voor vooruit-verwijzingen (`groups.coverPhotoId`,
 * `albums.coverPhotoId`). Die kunnen niet in de eerste pass mee: groups en
 * albums verwijzen vooruit naar photos, terwijl photos via `ownerId` terug naar
 * users verwijst. Die cirkel is niet in één pass te schrijven.
 */
export const patchRefs = internalMutation({
  args: {
    table: v.string(),
    patches: v.array(v.object({ id: v.string(), field: v.string(), value: v.string() })),
  },
  returns: v.number(),
  handler: async (ctx, { table, patches }) => {
    const name = assertLoadTable(table);
    for (const patch of patches) {
      const doc = await ctx.db.get(patch.id as Id<LoadTable>);
      if (doc === null) {
        throw new Error(`[migration] patchRefs: ${name}/${patch.id} bestaat niet`);
      }
      await ctx.db.patch(patch.id as Id<LoadTable>, {
        [patch.field]: patch.value,
      } as Partial<Doc<LoadTable>>);
    }
    return patches.length;
  },
});

// ── preconditie + verify ──────────────────────────────────────────────

/**
 * Rij-aantallen per migratie-tabel plus het aantal storage-objecten.
 * `load-records` gebruikt dit als preconditie ("alle doel-tabellen leeg",
 * vóór de eerste schrijf gecontroleerd), `verify` als telling achteraf.
 */
export const tableCounts = internalQuery({
  args: {},
  returns: v.object({
    tables: v.record(v.string(), v.number()),
    storageObjects: v.number(),
  }),
  handler: async (ctx) => {
    const tables: Record<string, number> = {};
    for (const name of MIGRATION_TABLES) {
      tables[name] = (await ctx.db.query(name).collect()).length;
    }
    const storage = await ctx.db.system.query("_storage").collect();
    return { tables, storageObjects: storage.length };
  },
});

/**
 * Reconciliatie van storage, twee kanten op (WP12 §Toegevoegde invarianten):
 * elke `storageId` in een record moet bestaan, én elk object in `_storage` moet
 * aan minstens één record gekoppeld zijn. Dat laatste is exact de check die
 * WP10 dagelijks draait — beter 'm op T-0 al zien dan de volgende ochtend per
 * mail.
 */
export const storageInventory = internalQuery({
  args: { sampleSize: v.optional(v.number()) },
  returns: v.object({
    storageObjects: v.number(),
    referencedByRecords: v.number(),
    orphanCount: v.number(),
    orphanSample: v.array(v.string()),
    danglingCount: v.number(),
    danglingSample: v.array(v.string()),
    totalBytes: v.number(),
  }),
  handler: async (ctx, { sampleSize }) => {
    const sample = sampleSize ?? 10;
    const photos = await ctx.db.query("photos").collect();
    const users = await ctx.db.query("users").collect();
    const settlements = await ctx.db.query("settlements").collect();

    // WP25 (A-invariant 15): de formaten zijn verwezen storage. Anders wist
    // `prune-storage` na de backfill élk formaat (A-kernvondst 3). Zo ook de
    // foto van een afrekening (WP41c C1.1) en de kopie bij een pushbericht (WP59).
    const referenced = referencedStorageIds(photos, users, settlements, await pushMessagesWithPhoto(ctx.db));

    const storageDocs = await ctx.db.system.query("_storage").collect();
    const present = new Set(storageDocs.map((s) => s._id as string));
    const orphans = storageDocs.filter((s) => !referenced.has(s._id)).map((s) => s._id as string);
    const dangling = [...referenced].filter((id) => !present.has(id));

    return {
      storageObjects: storageDocs.length,
      referencedByRecords: referenced.size,
      orphanCount: orphans.length,
      orphanSample: orphans.slice(0, sample),
      danglingCount: dangling.length,
      danglingSample: dangling.slice(0, sample),
      totalBytes: storageDocs.reduce((sum, s) => sum + s.size, 0),
    };
  },
});

/**
 * Hoeveel groepen en albums een cover hebben (WP12b invariant 6). `verify` legt
 * dit naast de verwachting uit de bron (`dynamo-extract.json`). Alleen een
 * telling: de deployment kent geen bron-sleutels.
 */
export const coverCounts = internalQuery({
  args: {},
  returns: v.object({ groups: v.number(), albums: v.number() }),
  handler: async (ctx) => {
    const groups = await ctx.db.query("groups").collect();
    const albums = await ctx.db.query("albums").collect();
    return {
      groups: groups.filter((g) => g.coverPhotoId !== undefined).length,
      albums: albums.filter((a) => a.coverPhotoId !== undefined).length,
    };
  },
});

/**
 * Read-only variant van WP10's `internal.monitoring.integrityCheck`: dezelfde
 * scan, maar zonder monitoringRuns-rij en zonder drift-mail. `verify` draait
 * hem op T-0 zodat de uitkomst meteen in de terminal staat.
 */
export const integrityReport = internalQuery({
  args: {},
  returns: v.array(v.string()),
  handler: async (ctx) => collectDriftLines(ctx),
});

// ── load-files ────────────────────────────────────────────────────────

/**
 * Batch upload-URL's. Eén call per bestand zou over 1650+ objecten een
 * onnodige round-trip-berg opleveren; te grote batches lopen tegen de
 * geldigheidsduur van een URL aan, wat over een lijn van <20 Mbit/s meetelt.
 * Het script kiest de batchgrootte.
 */
export const generateUploadUrls = internalMutation({
  args: { count: v.number() },
  returns: v.array(v.string()),
  handler: async (ctx, { count }) => {
    if (count < 1 || count > 50) {
      throw new Error(`[migration] generateUploadUrls: count moet 1..50 zijn, kreeg ${count}`);
    }
    const urls: string[] = [];
    for (let i = 0; i < count; i++) {
      urls.push(await ctx.storage.generateUploadUrl());
    }
    return urls;
  },
});

// ── reset ─────────────────────────────────────────────────────────────

/**
 * Leegt één tabel in batches van maximaal `limit` rijen. Het script blijft
 * aanroepen tot `remaining` false is — één mutation die alles wist zou bij
 * prod-volume tegen de transactielimiet lopen.
 */
export const clearTable = internalMutation({
  args: { table: v.string(), limit: v.number() },
  returns: v.object({ deleted: v.number(), remaining: v.boolean() }),
  handler: async (ctx, { table, limit }) => {
    const name = assertMigrationTable(table);
    const docs = await ctx.db.query(name).take(limit);
    for (const doc of docs) {
      // WP25 A-invariant 16: een foto-rij neemt zijn formaten mee. Ze staan
      // niet in storage-map.json, dus na `reset` + `load-records` hingen ze
      // anders aan niets. Het origineel blijft staan, voor `load-records`.
      if (name === "photos") {
        for (const id of formatStorageIds(doc as Doc<"photos">)) {
          if (await ctx.db.system.get(id)) await ctx.storage.delete(id);
        }
      }
      // WP41c C1.1: een afrekening neemt haar foto mee. De import vult
      // `settlements` niet; na een reset stuurt het clubboek opnieuw.
      if (name === "settlements") await deleteSettlementImage(ctx, doc as Doc<"settlements">);
      // WP59 §A7: een pushbericht neemt de kopie van zijn foto mee.
      if (name === "pushMessages") await deletePushPhoto(ctx, doc as Doc<"pushMessages">);
      await ctx.db.delete(doc._id as Id<TableNames>);
    }
    const next = await ctx.db.query(name).take(1);
    return { deleted: docs.length, remaining: next.length > 0 };
  },
});

/**
 * Wist exact de opgegeven storage-objecten en verder niets (WP12 fix-cyclus 2,
 * R2-5). De bouwsteen onder `prune-storage`: tussen T-2 en T-0 kan een foto in
 * de oude app verwijderd worden, en dan staat het bestand op T-0 zonder record
 * in de storage. Zonder deze knop is de enige route naar "geen storage-orphans"
 * een `clearStorage`, en die kost de uren upload die het gefaseerde ontwerp
 * juist moest sparen.
 *
 * Welke ID's dat zijn wordt hier niet bepaald: die afweging (geen geladen record
 * én geen verwijzing uit convex-records.json) hoort in het script, dat beide
 * lagen kent. Deze mutation voert alleen uit.
 */
export const deleteStorageObjects = internalMutation({
  args: { ids: v.array(v.string()) },
  returns: v.object({ deleted: v.number() }),
  handler: async (ctx, { ids }) => {
    let deleted = 0;
    for (const id of ids) {
      await ctx.storage.delete(id as Id<"_storage">);
      deleted += 1;
    }
    return { deleted };
  },
});

/**
 * Leegt de file-storage in batches. Alleen voor `reset --all`. Het script maakt
 * `storage-map.json` in dezelfde beweging ongeldig: blijft die staan, dan
 * verwijst een volgende `load-records` naar storage-ID's die niet meer bestaan
 * — een stille corruptie-route.
 */
export const clearStorage = internalMutation({
  args: { limit: v.number() },
  returns: v.object({ deleted: v.number(), remaining: v.boolean() }),
  handler: async (ctx, { limit }) => {
    const docs = await ctx.db.system.query("_storage").take(limit);
    for (const doc of docs) {
      await ctx.storage.delete(doc._id);
    }
    const next = await ctx.db.system.query("_storage").take(1);
    return { deleted: docs.length, remaining: next.length > 0 };
  },
});
