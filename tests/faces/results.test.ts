import { describe, expect, it } from "vitest";
import { api } from "../../convex/_generated/api";
import {
  as,
  claimOk,
  DIM,
  face,
  FakeService,
  inClub,
  LEFT,
  MIDDLE,
  MODEL,
  newT,
  onPhoto,
  person,
  postJson,
  refsTo,
  result,
  resultOk,
  RIGHT,
  seedPhoto,
  seedWorld,
  settle,
  startRunOk,
  useFacesEnv,
  wp43Tables,
  type R,
  type T,
} from "./_faces";

// WP43 §A7 "result".
//   Invariant 18, A-invariant 5: een resultaat wordt alleen bewaard voor een
//   foto die nog bestaat, op naam van die lopende run staat, en dezelfde stand
//   heeft. Er ontstaat nooit een gezicht zonder foto.
//   A-invariant 6: een ander model wordt geweigerd.
//   A7.2/A7.3: 413 boven 256 KiB, 400 bij een fout in de vorm, en dan niets
//   geschreven.
//   A13: na drie mislukte pogingen wordt een foto niet meer aangeboden.

useFacesEnv();

async function oneClaimed(t: T) {
  const w = await seedWorld(t);
  const p = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
  const runId = await startRunOk(t);
  const items = await claimOk(t, runId);
  expect(items.map((x) => x.photoId)).toEqual([p.photoId]);
  return { w, photoId: p.photoId, runId };
}

describe("een geldig resultaat", () => {
  it("wordt bewaard; de app ziet de gezichten met hun plek, zonder kenmerken", async () => {
    const t = newT();
    const { photoId, runId } = await oneClaimed(t);
    expect(
      await resultOk(t, { runId, photoId, model: MODEL, faces: [face(LEFT, person(1)), face(RIGHT, person(2))] }),
    ).toBe("stored");
    const view = await onPhoto(t, "alice", photoId);
    expect(view.scanned).toBe(true);
    expect(view.faces.map((f) => f.box).sort((a, b) => a.x - b.x)).toEqual([LEFT, RIGHT]);
    expect(view.faces.every((f) => f.userId === null)).toBe(true);
  });

  it("een foto zonder gezichten is ook verwerkt", async () => {
    const t = newT();
    const { photoId, runId } = await oneClaimed(t);
    expect(await resultOk(t, { runId, photoId, model: MODEL, faces: [] })).toBe("stored");
    const view = await onPhoto(t, "alice", photoId);
    expect(view).toMatchObject({ scanned: true, faces: [] });
  });

  it("een nieuw resultaat vervangt alle vorige gezichten van die foto", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const p = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    const service = new FakeService().set(p.photoId, [face(LEFT, person(1)), face(RIGHT, person(2))]);
    await settle(t, service);
    // Draaien: de foto moet opnieuw (A10, P8). Nu vindt de service één gezicht.
    await as.alice(t).mutation(api.photos.rotate, { photoId: p.photoId, rotation: 90, flipY: false });
    service.set(p.photoId, [face(MIDDLE, person(3))]);
    await settle(t, service);
    const view = await onPhoto(t, "alice", p.photoId);
    expect(view.faces.map((f) => f.box)).toEqual([MIDDLE]);
  });
});

