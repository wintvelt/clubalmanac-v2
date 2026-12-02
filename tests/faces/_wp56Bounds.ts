import { expect } from "vitest";
import type { FunctionReference, GenericDatabaseReader } from "convex/server";
import { api } from "../../convex/_generated/api";
import type { DataModel, Id } from "../../convex/_generated/dataModel";
import { DIM, type PhotoOfItem, type R, type T } from "./_faces";
import {
  diffRows,
  drainMetered,
  faceRows,
  fullReassessment,
  jobIds,
  SLOT,
  summaryRows,
  type Job,
  type Reads,
  type Wp56World,
} from "./_wp56";

// WP56 — gedeelde getallen en hulp voor de testbestanden van WP56 (wp56*.test.ts).
// WP58 splitste wp56.test.ts op zodat de bestanden naast elkaar draaien;
// de tests zelf zijn ongewijzigd. Spec: docs/work-packages/WP58-ci-sneller.md §A3.

// --- de getallen (§A4) -------------------------------------------------------------

export const MiB = 1024 * 1024;

/** Invariant 2: per toewijzing, al het geplande werk samen. */
export const PLANNED = {
  /** Een lid met hooguit 150 foto's (alice), of een groepje van 12 foto's. */
  typical: { documents: 25_000, bytes: 25 * MiB, calls: 10 },
  /** Het lid met de meeste foto's (carol: 800 automatisch, 50 referenties). */
  big: { documents: 50_000, bytes: 50 * MiB, calls: 20 },
  /** Tien groepjes kort na elkaar aan hetzelfde lid. */
  tenSame: { documents: 80_000, bytes: 80 * MiB, calls: 40 },
  /** Tien leden die elk een referentie kwijtraken, kort na elkaar: tien keer `typical`. */
  tenDifferent: { documents: 250_000, bytes: 250 * MiB, calls: 100 },
  /** Elke geplande aanroep afzonderlijk. */
  perCall: { documents: 8_000, bytes: 8 * MiB },
};

/** Invariant 3: één mutation, bij de omvang van invariant 2 (groepjes van 12 foto's). */
export const MUTATION = { assign: 600, unassign: 600, assignCluster: 300, markNotMember: 200, bytes: 1 * MiB };

/** Invariant 6: één read, bij de omvang van invariant 2. */
export const READ = { onPhoto: 50, clusterMembers: 300, clusterSummaries: 50 };

/** Invariant 5: een pagina van "Foto's van …". */
export const PAGE = { max: 100, documents: 8_000, legacy: 100 };

// --- forward-declared (bestaat nog niet) -------------------------------------------

export type PageOpts = { numItems: number; cursor: string | null };
export type PhotoPage = { page: PhotoOfItem[]; isDone: boolean; continueCursor: string };

export const wp56 = (
  api as unknown as {
    faces: {
      photosOfPage: FunctionReference<
        "query",
        "public",
        { userId: Id<"users">; groupId?: Id<"groups">; paginationOpts: PageOpts },
        PhotoPage
      >;
      clusterMembers: FunctionReference<
        "query",
        "public",
        { groupId: Id<"groups">; clusterId: string },
        { photoCount: number; members: { userId: Id<"users">; already: number }[] }
      >;
    };
  }
).faces;

// --- hulp ---------------------------------------------------------------------------

/** De database met de indexen van het schema (de `T` van de helpers is ongetypeerd). */
export const typed = (db: unknown) => db as GenericDatabaseReader<DataModel>;

/** Een eenheidsvector uit (dimensie, gewicht)-paren; de gewichten zijn al genormeerd. */
export function mix(parts: [number, number][]): number[] {
  const v = new Array<number>(DIM).fill(0);
  for (const [d, x] of parts) v[d] = x;
  return v;
}

/**
 * Invariant 1, het orakel: na het geplande werk verandert een volledige
 * herbeoordeling van elke foto niets meer, aan geen enkel gezicht en aan geen
 * samenvatting. Zo is de uitkomst gelijk aan die van de huidige volledige
 * herbeoordeling na dezelfde toewijzing.
 */
