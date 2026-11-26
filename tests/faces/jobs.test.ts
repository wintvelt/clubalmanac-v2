import { describe, expect, it } from "vitest";
import schema from "../../convex/schema";
import {
  as,
  consent,
  docsOf,
  drainSoon,
  face,
  faceAt,
  facesApi,
  FakeService,
  inClub,
  LEFT,
  newT,
  person,
  seedPhoto,
  seedWorld,
  settle,
  useFacesEnv,
} from "./_faces";

// WP43 §A6 "Planning apart" (heraudit fix-cyclus 2).
//   Wat er voor een lid gepland staat, staat in `faceJobs` (één rij per lid,
//   `userId`). `faceConsents` verandert alleen bij aan- en uitzetten: die rij
//   lezen de toestemmingscheck, het indelen en de reads, en een planning op die
//   rij laat live queries opnieuw draaien.

useFacesEnv();

type TableJson = { tableName: string; documentType: { value: Record<string, { fieldType: { type: string; tableName?: string } }> } };
const tables = () => (JSON.parse((schema as unknown as { export(): string }).export()) as { tables: TableJson[] }).tables;

describe("het schema", () => {
  it("faceJobs bestaat, met userId naar users", () => {
    const jobs = tables().find((t) => t.tableName === "faceJobs");
    expect(jobs, "tabel faceJobs").toBeDefined();
    expect(jobs!.documentType.value.userId!.fieldType).toEqual({ type: "id", tableName: "users" });
  });

  it("faceConsents heeft geen verwijzing naar een geplande functie", () => {
    const consents = tables().find((t) => t.tableName === "faceConsents");
    expect(JSON.stringify(consents?.documentType ?? {})).not.toMatch(/"tableName":"_scheduled_functions"/);
  });
});

describe("een planning wijzigt de toestemmingsrij niet", () => {
  it("toewijzen met een referentie en beoordelen: de rij in faceConsents blijft precies gelijk", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await consent(t, "carol");
    const rowOf = async () =>
      (await docsOf(t, ["faceConsents"])).map((d) => d.doc).filter((d) => d.userId === w.users.carol);
    const before = await rowOf();
    expect(before).toHaveLength(1);
    const p = await seedPhoto(t, w.users.carol, { albums: inClub(w) });
    service.set(p.photoId, [face(LEFT, person(30))]);
    await settle(t, service);
    const faceId = await faceAt(t, "carol", p.photoId, LEFT);
    await as.carol(t).mutation(facesApi.assign, { photoId: p.photoId, userId: w.users.carol, faceId });
    expect(await rowOf()).toEqual(before);
    await drainSoon(t);
    expect(await rowOf()).toEqual(before);
    await settle(t, service);
    expect(await rowOf()).toEqual(before);
  });
});
