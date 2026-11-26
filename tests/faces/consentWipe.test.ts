import { describe, expect, it } from "vitest";
import type { Id } from "../../convex/_generated/dataModel";
import {
  as,
  consent,
  drain,
  expectCode,
  facesApi,
  newT,
  photosOf,
  refsTo,
  seedWorld,
  useFacesEnv,
  wp43Tables,
  type T,
  type World,
} from "./_faces";

// WP43 fix-cyclus 1, bevinding 2 (audit WP43a); §A8, §A10 FC1, A-keuze 17.
//   Toestemming uit met veel rijen wist in stappen. Zet het lid de toestemming
//   weer aan voordat het wissen klaar is, dan weigert setConsent dat
//   (CONSENT_WIPING) en verandert er niets. Na het wissen lukt het, en komt er
//   van vóór het uitzetten niets terug.

useFacesEnv();

const MANY = 520; // meer dan de 500 rijen per soort per stap

async function manyDecisions(t: T, w: World): Promise<Id<"photos">[]> {
  const photoIds = await t.run(async (ctx) => {
    const ids: Id<"photos">[] = [];
    for (let i = 0; i < MANY; i++) {
      const storageId = await ctx.storage.store(new Blob([new Uint8Array([0xff, 0xd8, 0xff, i % 256])]));
      const photoId = await ctx.db.insert("photos", { ownerId: w.users.alice, storageId, createdAt: Date.now() });
      await ctx.db.insert("albumPhotos", {
        albumId: w.albums.club,
        photoId,
        groupId: w.groups.club,
        addedAt: Date.now(),
        addedBy: w.users.alice,
      });
      ids.push(photoId);
    }
    return ids;
  });
  await consent(t, "carol");
  for (const photoId of photoIds) {
    await as.carol(t).mutation(facesApi.assign, { photoId, userId: w.users.carol });
  }
  await drain(t);
  expect(await photosOf(t, "bob", w.users.carol)).toHaveLength(MANY);
  return photoIds;
}

describe("A-keuze 17: aanzetten terwijl het wissen loopt", () => {
  it("weigert met CONSENT_WIPING, en daarna komt er niets terug", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await manyDecisions(t, w);
    await consent(t, "carol", false);
    // Meteen onzichtbaar, ook al loopt het wissen nog.
    expect(await photosOf(t, "bob", w.users.carol)).toEqual([]);
    await expectCode(as.carol(t).mutation(facesApi.setConsent, { on: true }), "CONSENT_WIPING");
    expect(await as.carol(t).query(facesApi.myConsent, {})).toBe(false);
    await drain(t);
    expect(await refsTo(t, w.users.carol, wp43Tables())).toEqual([]);
    await consent(t, "carol", true);
    expect(await as.carol(t).query(facesApi.myConsent, {})).toBe(true);
    expect(await photosOf(t, "bob", w.users.carol)).toEqual([]);
    const refs = await refsTo(t, w.users.carol, wp43Tables());
    // Alleen de nieuwe toestemming zelf.
    expect(refs.every((r) => r.startsWith("faceConsents/"))).toBe(true);
  }, 120_000);

  it("zonder te wachten: geen enkele oude toewijzing komt terug, ook niet na het wissen", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await manyDecisions(t, w);
    await consent(t, "carol", false);
    try {
      await as.carol(t).mutation(facesApi.setConsent, { on: true });
    } catch {
      // de weigering hierboven
    }
    await drain(t);
    expect(await photosOf(t, "carol", w.users.carol)).toEqual([]);
    expect(await refsTo(t, w.users.carol, wp43Tables().filter((n) => n !== "faceConsents"))).toEqual([]);
  }, 120_000);
});
