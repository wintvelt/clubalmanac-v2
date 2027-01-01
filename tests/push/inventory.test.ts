/// <reference types="vite/client" />
import { getFunctionName } from "convex/server";
import type { FunctionReference } from "convex/server";
import { describe, expect, it } from "vitest";
import { internal } from "../../convex/_generated/api";
import crons from "../../convex/crons";
import http from "../../convex/http";
import schema from "../../convex/schema";

// WP59 §A2, §A8, §A9 — inventaris: de publieke functies met precies hun
// argumenten, wie een bericht-id aanneemt, de route, de cron en het schema.
// Gelezen van de geëxporteerde functie-objecten, zoals
// tests/expenseClaims/inventory.test.ts.

type Registered = {
  isQuery?: boolean;
  isMutation?: boolean;
  isAction?: boolean;
  isPublic?: boolean;
  exportArgs?: () => string;
  exportReturns?: () => string;
};

const convexModules = import.meta.glob<Record<string, unknown>>(
  ["../../convex/**/*.ts", "!../../convex/_generated/**", "!../../convex/**/*.d.ts"],
  { eager: true },
);

function publicFunctions(): Map<string, Registered> {
  const found = new Map<string, Registered>();
  for (const [path, mod] of Object.entries(convexModules)) {
    const name = path.replace(/^\.\.\/\.\.\/convex\//, "").replace(/\.ts$/, "");
    if (name === "_test") continue;
    for (const [exportName, value] of Object.entries(mod)) {
      const fn = value as Registered | null;
      if (fn && fn.isPublic === true && (fn.isQuery || fn.isMutation || fn.isAction)) found.set(`${name}:${exportName}`, fn);
    }
  }
  return found;
}

type Field = { fieldType: { type: string; tableName?: string; value?: unknown }; optional: boolean };
const argsOf = (name: string) =>
  (JSON.parse(publicFunctions().get(name)?.exportArgs?.() ?? "null") as { value?: Record<string, Field> } | null)?.value ?? {};

const EXPECTED: Record<string, { kind: string; args: string[] }> = {
  "push:get": { kind: "query", args: ["messageId"] },
  "push:hasOtherPhones": { kind: "query", args: ["registrationId"] },
  "push:list": { kind: "query", args: ["groupId"] },
  "push:reach": { kind: "query", args: ["groupId"] },
  "push:register": { kind: "mutation", args: ["pushToken", "sessionId"] },
  "push:send": { kind: "mutation", args: ["body", "groupId", "requestId", "target", "title", "withPhoto"] },
  "push:sendTest": { kind: "mutation", args: ["body", "groupId", "target", "title", "withPhoto"] },
  "push:stopOtherPhones": { kind: "mutation", args: ["registrationId"] },
  "push:unregister": { kind: "mutation", args: ["registrationId"] },
};

describe("de publieke functies (§A2)", () => {
  it("precies deze, met dit soort en deze verplichte argumenten; geen gebruiker, link of tijd uit het verzoek", () => {
    const mine = [...publicFunctions()].filter(([n]) => n.startsWith("push"));
    expect(
      Object.fromEntries(
        mine.map(([n, fn]) => [
          n,
          { kind: fn.isQuery ? "query" : fn.isMutation ? "mutation" : "action", args: Object.keys(argsOf(n)).sort() },
        ]),
      ),
    ).toEqual(EXPECTED);
    for (const [name] of mine) for (const [arg, f] of Object.entries(argsOf(name))) expect(f.optional, `${name}.${arg}`).toBe(false);
  });

  it("hasOtherPhones zegt alleen ja of nee, stopOtherPhones niets (F1)", () => {
    const returns = (name: string) => JSON.parse(publicFunctions().get(name)?.exportReturns?.() ?? "null") as unknown;
    expect(returns("push:hasOtherPhones")).toEqual({ type: "boolean" });
    expect(returns("push:stopOtherPhones")).toEqual({ type: "null" });
  });

  it("elke functie declareert wat hij teruggeeft, zonder any of record", () => {
    for (const name of Object.keys(EXPECTED)) {
      const raw = publicFunctions().get(name)?.exportReturns?.() ?? "null";
      expect(JSON.parse(raw), `${name} heeft geen returns-validator`).not.toBeNull();
      expect(raw, name).not.toMatch(/"type":\s*"(any|record)"/);
    }
  });

  it("alleen get neemt een id van pushMessages aan; niemand neemt een id van pushDevices of pushDeliveries aan", () => {
    const taking = (table: string) =>
      [...publicFunctions()].filter(([, fn]) => (fn.exportArgs?.() ?? "").includes(`"tableName":"${table}"`)).map(([n]) => n);
    expect(taking("pushMessages")).toEqual(["push:get"]);
    expect(taking("pushDevices")).toEqual([]);
    expect(taking("pushDeliveries")).toEqual([]);
  });

  it("geen publieke functie geeft een push-token, sessie, foto-sleutel of ontvanger terug", () => {
    for (const [name, fn] of publicFunctions()) {
      const raw = fn.exportReturns?.() ?? "null";
      expect(raw, name).not.toMatch(/"(pushToken|sessionId|photoKey|photoStorageId|sentBy|deviceId)"\s*:/);
      expect(raw, name).not.toMatch(/"tableName":"push(Devices|Deliveries)"/);
    }
  });
});

describe("route, cron en schema", () => {
  it("alleen GET /beeld/push/<sleutel>, zonder preflight", () => {
    const routes = http.getRoutes().map(([path, method]) => `${method} ${path}`).filter((r) => /push/i.test(r));
    expect(routes).toEqual(["GET /beeld/push/*"]);
  });

  it("'push sweep' loopt elk uur op minuut 50 naar internal.push.sweep", () => {
    const job = crons.crons["push sweep"];
    if (!job) throw new Error("cron 'push sweep' niet geregistreerd");
    expect(job.schedule).toEqual({ type: "hourly", minuteUTC: 50 });
    const ref = (internal as unknown as { push: { sweep: FunctionReference<"mutation", "internal"> } }).push.sweep;
    expect(job.name).toBe(getFunctionName(ref));
  });

  it("de tabellen verwijzen alleen naar wat §A9 noemt: het doel is tekst", () => {
    const refs: string[] = [];
    for (const table of ["pushDevices", "pushMessages", "pushDeliveries"]) {
      const def = (schema.tables as unknown as Record<string, { validator: { json: unknown } } | undefined>)[table];
      expect(def, `tabel ${table} ontbreekt`).toBeDefined();
      const raw = JSON.stringify(def!.validator.json);
      expect(raw, table).not.toMatch(/"type":"(any|record)"/);
      for (const [, name] of raw.matchAll(/"tableName":"(\w+)"/g)) refs.push(`${table} → ${name}`);
    }
    expect([...new Set(refs)].filter((r) => !r.endsWith("_scheduled_functions")).sort()).toEqual([
      "pushDeliveries → pushDevices",
      "pushDeliveries → pushMessages",
      "pushDevices → users",
      "pushMessages → _storage",
      "pushMessages → groups",
    ]);
  });
});
