import { convexTest } from "convex-test";
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, expect, vi } from "vitest";
import type { FunctionReference, GenericDatabaseReader } from "convex/server";
import type { DataModel } from "../../convex/_generated/dataModel";
import schema from "../../convex/schema";
import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { modules } from "../_helpers/modules";
import { registerUser, withUser } from "../_helpers/auth";
import { seedMember } from "../_helpers/membership";
import { faceOrientation } from "../../convex/lib/faceCascade";
import { hasCompleteFormats } from "../../convex/lib/formatSet";

// WP43 — gedeelde opzet voor de tests van gezichtsherkenning.
// Spec: docs/work-packages/WP43-gezichtsherkenning.md §Spec-criticus
// aanvullingen (A4 indelen, A6 gegevens, A7 de routes, A8 de functies voor de
// app, A10 cascades, A11 bewaking).
//
// De service zelf zit hier niet in. `FakeService` speelt hem na over de vijf
// routes van A7: per foto een vaste lijst gezichten (plek in ruwe pixels,
// score, kenmerken), of een fout. `settle` laat geplande functies en runs
// lopen tot er niets meer te doen is. Zo zijn de tests onafhankelijk van open
// vraag 1 (A15): of Convex een foto opnieuw aan de service geeft of zelf
// opnieuw indeelt, na `settle` is het resultaat hetzelfde.
//
// Kenmerken zijn verzonnen eenheidsvectoren van 128 getallen: dezelfde
// "persoon" geeft cosinus ≈ 1, twee personen 0. Geen foto's van mensen.

export type T = ReturnType<typeof convexTest>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type R = Record<string, any>;

/** 64 hex-tekens, verzonnen. */
export const SECRET = "9c2e7a41f0b85d36e1c4a9f27b0d58e3a6c1f49e2b7d05a8c3e6f1a94b2d7c05";
export const SECRET_HEADER = "X-Faces-Secret";
/** A2: de naam van het model in elk resultaat. */
export const MODEL = "yunet-2023mar+sface-2021dec";
export const DIM = 128;
export const FIXED_NOW = new Date("2026-12-01T12:00:00.000Z").getTime();
export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

// --- forward-declared refs (convex/faces.ts bestaat nog niet) ---------------

export type Box = { x: number; y: number; w: number; h: number };
export type OnPhoto = {
  scanned: boolean;
  faces: { _id: string; box: Box; userId: Id<"users"> | null }[];
  people: { _id: Id<"users">; name?: string }[];
};

export type Cluster = {
  clusterId: string;
  faces: { _id: string; photoId: Id<"photos">; box: Box; exifOrientation: number; hasFormats: boolean }[];
};

/** WP51 §A2: een foto in de lijst van `photosOf`, zoals in het album-raster. */
export type PhotoOfItem = { photo: R; owner: R | null };

export const facesApi = (
  api as unknown as {
    faces: {
      myConsent: FunctionReference<"query", "public", Record<string, never>, boolean>;
      setConsent: FunctionReference<"mutation", "public", { on: boolean }, unknown>;
      assign: FunctionReference<
        "mutation",
        "public",
        { photoId: Id<"photos">; userId: Id<"users">; faceId?: string },
        unknown
      >;
      unassign: FunctionReference<"mutation", "public", { photoId: Id<"photos">; userId: Id<"users"> }, unknown>;
      onPhoto: FunctionReference<"query", "public", { photoId: Id<"photos"> }, OnPhoto>;
      photosOf: FunctionReference<
        "query",
        "public",
        { userId: Id<"users">; groupId?: Id<"groups"> },
        PhotoOfItem[]
      >;
      consentingMembers: FunctionReference<
        "query",
        "public",
        { groupId: Id<"groups"> },
        { _id: Id<"users">; name?: string }[]
      >;
      // WP56 invariant 5: `faces.clusters` is weg; `clusterSummaries` (WP53) heeft dezelfde toegang.
      clusterSummaries: FunctionReference<
        "query",
        "public",
        { groupId: Id<"groups">; paginationOpts: { numItems: number; cursor: string | null } },
        { page: R[]; isDone: boolean; continueCursor: string }
      >;
      assignCluster: FunctionReference<
        "mutation",
        "public",
        { groupId: Id<"groups">; clusterId: string; userId: Id<"users"> },
        { assigned: number }
      >;
      markNotMember: FunctionReference<
        "mutation",
        "public",
        { groupId: Id<"groups">; clusterId: string },
        { marked: number }
      >;
    };
  }
).faces;

