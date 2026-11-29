import { describe, expect, it, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import {
  as,
  consent,
  expectCode,
  facesApi,
  claimOk,
  FakeService,
  finish,
  HOUR,
  inClub,
  newT,
  seedPhoto,
  seedWorld,
  startRunOk,
  useFacesEnv,
  type T,
} from "./_faces";

// WP43 invariant 20, §A11: een stille uitval bestaat niet.
//   Alleen als FACES_SECRET op de deployment staat (A1.7):
//   - geen geslaagde run in 48 uur (ook: nog nooit) → een regel met
//     "gezichtsherkenning";
//   - een foto die drie keer mislukte voor zijn huidige stand → een regel met
//     het foto-id en "gezichten mislukt".
//   Gelezen via `internal.migration.integrityReport`: dezelfde regels als de
//   dagelijkse controle (WP10, collectDriftLines).

useFacesEnv();

async function faceLines(t: T): Promise<string[]> {
  const lines = (await t.query(internal.migration.integrityReport, {})) as string[];
  return lines.filter((l) => /gezicht/i.test(l));
}

describe("geen geslaagde run", () => {
  it("zonder FACES_SECRET op de deployment: geen regel, ook zonder ooit een run", async () => {
    const t = newT();
    await seedWorld(t);
    delete process.env.FACES_SECRET;
    vi.advanceTimersByTime(100 * HOUR);
    expect(await faceLines(t)).toEqual([]);
  });

  it("met FACES_SECRET en nog nooit een run: een regel", async () => {
    const t = newT();
    await seedWorld(t);
    const lines = await faceLines(t);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/gezichtsherkenning/);
  });

  it("een geslaagde run 47 uur geleden: geen regel; 49 uur geleden: wel", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    await new FakeService().run(t);
    vi.advanceTimersByTime(47 * HOUR);
    expect(await faceLines(t)).toEqual([]);
    vi.advanceTimersByTime(2 * HOUR);
    const lines = await faceLines(t);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/gezichtsherkenning/);
  });

  it("een lege run (niets te doen) telt als geslaagd", async () => {
    const t = newT();
    await seedWorld(t);
    vi.advanceTimersByTime(10 * HOUR);
    await new FakeService().run(t);
    expect(await faceLines(t)).toEqual([]);
  });

  it("runs die nooit afmelden, tellen niet als geslaagd", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    await new FakeService().run(t);
    vi.advanceTimersByTime(30 * HOUR);
    for (let i = 0; i < 4; i++) {
      const runId = await startRunOk(t);
      await claimOk(t, runId);
      vi.advanceTimersByTime(5 * HOUR); // vastgelopen, nooit afgemeld
    }
    expect((await faceLines(t)).some((l) => /gezichtsherkenning/.test(l))).toBe(true);
  });

  it("runs waarin elke foto mislukt, tellen niet als geslaagd", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await new FakeService().run(t); // geslaagd, leeg
    vi.advanceTimersByTime(30 * HOUR);
    const p = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    const failing = new FakeService();
    failing.failing.add(p.photoId);
    await failing.run(t);
    vi.advanceTimersByTime(19 * HOUR);
    await failing.run(t);
    expect((await faceLines(t)).some((l) => /gezichtsherkenning/.test(l))).toBe(true);
  });

  it("een run met één mislukte en één gelukte foto telt als geslaagd", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const bad = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    const service = new FakeService();
    service.failing.add(bad.photoId);
    await service.run(t);
    expect((await faceLines(t)).filter((l) => /gezichtsherkenning/.test(l))).toEqual([]);
  });
});

describe("foto's die blijven mislukken", () => {
  it("na drie mislukte pogingen een regel met het foto-id; na draaien en lukken weer weg", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const p = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    const service = new FakeService();
    service.failing.add(p.photoId);
    await service.run(t);
    await service.run(t);
    expect((await faceLines(t)).filter((l) => l.includes(p.photoId))).toEqual([]);
    await service.run(t);
    const lines = (await faceLines(t)).filter((l) => l.includes(p.photoId));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/gezichten mislukt/);
    await as.alice(t).mutation(api.photos.rotate, { photoId: p.photoId, rotation: 90, flipY: false });
    expect((await faceLines(t)).filter((l) => l.includes(p.photoId))).toEqual([]);
    service.failing.delete(p.photoId);
    await service.run(t);
    expect((await faceLines(t)).filter((l) => l.includes(p.photoId))).toEqual([]);
  });

  it("een foto die weg is, geeft geen regel meer", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const p = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    const service = new FakeService();
    service.failing.add(p.photoId);
    for (let i = 0; i < 3; i++) await service.run(t);
    await as.alice(t).mutation(api.photos.remove, { photoId: p.photoId });
    expect((await faceLines(t)).filter((l) => l.includes(p.photoId))).toEqual([]);
  });

  it("geen regel voor de gewone tabellen van WP43 (de FK's kloppen)", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    const runId = await startRunOk(t);
    await claimOk(t, runId);
    await finish(t, runId);
    const lines = (await t.query(internal.migration.integrityReport, {})) as string[];
    expect(lines.filter((l) => /^(face|photoPeople)/.test(l))).toEqual([]);
  });
});

describe("N3: wissen dat blijft hangen", () => {
  async function wipeStarted(t: T) {
    const w = await seedWorld(t);
    const photoIds = await t.run(async (ctx) => {
      const ids = [];
      for (let i = 0; i < 520; i++) {
        const storageId = await ctx.storage.store(new Blob([new Uint8Array([0xff, 0xd8, 0xff, i % 256])]));
        const photoId = await ctx.db.insert("photos", { ownerId: w.users.alice, storageId, createdAt: Date.now() });
        await ctx.db.insert("albumPhotos", {
          albumId: w.albums.club,
          photoId,
          groupId: w.groups.club,
          addedAt: Date.now(),
          addedBy: w.users.alice,
        });
        ids.push(photoId);
      }
      return ids;
    });
    await consent(t, "carol");
    for (const photoId of photoIds) await as.carol(t).mutation(facesApi.assign, { photoId, userId: w.users.carol });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    await consent(t, "carol", false);
    return w;
  }

  const wipeLines = async (t: T) =>
    ((await t.query(internal.migration.integrityReport, {})) as string[]).filter(
      (l) => /toestemming/i.test(l) && /wissen/i.test(l),
    );

  it("na meer dan een uur op wissen: een regel met het lid; daarvoor en na het wissen niet", async () => {
    const t = newT();
    const w = await wipeStarted(t);
    // De klok verzetten zonder de geplande stappen te laten lopen.
    vi.setSystemTime(Date.now() + 50 * 60_000);
    expect(await wipeLines(t)).toEqual([]);
    vi.setSystemTime(Date.now() + 20 * 60_000);
    await expectCode(as.carol(t).mutation(facesApi.setConsent, { on: true }), "CONSENT_WIPING");
    const lines = await wipeLines(t);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain(w.users.carol);
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await wipeLines(t)).toEqual([]);
  }, 120_000);
});
