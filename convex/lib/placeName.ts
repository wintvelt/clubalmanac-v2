// De plaatsnaam bij een plek, via Geoapify (Cyprus, servers in de EU). Keuze en
// voorwaarden: docs/conventions/external-services.md §Geocoding. Tot december
// 2026 was dit Photon; Convex kreeg daar geen verbinding meer mee.

/**
 * `none`: de dienst kent hier geen plaats (bv. op zee). `failed`: geen
 * antwoord; later opnieuw proberen heeft zin.
 */
export type PlaceName = { kind: "found"; label: string } | { kind: "none" } | { kind: "failed" };

/**
 * Opnieuw proberen als de dienst niet antwoordt: na 1 minuut en na 15 minuten.
 * Daarna vult de dagelijkse ronde (`photos.fillMissingPlaceNames`) hem aan.
 */
export const PLACE_NAME_RETRY_DELAYS_MS = [60 * 1000, 15 * 60 * 1000];

const ENDPOINT = "https://api.geoapify.com/v1/geocode/reverse";
const TIMEOUT_MS = 5000;

const filled = (value: unknown): value is string => typeof value === "string" && value.length > 0;

/**
 * Gooit nooit: de plaatsnaam is bijzaak bij een upload. `lang=en` geeft Latijns
 * schrift, ook in Georgië of Nepal. Label: straat (of de naam van het gebouw),
 * plaats (of de streek), land; wat ontbreekt valt weg.
 *
 * De sleutel staat in de URL: log nooit de URL of de fout zelf, alleen het
 * soort fout. Ook de coördinaten blijven uit de logs.
 */
export async function lookupPlaceName(latitude: number, longitude: number): Promise<PlaceName> {
  const apiKey = process.env.GEOAPIFY_API_KEY?.trim();
  if (!apiKey) {
    console.error("[placeName] GEOAPIFY_API_KEY ontbreekt: geen plaatsnaam");
    return { kind: "failed" };
  }
  const query = new URLSearchParams({ lat: String(latitude), lon: String(longitude), lang: "en", apiKey });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(`${ENDPOINT}?${query}`, { signal: controller.signal });
    if (!response.ok) {
      console.error(`[placeName] Geoapify antwoordde met status ${response.status}`);
      return { kind: "failed" };
    }
    const body = (await response.json()) as { features?: Array<{ properties?: Record<string, unknown> }> };
    const props = body?.features?.[0]?.properties;
    if (!props) return { kind: "none" };
    const parts = [
      filled(props.street) ? props.street : props.name,
      filled(props.city) ? props.city : props.county,
      props.country,
    ].filter(filled);
    return parts.length === 0 ? { kind: "none" } : { kind: "found", label: parts.join(", ") };
  } catch (e) {
    console.error(`[placeName] Geoapify niet bereikt (${e instanceof Error ? e.name : "onbekend"})`);
    return { kind: "failed" };
  } finally {
    clearTimeout(timer);
  }
}