describe("invariant 18: een resultaat dat niet meer past, wordt niet bewaard", () => {
  it("de foto is intussen verwijderd: skipped, en niets wijst naar de foto", async () => {
    const t = newT();
    const { photoId, runId } = await oneClaimed(t);
    await as.alice(t).mutation(api.photos.remove, { photoId });
    expect(await resultOk(t, { runId, photoId, model: MODEL, faces: [face(LEFT, person(1))] })).toBe("skipped");
    expect(await refsTo(t, photoId)).toEqual([]);
  });

  it("de foto is intussen gedraaid: skipped, en hij komt terug met de nieuwe stand", async () => {
    const t = newT();
    const { photoId, runId } = await oneClaimed(t);
    await as.alice(t).mutation(api.photos.rotate, { photoId, rotation: 90, flipY: false });
    expect(await resultOk(t, { runId, photoId, model: MODEL, faces: [face(LEFT, person(1))] })).toBe("skipped");
    expect((await onPhoto(t, "alice", photoId)).faces).toEqual([]);
    const again = await claimOk(t, runId);
    expect(again).toEqual([{ photoId, orientation: 6 }]);
  });

  it("een foto die niet op naam van de run staat: skipped, niets bewaard", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const p = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    const runId = await startRunOk(t);
    // Niet geclaimd.
    expect(await resultOk(t, { runId, photoId: p.photoId, model: MODEL, faces: [face(LEFT, person(1))] })).toBe(
      "skipped",
    );
    expect(await refsTo(t, p.photoId, wp43Tables())).toEqual([]);
  });

  it("een foto die al verwerkt is, kan niet overschreven worden", async () => {
    const t = newT();
    const { photoId, runId } = await oneClaimed(t);
    expect(await resultOk(t, { runId, photoId, model: MODEL, faces: [face(LEFT, person(1))] })).toBe("stored");
    expect(await resultOk(t, { runId, photoId, model: MODEL, faces: [face(RIGHT, person(2))] })).toBe("skipped");
    expect((await onPhoto(t, "alice", photoId)).faces.map((f) => f.box)).toEqual([LEFT]);
  });
});

describe("A7.3: de vorm; bij een fout 400 en niets geschreven", () => {
  type Case = { label: string; body: (runId: string, photoId: string) => unknown };
  const ok = (runId: string, photoId: string): R => ({
    runId,
    photoId,
    model: MODEL,
    faces: [face(LEFT, person(1))],
  });
  const withFace = (patch: R) => (runId: string, photoId: string) => ({
    ...ok(runId, photoId),
    faces: [{ ...face(LEFT, person(1)), ...patch }],
  });
  const CASES: Case[] = [
    { label: "geen JSON", body: () => "{kapot" },
    { label: "een ander model (A-invariant 6)", body: (r, p) => ({ ...ok(r, p), model: "buffalo_l" }) },
    { label: "geen model", body: (r, p) => ({ runId: r, photoId: p, faces: [] }) },
    { label: "faces geen lijst", body: (r, p) => ({ ...ok(r, p), faces: "geen" }) },
    { label: "kenmerken van 127 getallen", body: withFace({ embedding: person(1).slice(0, DIM - 1) }) },
    { label: "kenmerken van 129 getallen", body: withFace({ embedding: [...person(1), 0] }) },
    { label: "kenmerken met tekst", body: withFace({ embedding: person(1).map((x, i) => (i === 3 ? "0" : x)) }) },
    { label: "kenmerken met null", body: withFace({ embedding: person(1).map((x, i) => (i === 3 ? null : x)) }) },
    { label: "plek met w = 0", body: withFace({ box: { ...LEFT, w: 0 } }) },
    { label: "plek met negatieve x", body: withFace({ box: { ...LEFT, x: -0.1 } }) },
    { label: "plek buiten het beeld (x + w > 1)", body: withFace({ box: { x: 0.9, y: 0.1, w: 0.2, h: 0.2 } }) },
    { label: "plek buiten het beeld (y + h > 1)", body: withFace({ box: { x: 0.1, y: 0.9, w: 0.2, h: 0.2 } }) },
    { label: "plek zonder h", body: withFace({ box: { x: 0.1, y: 0.1, w: 0.2 } }) },
    { label: "score boven 1", body: withFace({ score: 1.5 }) },
    { label: "score onder 0", body: withFace({ score: -0.1 }) },
    {
      label: "101 gezichten",
      body: (r, p) => ({
        ...ok(r, p),
        faces: Array.from({ length: 101 }, (_, i) =>
          face({ x: (i % 10) / 10, y: Math.floor(i / 10) / 11, w: 0.05, h: 0.05 }, person(i)),
        ),
      }),
    },
    { label: "error van 201 tekens", body: (r, p) => ({ runId: r, photoId: p, error: "x".repeat(201) }) },
    { label: "error en faces samen", body: (r, p) => ({ ...ok(r, p), error: "fout" }) },
  ];

  it.each(CASES)("$label: 400, en de foto is daarna nog te verwerken", async ({ body }) => {
    const t = newT();
    const { photoId, runId } = await oneClaimed(t);
    const res = await postJson(t, "/faces/result", body(runId, photoId));
    expect(res.status).toBe(400);
    expect(await onPhoto(t, "alice", photoId)).toMatchObject({ scanned: false, faces: [] });
    // Hij staat nog op naam van de run: een goed resultaat wordt alsnog bewaard.
    expect(await resultOk(t, ok(runId, photoId))).toBe("stored");
  });

  it("100 gezichten mag", async () => {
    const t = newT();
    const { photoId, runId } = await oneClaimed(t);
    const faces = Array.from({ length: 100 }, (_, i) =>
      face({ x: (i % 10) / 10, y: Math.floor(i / 10) / 10, w: 0.05, h: 0.05 }, person(i)),
    );
    expect(await resultOk(t, { runId, photoId, model: MODEL, faces })).toBe("stored");
    expect((await onPhoto(t, "alice", photoId)).faces).toHaveLength(100);
  });

  it("een body boven 256 KiB: 413, ook als hij ook kapot is", async () => {
    const t = newT();
    const { photoId, runId } = await oneClaimed(t);
    const big = `{"runId":"${runId}","photoId":"${photoId}","pad":"${"a".repeat(260 * 1024)}"`;
    const res = await postJson(t, "/faces/result", big);
    expect(res.status).toBe(413);
    expect((await onPhoto(t, "alice", photoId)).scanned).toBe(false);
  });

  it("de 400 noemt geen waarde uit de body", async () => {
    const t = newT();
    const { photoId, runId } = await oneClaimed(t);
    const marker = "GEHEIM-MERKTEKEN-7731";
    const res = await result(t, { runId, photoId, model: marker, faces: [] });
    expect(res.status).toBe(400);
    expect(await res.text()).not.toContain(marker);
  });
});

