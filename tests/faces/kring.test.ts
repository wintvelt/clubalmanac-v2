import { describe, expect, it } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import { seedMember } from "../_helpers/membership";
import { withUser } from "../_helpers/auth";
import { JPEG } from "../http/_upload";
import {
  completedUpload,
  face,
  FakeService,
  inOther,
  LEFT,
  newT,
  sameAs,
  seedPhoto,
  seedWorld,
  settle,
  useFacesEnv,
  whoAt,
  withReference,
  as,
  type T,
  type World,
} from "./_faces";

// WP43 fix-cyclus 1, bevinding 1 (audit WP43a); §A4.4, §A10 Kring.
//   Elk pad dat een bestaande foto in een album van een andere groep zet, start
//   een nieuwe beoordeling, net als albums.addPhoto. De paden die
//   `insert("albumPhotos"` doen:
//     - albums.addPhoto (bestaande foto)          → hier en recognize.test.ts
//     - uploads.placeInAlbum (herhaalde upload)   → hier
//     - videos.reserveVideo → placeInAlbum (herhaald filmpje) → hier: een
//       filmpje wordt nooit verwerkt (invariant 19), ook niet zo
//     - photos.createFromUploadInternal en videos.createFromUpload (nieuwe foto
//       of nieuw filmpje): de groep telt bij de eerste verwerking.
//   Besluit 15: zo'n nieuwe beoordeling gaat niet langs de service.

useFacesEnv();

/** carol (club) heeft een referentie; alice (ook in Ander) heeft een foto alleen in Ander, met carol erop. */
async function photoOutsideKring(t: T, w: World, service: FakeService) {
  await withReference(t, w, service, "carol", 7);
  await seedMember(t, { groupId: w.groups.other, userId: w.users.alice });
  const p = await seedPhoto(t, w.users.alice, { albums: inOther(w) });
  service.set(p.photoId, [face(LEFT, sameAs(7))]);
  await settle(t, service);
  expect(await whoAt(t, "alice", p.photoId, LEFT)).toBeNull();
  return p.photoId;
}

describe("bevinding 1: kring via elk pad dat een publicatie maakt", () => {
  it("albums.addPhoto: carol staat erop, zonder ronde langs de service", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    const photoId = await photoOutsideKring(t, w, service);
    await as.alice(t).mutation(api.albums.addPhoto, { albumId: w.albums.club, photoId });
    const reports = await settle(t, service);
    expect(reports.flatMap((r) => r.claimed)).toEqual([]);
    expect(await whoAt(t, "bob", photoId, LEFT)).toBe(w.users.carol);
  });

  it("een herhaalde upload met hetzelfde id in een album van de club (placeInAlbum): ook", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    const photoId = await photoOutsideKring(t, w, service);
    await completedUpload(t, w.users.alice, "upload-1", photoId);
    const res = await withUser(t, "user_alice").fetch("/upload", {
      method: "POST",
      headers: { "Content-Type": "image/jpeg", "X-Upload-Id": "upload-1", "X-Album-Id": w.albums.club },
      body: JPEG as BodyInit,
    });
    expect(res.status).toBe(200);
    const reports = await settle(t, service);
    expect(reports.flatMap((r) => r.claimed)).toEqual([]);
    expect(await whoAt(t, "bob", photoId, LEFT)).toBe(w.users.carol);
  });

  it("een herhaald filmpje in een album (placeInAlbum via videos): het filmpje wordt niet verwerkt", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await settle(t, service);
    await seedMember(t, { groupId: w.groups.other, userId: w.users.alice });
    const video = await seedPhoto(t, w.users.alice, { albums: inOther(w), video: true });
    await completedUpload(t, w.users.alice, "video-1", video.photoId, "uploads/x");
    const out = await t.mutation(internal.videos.reserveVideo, {
      ownerId: w.users.alice,
      clientUploadId: "video-1",
      albumId: w.albums.club,
      newKey: "uploads/y",
    });
    expect(out).toMatchObject({ kind: "done" });
    const reports = await settle(t, service);
    expect(reports.flatMap((r) => r.claimed)).toEqual([]);
  });

  it("een lid komt bij de groep: geen ronde langs de service, wel herkend", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const service = new FakeService();
    await withReference(t, w, service, "carol", 7);
    const p = await seedPhoto(t, w.users.dave, { albums: inOther(w) });
    service.set(p.photoId, [face(LEFT, sameAs(7))]);
    await settle(t, service);
    const inviteId = await t.run(async (ctx) =>
      ctx.db.insert("invites", {
        email: "carol@x.com",
        invitedBy: w.users.dave,
        groupId: w.groups.other,
        role: "member",
        token: "t-carol",
        status: "pending",
        expiresAt: Date.now() + 7 * 24 * 3600 * 1000,
        createdAt: Date.now(),
      }),
    );
    await as.carol(t).mutation(api.invites.accept, { inviteId });
    const reports = await settle(t, service);
    expect(reports.flatMap((r) => r.claimed)).toEqual([]);
    expect(await whoAt(t, "dave", p.photoId, LEFT)).toBe(w.users.carol);
  });
});
