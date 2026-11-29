import { describe, expect, it } from "vitest";
import { api } from "../../convex/_generated/api";
import {
  as,
  claimOk,
  FakeService,
  finish,
  image,
  inClub,
  inOther,
  newT,
  resultOk,
  MODEL,
  seedPhoto,
  seedWorld,
  settle,
  startRunOk,
  useFacesEnv,
} from "./_faces";

// WP43 §A5, §A7 — wat de service krijgt.
//   Invariant 7: de eerste run na een uitval haalt de achterstand in.
//   Invariant 10: met het geheim alleen foto's die verwerkt moeten worden.
//   Invariant 19: geen filmpjes, ook niet de poster.
//   A5: het beeld is *groot*, met de stand uit de DB; zonder formaten wacht
//   een foto.

useFacesEnv();

async function claimAll(t: ReturnType<typeof newT>, runId: string) {
  const out = [];
  for (let i = 0; i < 20; i++) {
    const batch = await claimOk(t, runId, 50);
    if (batch.length === 0) break;
    out.push(...batch);
  }
  return out;
}

describe("de backfill: elke bestaande foto één keer", () => {
  it("alle foto's met formaten in een album van een groep met de schakelaar aan komen precies één keer; een foto in geen album niet (besluit 20)", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const a = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    const b = await seedPhoto(t, w.users.dave, { albums: inOther(w) });
    await seedPhoto(t, w.users.carol); // in geen album
    const service = new FakeService();
    const [first] = await settle(t, service);
    expect(first!.claimed.map((x) => x.photoId).sort()).toEqual([a.photoId, b.photoId].sort());
    expect(first!.stored.sort()).toEqual([a.photoId, b.photoId].sort());
    // Een volgende run krijgt niets meer.
    const again = await service.run(t);
    expect(again.claimed).toEqual([]);
  });

  it("de backfill gaat verder waar een afgebroken run stopte", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const photos = [];
    for (let i = 0; i < 5; i++) photos.push((await seedPhoto(t, w.users.alice, { albums: inClub(w) })).photoId);
    // Een run die er twee doet en zich netjes afmeldt.
    const runId = await startRunOk(t);
    const batch = await claimOk(t, runId, 2);
    expect(batch).toHaveLength(2);
    for (const item of batch) {
      await image(t, runId, item.photoId);
      expect(await resultOk(t, { runId, photoId: item.photoId, model: MODEL, faces: [] })).toBe("stored");
    }
    await finish(t, runId);
    // De volgende run krijgt precies de andere drie.
    const next = await new FakeService().run(t);
    const done = new Set(batch.map((x) => x.photoId));
    expect(next.claimed.map((x) => x.photoId).sort()).toEqual(photos.filter((p) => !done.has(p)).sort());
  });
});

describe("invariant 7: na een uitval de achterstand", () => {
  it("foto's die binnenkwamen terwijl er geen run was, komen in de eerste run daarna", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    await settle(t, service);
    // "Server uit": drie nieuwe foto's, geen run.
    const later = [];
    for (let i = 0; i < 3; i++) later.push((await seedPhoto(t, w.users.bob, { albums: inClub(w) })).photoId);
    const report = await service.run(t);
    expect(report.claimed.map((x) => x.photoId).sort()).toEqual(later.sort());
  });
});

describe("invariant 19 en A5: wat niet wordt aangeboden", () => {
  it("een filmpje nooit, ook de poster niet", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const video = await seedPhoto(t, w.users.alice, { albums: inClub(w), video: true });
    const photo = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    const runId = await startRunOk(t);
    const claimed = await claimAll(t, runId);
    expect(claimed.map((x) => x.photoId)).toEqual([photo.photoId]);
    const res = await image(t, runId, video.photoId);
    expect(res.status).toBe(404);
  });

  it("een foto zonder formaten wacht, en komt zodra ze er zijn", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const bare = await seedPhoto(t, w.users.alice, { albums: inClub(w), formats: false });
    const service = new FakeService();
    const [first] = await settle(t, service);
    expect(first!.claimed.map((x) => x.photoId)).not.toContain(bare.photoId);
    await t.run(async (ctx) => {
      const klein = await ctx.storage.store(new Blob([new Uint8Array([0xff, 0xd8, 0xff, 1])]));
      const groot = await ctx.storage.store(new Blob([new Uint8Array([0xff, 0xd8, 0xff, 2])]));
      await ctx.db.patch(bare.photoId, { formats: { klein, groot } });
    });
    const next = await service.run(t);
    expect(next.claimed.map((x) => x.photoId)).toEqual([bare.photoId]);
  });

  it("een foto die al verwerkt is, komt niet terug", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    const service = new FakeService();
    await settle(t, service);
    const runId = await startRunOk(t);
    expect(await claimOk(t, runId)).toEqual([]);
  });
});

