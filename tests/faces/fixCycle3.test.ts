import { describe, expect, it, vi } from "vitest";
import type { FunctionReference } from "convex/server";
import { api, internal } from "../../convex/_generated/api";
import * as facesModule from "../../convex/faces";
import {
  as,
  claimOk,
  consent,
  drain,
  face,
  faceAt,
  facesApi,
  FakeService,
  finish,
  HOUR,
  inClub,
  LEFT,
  MINUTE,
  MODEL,
  newT,
  person,
  resultOk,
  sameAs,
  seedPhoto,
  seedWorld,
  settle,
  startRunOk,
  storedVectors,
  useFacesEnv,
  type R,
  type T,
  type World,
} from "./_faces";

// WP43 fix-cyclus 3 (red-team en audit deel b).
//   Besluit 17: een run die niets claimde terwijl er werk openstond, telt niet
//   als geslaagd; een run openhouden met alleen claim onderdrukt de melding
//   niet; kenmerken van een automatisch toegewezen gezicht buiten de kring van
//   zijn lid gaan weg; faces.sample geeft geen storage-link.
//   Audit deel b S1: 100 gezichten, afgerond op float32, passen onder de
//   bodygrens (A13).

useFacesEnv();

async function faceLines(t: T): Promise<string[]> {
  return ((await t.query(internal.migration.integrityReport, {})) as string[]).filter((l) =>
    /gezichtsherkenning/.test(l),
  );
}

describe("besluit 17: wat telt als een geslaagde run", () => {
  it("runs die beginnen en afmelden zonder te claimen, terwijl er werk openstaat: na 48 uur een melding", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    for (let h = 0; h <= 50; h += 10) {
      const runId = await startRunOk(t);
      expect((await finish(t, runId)).status).toBe(200);
      vi.advanceTimersByTime(10 * HOUR);
    }
    expect(await faceLines(t)).toHaveLength(1);
  });

  it("een run openhouden met alleen claim onderdrukt de melding niet", async () => {
    const t = newT();
    await seedWorld(t);
    await new FakeService().run(t); // geslaagd, leeg
    vi.advanceTimersByTime(HOUR);
    const runId = await startRunOk(t);
    for (let m = 0; m < 49 * 60; m += 9) {
      vi.advanceTimersByTime(9 * MINUTE);
      await claimOk(t, runId);
    }
    expect(await faceLines(t)).toHaveLength(1);
  }, 120_000);
});

describe("besluit 17: een automatisch gezicht buiten de kring verliest zijn kenmerken", () => {
  /** carol (alleen club) met een referentie; bob's foto met carol erop, automatisch. */
  async function autoCarol(t: T, w: World, service: FakeService) {
    await consent(t, "carol");
    const ref = await seedPhoto(t, w.users.carol, { albums: inClub(w) });
    service.set(ref.photoId, [face(LEFT, person(7))]);
    await settle(t, service);
    const faceId = await faceAt(t, "carol", ref.photoId, LEFT);
    await as.carol(t).mutation(facesApi.assign, { photoId: ref.photoId, userId: w.users.carol, faceId });
    await settle(t, service);
    const p = await seedPhoto(t, w.users.bob, { albums: inClub(w) });
    service.set(p.photoId, [face(LEFT, sameAs(7))]);
    await settle(t, service);
    expect((await storedVectors(t, [sameAs(7)])).length).toBeGreaterThan(0);
    return p.photoId;
  }

  it("het lid gaat uit de groep", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await autoCarol(t, w, service);
    await as.carol(t).mutation(api.groups.removeMember, { groupId: w.groups.club, userId: w.users.carol });
    await settle(t, service);
    expect(await storedVectors(t, [sameAs(7)])).toEqual([]);
  });

  it("de foto gaat uit het album", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    const photoId = await autoCarol(t, w, service);
    await as.bob(t).mutation(api.albums.removePhoto, { albumId: w.albums.club, photoId });
    await settle(t, service);
    expect(await storedVectors(t, [sameAs(7)])).toEqual([]);
  });

  it("de groep gaat weg", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await autoCarol(t, w, service);
    await as.bob(t).mutation(api.groups.remove, { groupId: w.groups.club });
    await settle(t, service);
    expect(await storedVectors(t, [sameAs(7)])).toEqual([]);
  });
});

describe("besluit 17: faces.sample geeft geen storage-link", () => {
  it("het antwoord bevat geen URL", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await consent(t, "carol");
    const p = await seedPhoto(t, w.users.carol, { albums: inClub(w) });
    service.set(p.photoId, [face(LEFT, person(7))]);
    await settle(t, service);
    await as.carol(t).mutation(facesApi.assign, { photoId: p.photoId, userId: w.users.carol });
    const fn = (facesModule as unknown as Record<string, { isAction?: boolean; isQuery?: boolean }>).sample;
    expect(fn, "faces.sample bestaat").toBeDefined();
    const ref = (internal as unknown as { faces: { sample: FunctionReference<"query" | "action", "internal"> } }).faces
      .sample;
    const out = fn!.isAction
      ? await t.action(ref as FunctionReference<"action", "internal">, { userId: w.users.carol })
      : await t.query(ref as FunctionReference<"query", "internal">, { userId: w.users.carol });
    const text = JSON.stringify(out);
    expect(text).not.toMatch(/https?:\/\//);
    expect(text).not.toMatch(/\/api\/storage\//);
    await drain(t);
  });
});

describe("audit deel b S1: 100 gezichten onder de bodygrens", () => {
  it("100 gezichten met kenmerken afgerond op float32 (slechtste notatie, 15 tekens) worden aangenomen", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const p = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    const runId = await startRunOk(t);
    await claimOk(t, runId);
    const worst = (i: number, j: number) => Number((-(0.000123456789 + i * 1e-12 + j * 1e-14)).toPrecision(9));
    const faces = Array.from({ length: 100 }, (_, i) => ({
      box: { x: Number(((i % 10) / 10.0001).toPrecision(9)), y: Number((Math.floor(i / 10) / 10.0001).toPrecision(9)), w: 0.0512345678, h: 0.0612345678 },
      score: 0.987654321,
      embedding: Array.from({ length: 128 }, (_, j) => worst(i, j)),
    }));
    const body: R = { runId, photoId: p.photoId, model: MODEL, faces };
    const size = new TextEncoder().encode(JSON.stringify(body)).byteLength;
    expect(size).toBeLessThan(256 * 1024);
    expect(size).toBeGreaterThan(180 * 1024); // het is echt het slechtste geval
    expect(await resultOk(t, body)).toBe("stored");
  });
});