export async function expectSameAsFull(t: T): Promise<void> {
  const faces = await faceRows(t);
  const sums = await summaryRows(t);
  await fullReassessment(t);
  expect(diffRows(faces, await faceRows(t)), "gezichten die de volledige herbeoordeling nog verandert").toEqual([]);
  expect(await summaryRows(t), "samenvattingen na de volledige herbeoordeling").toEqual(sums);
}

/** Het gezicht op de plek `box` van een foto, rechtstreeks uit de database. */
export async function rowAt(t: T, photoId: Id<"photos">, box: { x: number; y: number }): Promise<R> {
  const row = await t.run(async (ctx) => {
    const faces = await typed(ctx.db)
      .query("faces")
      .withIndex("by_photo", (q) => q.eq("photoId", photoId))
      .collect();
    const f = faces.find((x) => Math.abs(x.box.x - box.x) < 1e-6 && Math.abs(x.box.y - box.y) < 1e-6);
    if (!f) return null;
    const e = await typed(ctx.db)
      .query("faceEmbeddings")
      .withIndex("by_face", (q) => q.eq("faceId", f._id))
      .first();
    return { ...f, embedding: e !== null };
  });
  expect(row, `geen gezicht op ${JSON.stringify(box)}`).not.toBeNull();
  return row as R;
}

export function expectPlanned(
  res: { reads: Reads; jobs: Job[]; stopped: boolean },
  bound: { documents: number; bytes: number; calls: number },
  label: string,
): void {
  const ran = res.jobs.filter((j) => j.state === "success" || j.state === "failed");
  if (!res.stopped) {
    expect(res.jobs.filter((j) => j.state === "failed").map((j) => j.name), `${label}: geplande functies die faalden`).toEqual(
      [],
    );
  }
  expect.soft(res.reads.documents, `${label}: documenten, al het geplande werk samen`).toBeLessThanOrEqual(bound.documents);
  expect.soft(res.reads.bytes, `${label}: bytes, al het geplande werk samen`).toBeLessThanOrEqual(bound.bytes);
  expect.soft(ran.length, `${label}: geplande aanroepen`).toBeLessThanOrEqual(bound.calls);
  expect.soft(res.reads.maxDocuments, `${label}: documenten in één geplande aanroep`).toBeLessThanOrEqual(
    PLANNED.perCall.documents,
  );
  expect.soft(res.reads.maxBytes, `${label}: bytes in één geplande aanroep`).toBeLessThanOrEqual(PLANNED.perCall.bytes);
}

/** Wat er gepland staat sinds `before` laten lopen, met de meter, en begrenzen. */
export async function plannedAfter(
  t: T,
  label: string,
  bound: { documents: number; bytes: number; calls: number },
  act: () => Promise<unknown>,
): Promise<{ reads: Reads; jobs: Job[]; stopped: boolean }> {
  const before = await jobIds(t);
  await act();
  const res = await drainMetered(t, before, { documents: Math.round(1.2 * bound.documents) });
  expect.soft(res.stopped, `${label}: gestopt boven 1,2 keer ${bound.documents} documenten`).toBe(false);
  expectPlanned(res, bound, label);
  return res;
}

/** Per foto: wie er op de plek van alice' open gezichten (SLOT.x) staat. */
export async function xOwners(t: T, world: Wp56World): Promise<Map<string, string | null>> {
  const rows = await t.run(async (ctx) => {
    const out: [string, string | null][] = [];
    for (const faceId of world.xFaces.values()) {
      const f = await ctx.db.get(faceId);
      out.push([faceId as string, f?.userId ?? null]);
    }
    return out;
  });
  return new Map(rows);
}

/** Op hoeveel van zijn foto's `userId` automatisch staat (plek SLOT.auto). */
export async function autoCount(t: T, world: Wp56World, userId: Id<"users">): Promise<number> {
  const photos = world.autoPhotos.get(userId) ?? [];
  return await t.run(async (ctx) => {
    let n = 0;
    for (const photoId of photos) {
      const faces = await typed(ctx.db)
        .query("faces")
        .withIndex("by_photo", (q) => q.eq("photoId", photoId))
        .collect();
      if (faces.some((f) => f.box.x === SLOT.auto.x && f.userId === userId && f.how === "auto")) n++;
    }
    return n;
  });
}