describe("A7: claim", () => {
  it("de stand is de exifOrientation van de foto; leeg wordt 1", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const plain = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    const turned = await seedPhoto(t, w.users.alice, { albums: inClub(w), orientation: 6 });
    const runId = await startRunOk(t);
    const claimed = await claimAll(t, runId);
    const byId = new Map(claimed.map((x) => [x.photoId, x.orientation]));
    expect(byId.get(plain.photoId)).toBe(1);
    expect(byId.get(turned.photoId)).toBe(6);
  });

  it("niet meer dan gevraagd, en hooguit 50; standaard 10", async () => {
    const t = newT();
    const w = await seedWorld(t);
    for (let i = 0; i < 60; i++) await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    const runId = await startRunOk(t);
    expect(await claimOk(t, runId, 3)).toHaveLength(3);
    expect(await claimOk(t, runId)).toHaveLength(10);
    expect(await claimOk(t, runId, 500)).toHaveLength(47);
  });

  it("een geclaimde foto komt niet nog eens in dezelfde run", async () => {
    const t = newT();
    const w = await seedWorld(t);
    for (let i = 0; i < 4; i++) await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    const runId = await startRunOk(t);
    const first = await claimOk(t, runId, 2);
    const second = await claimOk(t, runId, 10);
    const ids = [...first, ...second].map((x) => x.photoId);
    expect(new Set(ids).size).toBe(4);
    expect(await claimOk(t, runId, 10)).toEqual([]);
  });

  it("het antwoord heeft alleen photoId en orientation per foto", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await seedPhoto(t, w.users.alice, { albums: inClub(w), takenAt: Date.UTC(2020, 1, 1) });
    const runId = await startRunOk(t);
    const [item] = await claimOk(t, runId);
    expect(Object.keys(item!).sort()).toEqual(["orientation", "photoId"]);
  });
});

describe("A7: het beeld", () => {
  it("precies de bytes van groot, niet het origineel of klein", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const p = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    const runId = await startRunOk(t);
    await claimOk(t, runId);
    const res = await image(t, runId, p.photoId);
    expect(res.status).toBe(200);
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(p.groot);
  });

  it("alleen voor een foto op naam van die run; al het andere dezelfde 404", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const claimed = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    const runId = await startRunOk(t);
    await claimOk(t, runId, 1);
    // Na de eerste claim komen er twee foto's bij die (nog) niet geclaimd zijn.
    const notClaimed = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    const removed = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    await as.alice(t).mutation(api.photos.remove, { photoId: removed.photoId });
    const outcomes = [
      await image(t, runId, notClaimed.photoId),
      await image(t, runId, removed.photoId),
      await image(t, "geen-run", claimed.photoId),
      await image(t, runId, "geen-id"),
      await image(t, runId, ""),
    ];
    const reference = await outcomes[0]!.clone().text();
    for (const res of outcomes) {
      expect(res.status).toBe(404);
      expect(await res.text()).toBe(reference);
    }
    // En de foto die wel op naam staat, gewoon.
    expect((await image(t, runId, claimed.photoId)).status).toBe(200);
  });

  it("na het resultaat is het beeld niet meer op te halen", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const p = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    const runId = await startRunOk(t);
    await claimOk(t, runId);
    expect(await resultOk(t, { runId, photoId: p.photoId, model: MODEL, faces: [] })).toBe("stored");
    expect((await image(t, runId, p.photoId)).status).toBe(404);
  });
});
