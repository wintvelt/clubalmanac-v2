import { describe, expect, it, vi } from "vitest";
import {
  claim,
  claimOk,
  FakeService,
  finish,
  image,
  inClub,
  MINUTE,
  MODEL,
  newT,
  resultOk,
  seedPhoto,
  seedWorld,
  startRun,
  startRunOk,
  useFacesEnv,
} from "./_faces";

// WP43 §A7 "Een run", invariant 8 en A-invariant 4: er draait nooit meer dan
// één run, ook niet op twee machines. Een run loopt tot hij zich afmeldt, of
// tot hij 10 minuten niets van zich laat horen (A13). Daarna komen zijn foto's
// weer vrij, en telt niets meer wat hij nog stuurt.

useFacesEnv();

describe("één run tegelijk", () => {
  it("een tweede run terwijl de eerste loopt: 409 busy", async () => {
    const t = newT();
    await seedWorld(t);
    await startRunOk(t);
    const second = await startRun(t);
    expect(second.status).toBe(409);
    expect(await second.json()).toEqual({ error: "busy" });
  });

  it("na afmelden kan de volgende run beginnen", async () => {
    const t = newT();
    await seedWorld(t);
    const first = await startRunOk(t);
    expect((await finish(t, first)).status).toBe(200);
    const second = await startRunOk(t);
    expect(second).not.toBe(first);
  });

  it("een run die bezig blijft, houdt de volgende tegen, ook na meer dan 10 minuten in totaal", async () => {
    const t = newT();
    const w = await seedWorld(t);
    for (let i = 0; i < 3; i++) await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    const runId = await startRunOk(t);
    for (let i = 0; i < 3; i++) {
      vi.advanceTimersByTime(6 * MINUTE);
      const [item] = await claimOk(t, runId, 1);
      expect(item).toBeDefined();
      expect((await startRun(t)).status).toBe(409);
    }
  });
});

describe("een vastgelopen run", () => {
  it("na 10 minuten zonder teken van leven kan een nieuwe run beginnen", async () => {
    const t = newT();
    await seedWorld(t);
    await startRunOk(t);
    vi.advanceTimersByTime(9 * MINUTE);
    expect((await startRun(t)).status).toBe(409);
    vi.advanceTimersByTime(2 * MINUTE);
    await startRunOk(t);
  });

  it("zijn foto's komen weer vrij voor de nieuwe run", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const p = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    const stuck = await startRunOk(t);
    expect((await claimOk(t, stuck)).map((x) => x.photoId)).toEqual([p.photoId]);
    vi.advanceTimersByTime(11 * MINUTE);
    const fresh = await new FakeService().run(t);
    expect(fresh.claimed.map((x) => x.photoId)).toEqual([p.photoId]);
    expect(fresh.stored).toEqual([p.photoId]);
  });

  it("wat de oude run daarna nog stuurt, telt niet: claim 409, beeld 404, resultaat skipped", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const p = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    const stuck = await startRunOk(t);
    await claimOk(t, stuck, 1);
    vi.advanceTimersByTime(11 * MINUTE);
    const fresh = await startRunOk(t);
    expect((await claim(t, stuck)).status).toBe(409);
    expect((await image(t, stuck, p.photoId)).status).toBe(404);
    expect(await resultOk(t, { runId: stuck, photoId: p.photoId, model: MODEL, faces: [] })).toBe("skipped");
    // De foto is dus nog steeds te verwerken, voor de nieuwe run.
    const items = await claimOk(t, fresh, 50);
    expect(items.map((x) => x.photoId)).toContain(p.photoId);
  });

  it("een afgemelde run kan niets meer claimen", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    const runId = await startRunOk(t);
    await finish(t, runId);
    expect((await claim(t, runId)).status).toBe(409);
  });

  it("claim met een onbekende run: 409", async () => {
    const t = newT();
    await seedWorld(t);
    expect((await claim(t, "bestaat-niet")).status).toBe(409);
  });
});