describe("A13: mislukte pogingen", () => {
  it("een fout telt als poging; de foto komt in de volgende run terug", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const p = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    const service = new FakeService();
    service.failing.add(p.photoId);
    const first = await service.run(t);
    expect(first.claimed.map((x) => x.photoId)).toEqual([p.photoId]);
    expect((await onPhoto(t, "alice", p.photoId)).scanned).toBe(false);
    const second = await service.run(t);
    expect(second.claimed.map((x) => x.photoId)).toEqual([p.photoId]);
  });

  it("na drie mislukte pogingen niet meer aangeboden; na draaien weer wel", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const p = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    const service = new FakeService();
    service.failing.add(p.photoId);
    for (let i = 0; i < 3; i++) expect((await service.run(t)).claimed).toHaveLength(1);
    expect((await service.run(t)).claimed).toEqual([]);
    await as.alice(t).mutation(api.photos.rotate, { photoId: p.photoId, rotation: 180, flipY: false });
    service.failing.delete(p.photoId);
    const after = await service.run(t);
    expect(after.claimed).toEqual([{ photoId: p.photoId, orientation: 3 }]);
    expect((await onPhoto(t, "alice", p.photoId)).scanned).toBe(true);
  });

  it("een fout bij één foto houdt de andere niet tegen", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const bad = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    const good = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    const service = new FakeService().set(good.photoId, [face(LEFT, person(1))]);
    service.failing.add(bad.photoId);
    await service.run(t);
    expect((await onPhoto(t, "alice", good.photoId)).scanned).toBe(true);
    expect((await onPhoto(t, "alice", bad.photoId)).scanned).toBe(false);
  });
});
