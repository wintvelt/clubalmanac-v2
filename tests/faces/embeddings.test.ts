import { describe, expect, it } from "vitest";
import { api } from "../../convex/_generated/api";
import schema from "../../convex/schema";
import { deleteAccount } from "../_helpers/deleteAccount";
import {
  as,
  consent,
  docsOf,
  drain,
  face,
  FakeService,
  inClub,
  LEFT,
  newT,
  person,
  RIGHT,
  sameAs,
  seedPhoto,
  seedWorld,
  settle,
  useFacesEnv,
  withReference,
  type T,
} from "./_faces";

// WP43 fix-cyclus 1, bevinding 4 (audit WP43a); §A6.
//   Kenmerken staan in een eigen tabel `faceEmbeddings` (met `faceId`), niet
//   op `faces`. Zo laadt lezen voor de app, `clusters`, `status` en MON1 nooit
//   kenmerken. De vectorindex staat op `faceEmbeddings`.
//   Cascades: een rij in `faceEmbeddings` wijst altijd naar een bestaand
//   gezicht (foto weg, toestemming uit, account weg, termijn voorbij).

useFacesEnv();

type FieldJson = { fieldType: { type: string; tableName?: string; value?: unknown }; optional?: boolean };
type TableJson = {
  tableName: string;
  documentType: { type: string; value: Record<string, FieldJson> };
  vectorIndexes?: unknown[];
  indexes?: { indexDescriptor: string; fields: string[] }[];
};

function table(name: string): TableJson | undefined {
  const exported = JSON.parse((schema as unknown as { export(): string }).export()) as { tables: TableJson[] };
  return exported.tables.find((t) => t.tableName === name);
}

describe("het schema", () => {
  it("N4 (heraudit): faces heeft een index die met het groepje begint, voor assignCluster en markNotMember", () => {
    const faces = table("faces");
    expect(faces, "tabel faces").toBeDefined();
    const byCluster = (faces!.indexes ?? []).filter((i) => i.fields[0] === "cluster");
    expect(byCluster.map((i) => i.indexDescriptor)).not.toEqual([]);
  });

  it("faces heeft geen veld met een lijst getallen, en geen vectorindex", () => {
    const faces = table("faces");
    expect(faces, "tabel faces").toBeDefined();
    const raw = JSON.stringify(faces!.documentType);
    expect(raw).not.toMatch(/"type":"array","value":\{"type":"float64"/);
    expect(raw).not.toMatch(/"type":"array","value":\{"type":"number"/);
    expect(faces!.vectorIndexes ?? []).toEqual([]);
  });

  it("faceEmbeddings bestaat, met faceId naar faces en de vectorindex", () => {
    const emb = table("faceEmbeddings");
    expect(emb, "tabel faceEmbeddings").toBeDefined();
    expect(emb!.documentType.value.faceId!.fieldType).toEqual({ type: "id", tableName: "faces" });
    expect(emb!.documentType.value.faceId!.optional ?? false).toBe(false);
    expect((emb!.vectorIndexes ?? []).length).toBeGreaterThan(0);
  });
});

async function embeddingsPointToFaces(t: T): Promise<void> {
  const faceIds = new Set((await docsOf(t, ["faces"])).map((d) => d.doc._id as string));
  for (const { doc } of await docsOf(t, ["faceEmbeddings"])) {
    expect(faceIds.has(doc.faceId as string), `faceEmbeddings/${doc._id} wijst naar een gezicht dat weg is`).toBe(true);
  }
}

async function embeddingCount(t: T): Promise<number> {
  return (await docsOf(t, ["faceEmbeddings"])).length;
}

describe("cascades op faceEmbeddings", () => {
  it("een verwerkte foto: kenmerken in faceEmbeddings, één rij per gezicht met kenmerken", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    const p = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    service.set(p.photoId, [face(LEFT, person(90)), face(RIGHT, person(91))]);
    await settle(t, service);
    expect(await embeddingCount(t)).toBe(2);
    await embeddingsPointToFaces(t);
  });

  it("foto weg: zijn kenmerken weg", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    const p = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    service.set(p.photoId, [face(LEFT, person(90))]);
    await settle(t, service);
    await as.alice(t).mutation(api.photos.remove, { photoId: p.photoId });
    await drain(t);
    expect(await embeddingCount(t)).toBe(0);
  });

  it("een nieuwe ronde (draaien) laat geen kenmerken van oude gezichten achter", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    const p = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    service.set(p.photoId, [face(LEFT, person(90))]);
    await settle(t, service);
    await as.alice(t).mutation(api.photos.rotate, { photoId: p.photoId, rotation: 90, flipY: false });
    await settle(t, service);
    await embeddingsPointToFaces(t);
    expect(await embeddingCount(t)).toBe(0); // onbekend, geen eerste verwerking meer
  });

  it("toestemming uit en account weg: zijn kenmerken weg, de rest wijst naar bestaande gezichten", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await withReference(t, w, service, "carol", 7);
    await withReference(t, w, service, "alice", 8);
    const p = await seedPhoto(t, w.users.bob, { albums: inClub(w) });
    service.set(p.photoId, [face(LEFT, sameAs(7)), face(RIGHT, sameAs(8))]);
    await settle(t, service);
    const before = await embeddingCount(t);
    await consent(t, "carol", false);
    await drain(t);
    await embeddingsPointToFaces(t);
    expect(await embeddingCount(t)).toBe(before - 2);
    await deleteAccount(t, as.alice(t));
    await drain(t);
    await embeddingsPointToFaces(t);
    expect(await embeddingCount(t)).toBe(0);
  });
});