export const facesInternal = (
  internal as unknown as {
    faces: {
      status: FunctionReference<"query", "internal", Record<string, never>, R>;
      inspect: FunctionReference<"query", "internal", { userId: Id<"users"> }, R>;
      forgetExpired: FunctionReference<"mutation", "internal", Record<string, never>, unknown>;
    };
  }
).faces;

// --- omgeving -----------------------------------------------------------------

export function newT(): T {
  return convexTest(schema, modules);
}

const ENV_NAMES = ["FACES_SECRET", "WEBMASTER_EMAILS"] as const;

/** Vaste klok (fake timers, voor de geplande functies) en een schone env. */
export function useFacesEnv(): void {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(FIXED_NOW);
    for (const n of ENV_NAMES) delete process.env[n];
  });
  afterEach(() => {
    for (const n of ENV_NAMES) delete process.env[n];
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
}

// --- wereld -------------------------------------------------------------------

export const WEBMASTER_EMAIL = "wm@x.com";

/**
 * Club "De Heeren": bob oprichter (admin), alice en carol leden, frank admin
 * (geen oprichter). Groep "Ander": dave oprichter, erin lid. wm is webmaster
 * en nergens lid. Per groep één album. Het geheim staat op de deployment.
 * Gezichtsherkenning staat in beide groepen aan (besluit 20), tenzij
 * `faces: false`.
 */
// Besluit 20: de schakelaar per groep (forward-declared; bestaat nog niet).
export const groupsFaces = (
  api as unknown as {
    groups: {
      setFaceRecognition: FunctionReference<"mutation", "public", { groupId: Id<"groups">; on: boolean }, unknown>;
    };
  }
).groups;

export async function seedWorld(t: T, opts: { faces?: boolean } = {}) {
  const alice = await registerUser(t, "user_alice", "alice@x.com", "Alice");
  const bob = await registerUser(t, "user_bob", "bob@x.com", "Bob");
  const carol = await registerUser(t, "user_carol", "carol@x.com", "Carol");
  const dave = await registerUser(t, "user_dave", "dave@x.com", "Dave");
  const erin = await registerUser(t, "user_erin", "erin@x.com", "Erin");
  const frank = await registerUser(t, "user_frank", "frank@x.com", "Frank");
  const wm = await registerUser(t, "user_wm", WEBMASTER_EMAIL, "Webmaster");
  const { club, other, clubAlbum, otherAlbum } = await t.run(async (ctx) => {
    const club = await ctx.db.insert("groups", { name: "De Heeren", createdBy: bob, createdAt: Date.now() });
    const other = await ctx.db.insert("groups", { name: "Ander", createdBy: dave, createdAt: Date.now() });
    const clubAlbum = await ctx.db.insert("albums", {
      groupId: club,
      name: "Weekend",
      createdBy: bob,
      createdAt: Date.now(),
    });
    const otherAlbum = await ctx.db.insert("albums", {
      groupId: other,
      name: "Reis",
      createdBy: dave,
      createdAt: Date.now(),
    });
    return { club, other, clubAlbum, otherAlbum };
  });
  await seedMember(t, { groupId: club, userId: bob, role: "admin" });
  await seedMember(t, { groupId: club, userId: alice, role: "member" });
  await seedMember(t, { groupId: club, userId: carol, role: "member" });
  await seedMember(t, { groupId: club, userId: frank, role: "admin" });
  await seedMember(t, { groupId: other, userId: dave, role: "admin" });
  await seedMember(t, { groupId: other, userId: erin, role: "member" });
  process.env.WEBMASTER_EMAILS = WEBMASTER_EMAIL;
  process.env.FACES_SECRET = SECRET;
  // Besluit 20: standaard staat de schakelaar uit; de tests zetten hem in beide
  // groepen aan via de oprichter, tenzij `faces: false`.
  if (opts.faces !== false) {
    await withUser(t, "user_bob").mutation(groupsFaces.setFaceRecognition, { groupId: club, on: true });
    await withUser(t, "user_dave").mutation(groupsFaces.setFaceRecognition, { groupId: other, on: true });
  }
  return {
    users: { alice, bob, carol, dave, erin, frank, wm },
    groups: { club, other },
    albums: { club: clubAlbum, other: otherAlbum },
  };
}
export type World = Awaited<ReturnType<typeof seedWorld>>;

export const as = {
  alice: (t: T) => withUser(t, "user_alice"),
  bob: (t: T) => withUser(t, "user_bob"),
  carol: (t: T) => withUser(t, "user_carol"),
  dave: (t: T) => withUser(t, "user_dave"),
  erin: (t: T) => withUser(t, "user_erin"),
  frank: (t: T) => withUser(t, "user_frank"),
  wm: (t: T) => withUser(t, "user_wm", WEBMASTER_EMAIL),
};
export type Who = keyof typeof as;

/** Herkenbare bytes per beeld: zo is te zien welk beeld een route gaf. */
function bytesOf(label: string): Uint8Array<ArrayBuffer> {
  const text = new TextEncoder().encode(label);
  const out = new Uint8Array(new ArrayBuffer(4 + text.length));
  out.set([0xff, 0xd8, 0xff, 0xe0]);
  out.set(text, 4);
  return out;
}

let photoSeq = 0;

export type SeededPhoto = { photoId: Id<"photos">; groot: Uint8Array; original: Uint8Array; klein: Uint8Array };

/**
 * Een foto van `owner`, met formaten (tenzij `formats: false`), in de
 * gegeven albums. Rechtstreeks in de database, zonder upload-pijplijn.
 */
export async function seedPhoto(
  t: T,
  owner: Id<"users">,
  opts: {
    albums?: { albumId: Id<"albums">; groupId: Id<"groups"> }[];
    formats?: boolean;
    orientation?: number;
    video?: boolean;
    takenAt?: number;
    createdAt?: number;
  } = {},
): Promise<SeededPhoto> {
  const n = ++photoSeq;
  const original = bytesOf(`origineel-${n}`);
  const klein = bytesOf(`klein-${n}`);
  const groot = bytesOf(`groot-${n}`);
  const photoId = await t.run(async (ctx) => {
    const storageId = await ctx.storage.store(new Blob([original], { type: "image/jpeg" }));
    const formats =
      opts.formats === false
        ? undefined
        : {
            klein: await ctx.storage.store(new Blob([klein], { type: "image/jpeg" })),
            groot: await ctx.storage.store(new Blob([groot], { type: "image/jpeg" })),
          };
    const photoId = await ctx.db.insert("photos", {
      ownerId: owner,
      storageId,
      mimeType: "image/jpeg",
      width: 1600,
      height: 1200,
      ...(formats ? { formats } : {}),
      ...(opts.orientation !== undefined ? { exifOrientation: opts.orientation } : {}),
      ...(opts.video ? { video: { key: `videos/test-${n}.mp4`, durationMs: 4000, bytes: 1000 } } : {}),
      ...(opts.takenAt !== undefined ? { takenAt: opts.takenAt } : {}),
      createdAt: opts.createdAt ?? Date.now(),
    });
    for (const a of opts.albums ?? []) {
      await ctx.db.insert("albumPhotos", {
        albumId: a.albumId,
        photoId,
        groupId: a.groupId,
        addedAt: Date.now(),
        addedBy: owner,
      });
    }
    return photoId;
  });
  return { photoId, groot, original, klein };
}

/** Een foto in het album van de club. */
export function inClub(w: World) {
  return [{ albumId: w.albums.club, groupId: w.groups.club }];
}
/** Een foto in het album van Ander. */
export function inOther(w: World) {
  return [{ albumId: w.albums.other, groupId: w.groups.other }];
}

// --- kenmerken en plekken -------------------------------------------------------

/** Een eenheidsvector: "persoon" i. Cosinus met zichzelf 1, met een ander 0. */
export function person(i: number): number[] {
  const v = new Array<number>(DIM).fill(0);
  v[i % DIM] = 1;
  return v;
}

/** Dezelfde persoon op een andere foto: cosinus ≈ 0,995 met `person(i)`. */
export function sameAs(i: number): number[] {
  const v = person(i).map((x) => x * 0.995);
  v[(i + 64) % DIM] = Math.sqrt(1 - 0.995 * 0.995);
  return v;
}

export const LEFT: Box = { x: 0.1, y: 0.2, w: 0.2, h: 0.25 };
export const RIGHT: Box = { x: 0.6, y: 0.2, w: 0.2, h: 0.25 };
export const MIDDLE: Box = { x: 0.4, y: 0.5, w: 0.15, h: 0.2 };

export type FakeFace = { box: Box; score: number; embedding: number[] };

export function face(box: Box, embedding: number[], score = 0.95): FakeFace {
  return { box, score, embedding };
}

// --- de routes ----------------------------------------------------------------

export type Opts = { secret?: string | null; headers?: Record<string, string> };

function headersFor(opts: Opts, json: boolean): Record<string, string> {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  const secret = opts.secret === undefined ? SECRET : opts.secret;
  if (secret !== null) headers[SECRET_HEADER] = secret;
  if (json) headers["Content-Type"] = "application/json";
  return headers;
}

export async function postJson(t: T, path: string, body: unknown, opts: Opts = {}): Promise<Response> {
  return await t.fetch(path, {
    method: "POST",
    headers: headersFor(opts, true),
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

export async function startRun(t: T, opts: Opts = {}): Promise<Response> {
  return await postJson(t, "/faces/runs", {}, opts);
}

/** Begint een run die moet lukken; geeft het runId. */
export async function startRunOk(t: T): Promise<string> {
  const res = await startRun(t);
  const text = await res.text();
  expect(res.status, `POST /faces/runs: ${res.status} ${text}`).toBe(200);
  const runId = (JSON.parse(text) as R).runId;
  expect(typeof runId).toBe("string");
  return runId as string;
}

export async function claim(t: T, runId: string, limit?: number, opts: Opts = {}): Promise<Response> {
  return await postJson(t, "/faces/claim", limit === undefined ? { runId } : { runId, limit }, opts);
}

export type Claimed = { photoId: Id<"photos">; orientation: number };

export async function claimOk(t: T, runId: string, limit?: number): Promise<Claimed[]> {
  const res = await claim(t, runId, limit);
  const text = await res.text();
  expect(res.status, `POST /faces/claim: ${res.status} ${text}`).toBe(200);
  return (JSON.parse(text) as R).photos as Claimed[];
}

export async function image(t: T, runId: string, photoId: string, opts: Opts = {}): Promise<Response> {
  const q = `?run=${encodeURIComponent(runId)}&photo=${encodeURIComponent(photoId)}`;
  return await t.fetch(`/faces/image${q}`, { method: "GET", headers: headersFor(opts, false) });
}

export async function result(t: T, body: unknown, opts: Opts = {}): Promise<Response> {
  return await postJson(t, "/faces/result", body, opts);
}

export async function resultOk(t: T, body: R): Promise<"stored" | "skipped"> {
  const res = await result(t, body);
  const text = await res.text();
  expect(res.status, `POST /faces/result: ${res.status} ${text}`).toBe(200);
  return (JSON.parse(text) as R).result as "stored" | "skipped";
}

export async function finish(t: T, runId: string, opts: Opts = {}): Promise<Response> {
  return await postJson(t, "/faces/finish", { runId }, opts);
}

// --- de nep-service -------------------------------------------------------------

export type RunReport = { runId: string; claimed: Claimed[]; stored: string[]; skipped: string[] };

/**
 * Speelt de service na. `faces` per foto-id (geen regel: geen gezichten),
 * `failing`: foto's waarvoor hij een fout meldt. Eén `run` doet wat de echte
 * service doet (A12): run beginnen, claimen tot het leeg is, per foto het beeld
 * en een resultaat, afmelden.
 */
export class FakeService {
  faces = new Map<string, FakeFace[]>();
  failing = new Set<string>();

  set(photoId: string, faces: FakeFace[]): this {
    this.faces.set(photoId, faces);
    return this;
  }

  async run(t: T): Promise<RunReport> {
    const runId = await startRunOk(t);
    const report: RunReport = { runId, claimed: [], stored: [], skipped: [] };
    for (let round = 0; round < 50; round++) {
      const batch = await claimOk(t, runId);
      if (batch.length === 0) break;
      for (const item of batch) {
        report.claimed.push(item);
        const img = await image(t, runId, item.photoId);
        expect(img.status, `GET /faces/image voor een geclaimde foto`).toBe(200);
        await img.arrayBuffer();
        const body = this.failing.has(item.photoId)
          ? { runId, photoId: item.photoId, error: "beeld onleesbaar" }
          : { runId, photoId: item.photoId, model: MODEL, faces: this.faces.get(item.photoId) ?? [] };
        const outcome = await resultOk(t, body);
        (outcome === "stored" ? report.stored : report.skipped).push(item.photoId);
      }
    }
    const done = await finish(t, runId);
    expect(done.status).toBe(200);
    return report;
  }
}

/** Alle geplande functies laten lopen (fake timers). */
export async function drain(t: T): Promise<void> {
  await t.finishAllScheduledFunctions(vi.runAllTimers);
}

/**
 * Geplande functies en runs tot een run niets meer krijgt. Werkt voor elke
 * keuze in open vraag 1: wat opnieuw door de service moet, gaat er hier door.
 */
export async function settle(t: T, service: FakeService): Promise<RunReport[]> {
  const reports: RunReport[] = [];
  for (let i = 0; i < 10; i++) {
    await drain(t);
    const report = await service.run(t);
    reports.push(report);
    if (report.claimed.length === 0) {
      await drain(t);
      return reports;
    }
  }
  throw new Error("settle: na 10 runs nog steeds werk");
}

// --- lezen via de app ---------------------------------------------------------

export async function onPhoto(t: T, who: Who, photoId: Id<"photos">): Promise<OnPhoto> {
  return await as[who](t).query(facesApi.onPhoto, { photoId });
}

export async function photosOf(t: T, who: Who, userId: Id<"users">): Promise<Id<"photos">[]> {
  // WP51 §A2: de lijst geeft objecten; de tests van WP43 vergelijken id's.
  return (await as[who](t).query(facesApi.photosOf, { userId })).map((x) => x.photo._id as Id<"photos">);
}

export async function consent(t: T, who: Who, on = true): Promise<void> {
  await as[who](t).mutation(facesApi.setConsent, { on });
}

function sameBox(a: Box, b: Box): boolean {
  return (["x", "y", "w", "h"] as const).every((k) => Math.abs(a[k] - b[k]) < 1e-6);
}

/** Het id van het gezicht op die plek (zoals `who` het ziet). */
export async function faceAt(t: T, who: Who, photoId: Id<"photos">, box: Box): Promise<string> {
  const view = await onPhoto(t, who, photoId);
  const found = view.faces.find((f) => sameBox(f.box, box));
  expect(found, `geen gezicht op ${JSON.stringify(box)}`).toBeDefined();
  return found!._id;
}

/** Wie er volgens `who` op het gezicht op die plek staat. */
export async function whoAt(t: T, who: Who, photoId: Id<"photos">, box: Box): Promise<Id<"users"> | null> {
  const view = await onPhoto(t, who, photoId);
  const found = view.faces.find((f) => sameBox(f.box, box));
  expect(found, `geen gezicht op ${JSON.stringify(box)}`).toBeDefined();
  return found!.userId;
}

export async function peopleOn(t: T, who: Who, photoId: Id<"photos">): Promise<Id<"users">[]> {
  return (await onPhoto(t, who, photoId)).people.map((p) => p._id).sort();
}

/**
 * Een lid met toestemming en één referentie: zijn gezicht (persoon `i`) op een
 * eigen foto in de club, door hemzelf aangewezen. Geeft die foto.
 */
export async function withReference(
  t: T,
  w: World,
  service: FakeService,
  who: "alice" | "carol" | "bob" | "frank",
  i: number,
): Promise<Id<"photos">> {
  await consent(t, who);
  const { photoId } = await seedPhoto(t, w.users[who], { albums: inClub(w) });
  service.set(photoId, [face(LEFT, person(i))]);
  await settle(t, service);
  const faceId = await faceAt(t, who, photoId, LEFT);
  await as[who](t).mutation(facesApi.assign, { photoId, userId: w.users[who], faceId });
  await settle(t, service);
  return photoId;
}

// --- weigeringen --------------------------------------------------------------

export async function caught(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (e) {
    return e;
  }
  throw new Error("de aanroep had moeten falen");
}

/** Precies de ConvexError met deze code. */
export async function expectCode(promise: Promise<unknown>, code: string): Promise<void> {
  const err = await caught(promise);
  expect(err, String(err)).toBeInstanceOf(ConvexError);
  expect((err as ConvexError<{ code: string }>).data).toMatchObject({ code });
}

// --- de database doorzoeken ---------------------------------------------------

/** Tabellen die er vóór WP43 al waren. Alles daarbuiten is van WP43. */
export const PRE_WP43_TABLES = [
  "users",
  "deletedClerkSubjects",
  "groups",
  "memberships",
  "albums",
  "albumPhotos",
  "photos",
  "uploadIdempotency",
  "videoUploadRequests",
  "filmProjects",
  "filmOriginals",
  "originalRequests",
  "invites",
  "inviteBounceEvents",
  "features",
  "featureUpvotes",
  "films",
  "settlements",
  "albumLastSeen",
  "userVisits",
  "monitoringRuns",
];

export function allTables(): string[] {
  return Object.keys((schema as unknown as { tables: Record<string, unknown> }).tables);
}

export function wp43Tables(): string[] {
  return allTables().filter((n) => !PRE_WP43_TABLES.includes(n));
}

export async function docsOf(t: T, tables: string[]): Promise<{ table: string; doc: R }[]> {
  return await t.run(async (ctx) => {
    const out: { table: string; doc: R }[] = [];
    for (const table of tables) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      for (const doc of await (ctx.db as any).query(table).collect()) out.push({ table, doc: doc as R });
    }
    return out;
  });
}

function walk(value: unknown, path: string, visit: (v: unknown, path: string) => void): void {
  visit(value, path);
  if (Array.isArray(value)) value.forEach((x, i) => walk(x, `${path}[${i}]`, visit));
  else if (value !== null && typeof value === "object") {
    for (const [k, x] of Object.entries(value as R)) walk(x, `${path}.${k}`, visit);
  }
}

/** Waar in deze tabellen het id voorkomt (niet als eigen `_id` van de rij). */
export async function refsTo(t: T, id: string, tables: string[] = allTables()): Promise<string[]> {
  const found: string[] = [];
  for (const { table, doc } of await docsOf(t, tables)) {
    const { _id, ...rest } = doc;
    walk(rest, `${table}/${_id}`, (v, path) => {
      if (v === id) found.push(path);
    });
  }
  return found;
}

function sameVector(a: unknown, b: number[]): boolean {
  return (
    Array.isArray(a) &&
    a.length === b.length &&
    a.every((x, i) => typeof x === "number" && Math.abs(x - b[i]!) < 1e-6)
  );
}

/** Of een van deze vectoren ergens in de database staat. */
export async function storedVectors(t: T, vectors: number[][]): Promise<string[]> {
  const found: string[] = [];
  for (const { table, doc } of await docsOf(t, allTables())) {
    walk(doc, `${table}/${doc._id}`, (v, path) => {
      if (vectors.some((vec) => sameVector(v, vec))) found.push(path);
    });
  }
  return found;
}

/** Een lijst van minstens 16 getallen ergens in een antwoord: kenmerken lekken. */
export function numberArrays(value: unknown): string[] {
  const found: string[] = [];
  walk(value, "$", (v, path) => {
    if (Array.isArray(v) && v.length >= 16 && v.every((x) => typeof x === "number")) found.push(path);
  });
  return found;
}

// --- groepjes (besluit 9-11) ------------------------------------------------------

/**
 * De groepjes van een groep zoals de oude read `faces.clusters` ze gaf (WP43
 * A4 Groepjes 4, WP51 §A3). WP56 invariant 5: die read is weg. De toegang
 * loopt via `clusterSummaries` (dezelfde `requireFounder`: lid NOT_ALLOWED,
 * geen lid NOT_MEMBER); de inhoud komt uit de database, met precies de regel
 * van de oude read: open gezichten (kenmerken, geen lid, geen "geen lid", een
 * groepje, de 30 dagen niet voorbij) op foto's in een album van de groep, de
 * oudste eerst, de grootste groepjes eerst; met de schakelaar uit niets.
 */
export async function clustersOf(t: T, who: Who, groupId: Id<"groups">): Promise<Cluster[]> {
  await as[who](t).query(facesApi.clusterSummaries, { groupId, paginationOpts: { numItems: 1, cursor: null } });
  return (await t.run(async (c) => {
    const ctx = { db: c.db as unknown as GenericDatabaseReader<DataModel>, storage: c.storage };
    const group = await ctx.db.get(groupId);
    if (!group || group.faceRecognition !== true) return [];
    const now = Date.now();
    const aps = await ctx.db
      .query("albumPhotos")
      .withIndex("by_group", (q) => q.eq("groupId", groupId))
      .collect();
    const open = [];
    for (const photoId of new Set(aps.map((ap) => ap.photoId))) {
      for (const f of await ctx.db
        .query("faces")
        .withIndex("by_photo", (q) => q.eq("photoId", photoId))
        .collect()) {
        if (f.open !== true || f.userId !== undefined || f.notMember === true || f.hasEmbedding !== true) continue;
        if (f.cluster === undefined || (f.expiresAt ?? 0) <= now) continue;
        open.push(f);
      }
    }
    open.sort((a, b) => a._creationTime - b._creationTime);
    const byCluster = new Map<string, typeof open>();
    for (const f of open) byCluster.set(f.cluster!, [...(byCluster.get(f.cluster!) ?? []), f]);
    const info = new Map<string, { exifOrientation: number; hasFormats: boolean }>();
    const out = [];
    for (const [clusterId, faces] of [...byCluster.entries()].sort((a, b) => b[1].length - a[1].length)) {
      const shown = [];
      for (const f of faces) {
        if (!info.has(f.photoId)) {
          const p = await ctx.db.get(f.photoId);
          info.set(f.photoId, {
            exifOrientation: faceOrientation(p?.exifOrientation),
            hasFormats: p ? await hasCompleteFormats(c as unknown as Parameters<typeof hasCompleteFormats>[0], p) : false,
          });
        }
        const { x, y, w, h } = f.box;
        shown.push({ _id: f._id as string, photoId: f.photoId, box: { x, y, w, h }, ...info.get(f.photoId)! });
      }
      out.push({ clusterId, faces: shown });
    }
    return out;
  })) as Cluster[];
}

/** Per groepje de foto-id's, gesorteerd; de groepjes op grootte en daarna op inhoud. */
export function shapeOf(clusters: Cluster[]): string[][] {
  return clusters
    .map((c) => c.faces.map((f) => f.photoId as string).sort())
    .sort((a, b) => b.length - a.length || a.join().localeCompare(b.join()));
}

/** De wisronde van FC2 (de cron roept hem elk uur aan). */
export async function forget(t: T): Promise<void> {
  await t.mutation(facesInternal.forgetExpired, {});
}

// --- fix-cyclus 1 (audit WP43a) ----------------------------------------------------

/**
 * Alleen wat nu gepland staat laten lopen, niet wat voor later gepland is
 * (bv. een ronde die op de volgende dag wacht, besluit 15).
 */
export async function drainSoon(t: T): Promise<void> {
  for (let i = 0; i < 8; i++) {
    vi.advanceTimersByTime(1000);
    await t.finishInProgressScheduledFunctions();
  }
}

/** Het aantal geplande functies dat nog moet lopen. */
export async function pendingScheduled(t: T): Promise<number> {
  return await t.run(async (ctx) => {
    const all = await ctx.db.system.query("_scheduled_functions").collect();
    return all.filter((f) => f.state.kind === "pending" || f.state.kind === "inProgress").length;
  });
}

/** Een upload-reservering die al klaar is, voor een bestaande foto (zoals na een eerdere upload). */
export async function completedUpload(
  t: T,
  ownerId: Id<"users">,
  clientUploadId: string,
  photoId: Id<"photos">,
  videoKey?: string,
): Promise<void> {
  await t.run(async (ctx) => {
    await ctx.db.insert("uploadIdempotency", {
      ownerId,
      clientUploadId,
      status: "completed",
      photoId,
      createdAt: Date.now(),
      completedAt: Date.now(),
      ...(videoKey ? { videoKey } : {}),
    });
  });
}
