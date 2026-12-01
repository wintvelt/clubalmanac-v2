/// <reference types="vite/client" />
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import schema from "../../convex/schema";
import http from "../../convex/http";
import {
  face,
  facesInternal,
  FakeService,
  inClub,
  LEFT,
  newT,
  numberArrays,
  sameAs,
  seedPhoto,
  seedWorld,
  settle,
  useFacesEnv,
  withReference,
} from "./_faces";

// WP43 §A16 (toegangsdefinitie, work-package-specs.md §Toegangsdefinities),
// §A6 (schema), §A7 (de routes), §A9 (de testfunctie).
//   - De publieke functies van convex/faces.ts liggen vast; geen publieke action.
//   - Toestemming schrijven: alleen setConsent, zonder lid-argument.
//   - Geen ander publiek pad buiten convex/faces.ts neemt een faces-id aan.
//   - De routes: alleen de methodes van A7, geen OPTIONS.
//   - De testfunctie (intern) geeft nooit kenmerken (invariant 12).
//   - Het geheim wordt vergeleken met lib/constantTime.ts (invariant 11).

useFacesEnv();

type Registered = {
  isQuery?: boolean;
  isMutation?: boolean;
  isAction?: boolean;
  isPublic?: boolean;
  isInternal?: boolean;
  exportArgs?: () => string;
};

const convexModules = import.meta.glob<Record<string, unknown>>(
  ["../../convex/**/*.ts", "!../../convex/_generated/**", "!../../convex/**/*.d.ts"],
  { eager: true },
);

