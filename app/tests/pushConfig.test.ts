import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import appConfig from "../app.config";

// WP60 §A10, invariant 13: Firebase in de app-config. Zonder gegevens start de
// app gewoon, zonder meldingen; een Android-build voor de leden stopt.

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");
const app = JSON.parse(read("../app.json")).expo;

const dir = mkdtempSync(join(tmpdir(), "wp60-"));
const FILE = join(dir, "google-services.json");
writeFileSync(FILE, "{}");
afterAll(() => rmSync(dir, { recursive: true }));
afterEach(() => vi.unstubAllEnvs());

function build(env: { file?: string; platform?: string; profile?: string }) {
  vi.stubEnv("GOOGLE_MAPS_ANDROID_API_KEY", "nep");
  vi.stubEnv("GOOGLE_SERVICES_JSON", env.file ?? "");
  vi.stubEnv("EAS_BUILD_PLATFORM", env.platform ?? "");
  vi.stubEnv("EAS_BUILD_PROFILE", env.profile ?? "");
  return appConfig({ config: structuredClone(app) } as Parameters<typeof appConfig>[0]);
}

describe("GOOGLE_SERVICES_JSON", () => {
  it("een bestand dat bestaat: Firebase aan", () => {
    const config = build({ file: FILE, platform: "android", profile: "production" });
    expect(config.android?.googleServicesFile).toBe(FILE);
    expect(config.extra?.firebase).toBe(true);
    // De rest van `extra` blijft.
    expect(config.extra?.eas?.projectId).toBe(app.extra.eas.projectId);
  });

  it.each([
    ["leeg", ""],
    ["een bestand dat er niet is", join(dir, "weg.json")],
    ["de inhoud in plaats van een pad", '{"project_info":{}}'],
  ])("%s: bouwt gewoon, zonder Firebase", (_name, file) => {
    for (const env of [{}, { platform: "android", profile: "development" }, { platform: "ios", profile: "production" }]) {
      const config = build({ file, ...env });
      expect(config.android?.googleServicesFile).toBeUndefined();
      expect(config.extra?.firebase).toBe(false);
    }
  });

  it.each([
    ["leeg", ""],
    ["een bestand dat er niet is (eas build --local, F5)", join(dir, "weg.json")],
  ])("%s: de Android-build voor de leden stopt en noemt de variabele", (_name, file) => {
    expect(() => build({ file, platform: "android", profile: "production" })).toThrow(/GOOGLE_SERVICES_JSON/);
  });
});

describe("app.json en git", () => {
  it("de plugin, met het kanaal voor Android", () => {
    const plugin = (app.plugins as unknown[]).find((p) => Array.isArray(p) && p[0] === "expo-notifications") as
      | [string, Record<string, unknown>]
      | undefined;
    expect(plugin?.[1]).toMatchObject({ defaultChannel: "berichten", icon: expect.any(String) });
    expect(plugin?.[1].enableBackgroundRemoteNotifications ?? false).toBe(false);
  });

  it("versie 2.0.6, overal gelijk", () => {
    const lock = JSON.parse(read("../package-lock.json"));
    expect([app.version, JSON.parse(read("../package.json")).version, lock.version, lock.packages[""].version]).toEqual(
      Array(4).fill("2.0.6"),
    );
  });

  it("de gegevens van Firebase komen niet in git", () => {
    const ignored = `${read("../../.gitignore")}\n${read("../.gitignore")}`.split("\n").map((l) => l.trim());
    expect(ignored.some((l) => /(^|\/)google-services\.json$/.test(l))).toBe(true);
    expect(ignored.some((l) => /^\/?(app\/)?\.eas\/?$/.test(l))).toBe(true);
  });
});
