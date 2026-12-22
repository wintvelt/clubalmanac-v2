import { convexTest } from "convex-test";
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { internal } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import crons from "../../convex/crons";
import schema from "../../convex/schema";
import { registerUser } from "../_helpers/auth";
import { modules } from "../_helpers/modules";

// De plaatsnaam als de dienst (Geoapify) niet antwoordt: herkansingen na de
// upload, en de dagelijkse ronde die ontbrekende namen aanvult.

type T = ReturnType<typeof convexTest>;

const KEY = "geheime-sleutel";
const SPOT = { latitude: 52.0907, longitude: 5.1214 };
const LABEL = "Domplein, Utrecht, Netherlands";

const answer = (props: Record<string, string> | null) =>
  new Response(JSON.stringify({ type: "FeatureCollection", features: props ? [{ properties: props }] : [] }), {
    status: 200,
  });
const utrecht = () => answer({ street: "Domplein", city: "Utrecht", country: "Netherlands" });
const down = () => new Response("kapot", { status: 503 });

let fetchSpy: ReturnType<typeof vi.fn>;
let errors: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("GEOAPIFY_API_KEY", KEY);
  fetchSpy = vi.fn(async () => utrecht());
  vi.stubGlobal("fetch", fetchSpy);
  errors = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const run = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
const label = async (t: T, id: Id<"photos">) => (await t.run((ctx) => ctx.db.get(id)))?.locationLabel;

async function photos(t: T, rows: Partial<Doc<"photos">>[]): Promise<Id<"photos">[]> {
  const ownerId = await registerUser(t, "user_owen", "owen@x.com", "Owen");
  return await t.run(async (ctx) => {
    const ids: Id<"photos">[] = [];
    for (const row of rows) {
      const storageId = await ctx.storage.store(new Blob(["x"]));
      ids.push(await ctx.db.insert("photos", { ownerId, storageId, createdAt: Date.now(), ...row }));
    }
    return ids;
  });
}

describe("herkansingen (labelLocation)", () => {
  it("twee keer geen antwoord, dan wel: de plaatsnaam komt er alsnog", async () => {
    const t = convexTest(schema, modules);
    const [photoId] = await photos(t, [SPOT]);
    fetchSpy.mockResolvedValueOnce(down()).mockRejectedValueOnce(new TypeError("weg"));
    await t.action(internal.photos.labelLocation, { photoId: photoId!, ...SPOT });
    expect(await label(t, photoId!)).toBeUndefined();
    await run(t);
    expect(await label(t, photoId!)).toBe(LABEL);
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  });

  it("blijft de dienst weg, dan stopt het na drie pogingen", async () => {
    const t = convexTest(schema, modules);
    const [photoId] = await photos(t, [SPOT]);
    fetchSpy.mockImplementation(async () => down());
    await t.action(internal.photos.labelLocation, { photoId: photoId!, ...SPOT });
    await run(t);
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  });

  it("geen plaats op deze plek (op zee): niet opnieuw vragen", async () => {
    const t = convexTest(schema, modules);
    const [photoId] = await photos(t, [SPOT]);
    fetchSpy.mockImplementation(async () => answer(null));
    await t.action(internal.photos.labelLocation, { photoId: photoId!, ...SPOT });
    await run(t);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("de plek is intussen weggehaald: de coördinaten gaan er niet nog eens uit", async () => {
    const t = convexTest(schema, modules);
    const [photoId] = await photos(t, [SPOT]);
    fetchSpy.mockResolvedValueOnce(down());
    await t.action(internal.photos.labelLocation, { photoId: photoId!, ...SPOT });
    await t.run((ctx) => ctx.db.patch(photoId!, { latitude: undefined, longitude: undefined }));
    await run(t);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("de upload zelf krijgt geen antwoord: ook dan een herkansing", async () => {
    const t = convexTest(schema, modules);
    const [photoId] = await photos(t, [SPOT]);
    fetchSpy.mockResolvedValueOnce(down());
    await t.action(internal.photoMetadata.extractMetadata, { photoId: photoId! });
    expect(await label(t, photoId!)).toBeUndefined();
    await run(t);
    expect(await label(t, photoId!)).toBe(LABEL);
  });
});

describe("de dagelijkse ronde (fillMissingPlaceNames)", () => {
  it("vult alleen foto's met een plek zonder plaatsnaam, over meer stappen, ook op dezelfde plek", async () => {
    const t = convexTest(schema, modules);
    const missing = Array.from({ length: 12 }, () => SPOT);
    const ids = await photos(t, [...missing, { ...SPOT, locationLabel: "Blijft" }, {}, { latitude: -33.8, longitude: 151.2 }]);
    await t.action(internal.photos.fillMissingPlaceNames, {});
    await run(t);
    const labels = await Promise.all(ids.map((id) => label(t, id)));
    expect(labels).toEqual([...missing.map(() => LABEL), "Blijft", undefined, LABEL]);
    expect(fetchSpy).toHaveBeenCalledTimes(13);
  });

  it("geen antwoord: na één stap van vijf stopt de ronde", async () => {
    const t = convexTest(schema, modules);
    await photos(t, Array.from({ length: 12 }, () => SPOT));
    fetchSpy.mockImplementation(async () => down());
    await t.action(internal.photos.fillMissingPlaceNames, {});
    await run(t);
    expect(fetchSpy).toHaveBeenCalledTimes(5);
  });

  it("de cron draait dagelijks om 06:15 UTC", () => {
    const job = crons.crons["place names missing"];
    expect(job?.schedule).toEqual({ type: "daily", hourUTC: 6, minuteUTC: 15 });
    expect(job?.name).toBe(getFunctionName(internal.photos.fillMissingPlaceNames));
  });
});

describe("de sleutel", () => {
  it("ontbreekt hij, dan gaat er niets naar buiten en noemt de log de env-var", async () => {
    const t = convexTest(schema, modules);
    vi.stubEnv("GEOAPIFY_API_KEY", "");
    expect(await t.action(internal.photos.reverseGeocode, SPOT)).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(String(errors.mock.calls)).toContain("GEOAPIFY_API_KEY");
  });

  it("staat nooit in de log, en de coördinaten ook niet", async () => {
    const t = convexTest(schema, modules);
    fetchSpy.mockImplementation(async (url: string) => {
      throw new TypeError(`error sending request for url (${url})`);
    });
    await t.action(internal.photos.reverseGeocode, SPOT);
    const logged = errors.mock.calls.map((c: unknown[]) => c.map(String).join(" ")).join("\n");
    expect(logged).toContain("Geoapify niet bereikt");
    expect(logged).not.toContain(KEY);
    expect(logged).not.toContain(String(SPOT.latitude));
  });
});

it("zonder plaats in het antwoord noemt het label de streek", async () => {
  const t = convexTest(schema, modules);
  fetchSpy.mockImplementation(async () => answer({ street: "Bosweg", county: "Veluwe", country: "Netherlands" }));
  expect(await t.action(internal.photos.reverseGeocode, SPOT)).toBe("Bosweg, Veluwe, Netherlands");
});