function allFunctions(): Map<string, Registered> {
  const found = new Map<string, Registered>();
  for (const [path, mod] of Object.entries(convexModules)) {
    const name = path.replace(/^\.\.\/\.\.\/convex\//, "").replace(/\.ts$/, "");
    if (name === "_test") continue;
    for (const [exportName, value] of Object.entries(mod)) {
      const fn = value as Registered | null;
      if (fn && (fn.isQuery || fn.isMutation || fn.isAction)) found.set(`${name}:${exportName}`, fn);
    }
  }
  return found;
}

type ArgsJson = {
  type: string;
  value?: Record<string, { fieldType: { type: string; tableName?: string }; optional: boolean }>;
};
const argsOf = (name: string): ArgsJson =>
  JSON.parse(allFunctions().get(name)?.exportArgs?.() ?? "null") as ArgsJson;

describe("A16: de publieke paden", () => {
  it("de module faces bestaat (sanity)", () => {
    expect(Object.keys(convexModules)).toContain("../../convex/faces.ts");
  });

  it("precies acht queries en vijf mutations; geen publieke action", () => {
    const pub = [...allFunctions()].filter(([n, fn]) => n.startsWith("faces:") && fn.isPublic === true);
    const queries = pub.filter(([, fn]) => fn.isQuery).map(([n]) => n).sort();
    const mutations = pub.filter(([, fn]) => fn.isMutation).map(([n]) => n).sort();
    const actions = pub.filter(([, fn]) => fn.isAction).map(([n]) => n);
    expect(queries).toEqual([
      // WP53: de gepagineerde samenvatting en de telling.
      "faces:clusterCount",
      // WP54: per lid hoeveel foto's van een groepje hij al heeft.
      "faces:clusterMembers",
      "faces:clusterSummaries",
      "faces:consentingMembers",
      "faces:myConsent",
      "faces:onPhoto",
      "faces:photosOf",
      // WP56 invariant 5: "Foto's van …" gepagineerd; faces:clusters is weg.
      "faces:photosOfPage",
    ]);
    expect(mutations).toEqual([
      "faces:assign",
      "faces:assignCluster",
      "faces:markNotMember",
      "faces:setConsent",
      "faces:unassign",
    ]);
    expect(actions).toEqual([]);
  });

  it("setConsent neemt precies { on: boolean }: geen lid-argument", () => {
    const args = argsOf("faces:setConsent");
    expect(Object.keys(args.value ?? {})).toEqual(["on"]);
    expect(args.value!.on!.fieldType.type).toBe("boolean");
  });

  it("assign neemt { photoId, userId, faceId? } met getypte ids", () => {
    const args = argsOf("faces:assign");
    expect(Object.keys(args.value ?? {}).sort()).toEqual(["faceId", "photoId", "userId"]);
    expect(args.value!.photoId!.fieldType).toEqual({ type: "id", tableName: "photos" });
    expect(args.value!.userId!.fieldType).toEqual({ type: "id", tableName: "users" });
    expect(args.value!.faceId!.fieldType).toEqual({ type: "id", tableName: "faces" });
    expect(args.value!.faceId!.optional).toBe(true);
  });

  it("de functies voor groepjes nemen een groupId (id), een clusterId (tekst) en bij toewijzen een userId", () => {
    // WP56: faces:clusters is weg; clusterSummaries is de read van de groepjes.
    const c = argsOf("faces:clusterSummaries");
    expect(Object.keys(c.value ?? {}).sort()).toEqual(["groupId", "paginationOpts"]);
    expect(c.value!.groupId!.fieldType).toEqual({ type: "id", tableName: "groups" });
    const a = argsOf("faces:assignCluster");
    expect(Object.keys(a.value ?? {}).sort()).toEqual(["clusterId", "groupId", "userId"]);
    expect(a.value!.clusterId!.fieldType.type).toBe("string");
    expect(a.value!.userId!.fieldType).toEqual({ type: "id", tableName: "users" });
    expect(Object.keys(argsOf("faces:markNotMember").value ?? {}).sort()).toEqual(["clusterId", "groupId"]);
  });

  it("unassign neemt precies { photoId, userId }", () => {
    expect(Object.keys(argsOf("faces:unassign").value ?? {}).sort()).toEqual(["photoId", "userId"]);
  });

  it("geen publiek pad buiten faces neemt een id van de tabellen van WP43 aan", () => {
    const found = [...allFunctions()]
      .filter(([n, fn]) => !n.startsWith("faces:") && fn.isPublic === true)
      .filter(([, fn]) => /"tableName":"(faces|faceScans|faceConsents|photoPeople|faceRuns|faceEmbeddings)"/.test(fn.exportArgs?.() ?? ""))
      .map(([n]) => n);
    expect(found).toEqual([]);
  });

  it("de testfuncties zijn intern", () => {
    const fns = allFunctions();
    for (const name of ["faces:status", "faces:inspect", "faces:forgetExpired"]) {
      expect(fns.get(name), `${name} ontbreekt`).toBeDefined();
      expect(fns.get(name)!.isInternal, name).toBe(true);
    }
  });
});

describe("A7: de routes", () => {
  it("precies deze methodes op deze paden", () => {
    const routes = http
      .getRoutes()
      .filter(([path]) => path.startsWith("/faces"))
      .map(([path, method]) => `${method} ${path}`)
      .sort();
    expect(routes).toEqual([
      "GET /faces/image",
      "POST /faces/claim",
      "POST /faces/finish",
      "POST /faces/result",
      "POST /faces/runs",
    ]);
  });

  it("geen OPTIONS, ook niet via een prefix-route", () => {
    for (const path of ["/faces/runs", "/faces/claim", "/faces/image", "/faces/result", "/faces/finish"]) {
      expect(http.lookup(path, "OPTIONS"), path).toBeNull();
    }
  });
});

describe("invariant 11: het geheim via lib/constantTime.ts", () => {
  const CONVEX_DIR = fileURLToPath(new URL("../../convex/", import.meta.url));
  const sources = Object.keys(convexModules).map((path) => {
    const rel = path.replace(/^\.\.\/\.\.\/convex\//, "");
    return { rel, src: readFileSync(`${CONVEX_DIR}${rel}`, "utf8") };
  });

  it("de gate leest FACES_SECRET en vergelijkt met constantTimeEqual uit lib/constantTime.ts", () => {
    const gates = sources.filter(({ src }) => /FACES_SECRET/.test(src) && /\bconstantTimeEqual\b/.test(src));
    expect(gates.map((g) => g.rel)).not.toEqual([]);
  });
});

type TableJson = {
  tableName: string;
  documentType: { type: string; value: Record<string, unknown> };
};

describe("A6: het schema", () => {
  const tables = () =>
    (JSON.parse((schema as unknown as { export(): string }).export()) as { tables: TableJson[] }).tables;

  it("de vijf tabellen bestaan", () => {
    const names = tables().map((t) => t.tableName);
    for (const n of ["faceConsents", "faceScans", "faces", "photoPeople", "faceRuns"]) expect(names).toContain(n);
  });

  it("getypt: geen any en geen record", () => {
    for (const t of tables().filter((x) =>
      ["faceConsents", "faceScans", "faces", "photoPeople", "faceRuns"].includes(x.tableName),
    )) {
      const raw = JSON.stringify(t.documentType);
      expect(raw, t.tableName).not.toMatch(/"type":"any"/);
      expect(raw, t.tableName).not.toMatch(/"type":"record"/);
    }
  });

  it("geen verwijzing naar een run of naar de oprichter die besliste (A6)", () => {
    for (const t of tables().filter((x) => ["faceScans", "faces", "photoPeople"].includes(x.tableName))) {
      expect(JSON.stringify(t.documentType), t.tableName).not.toMatch(/"tableName":"faceRuns"/);
    }
    const people = tables().find((x) => x.tableName === "photoPeople");
    const userIdFields = Object.entries(people?.documentType.value ?? {}).filter(([, f]) =>
      /"tableName":"users"/.test(JSON.stringify(f)),
    );
    expect(userIdFields.map(([k]) => k)).toEqual(["userId"]);
  });
});

describe("A9, invariant 12: de testfunctie geeft geen kenmerken", () => {
  it("status en inspect: geen lijst van getallen", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await withReference(t, w, service, "carol", 7);
    const { photoId } = await seedPhoto(t, w.users.bob, { albums: inClub(w) });
    service.set(photoId, [face(LEFT, sameAs(7))]);
    await settle(t, service);
    const status = await t.query(facesInternal.status, {});
    const inspect = await t.query(facesInternal.inspect, { userId: w.users.carol });
    expect(numberArrays(status)).toEqual([]);
    expect(numberArrays(inspect)).toEqual([]);
    expect(JSON.stringify(inspect)).toContain(photoId);
  });
});
