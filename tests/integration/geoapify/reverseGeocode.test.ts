import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { lookupPlaceName } from "../../../convex/lib/placeName";
import { requireEnv } from "../_helpers/convexSite";

// Pint de aannames van `convex/lib/placeName.ts` tegen de echte Geoapify-API.
// Bij rood: een gat tussen onze aanname en de dienst; eerst rapporteren.
// Vraagt GEOAPIFY_API_KEY in `.env.integration`. Niet in CI
// (`npm run test:integration`). Kost 4 van de 3.000 gratis aanvragen per dag.

// Latijns schrift, met leestekens, cijfers en spaties.
const LATIN_ONLY = /^[\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]+$/u;

async function labelOf(latitude: number, longitude: number): Promise<string> {
  const place = await lookupPlaceName(latitude, longitude);
  if (place.kind !== "found") throw new Error(`geen plaatsnaam: ${place.kind}`);
  return place.label;
}

describe("Geoapify — live", () => {
  beforeAll(() => {
    requireEnv("GEOAPIFY_API_KEY");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("Utrecht: straat, plaats en land, in het Engels", async () => {
    expect(await labelOf(52.0907, 5.1214)).toMatch(/^.+, Utrecht, Netherlands$/);
  });

  it("Kathmandu: Latijns schrift (lang=en)", async () => {
    const label = await labelOf(27.7172, 85.324);
    expect(label).toMatch(LATIN_ONLY);
    expect(label).toMatch(/Nepal$/);
  });

  it("midden op de oceaan: geen fout", async () => {
    expect((await lookupPlaceName(-40, -120)).kind).not.toBe("failed");
  });

  it("een verkeerde sleutel: mislukt, geen fout naar buiten", async () => {
    vi.stubEnv("GEOAPIFY_API_KEY", "ongeldig");
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await lookupPlaceName(52.0907, 5.1214)).toEqual({ kind: "failed" });
  });
});
