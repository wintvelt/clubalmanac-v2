// @vitest-environment node
//
// WP59 §A7 — de omslagfoto bij een bericht. Draait in Node met de echte sharp,
// zoals tests/invites/inviteMailPhoto.test.ts: het rode vlak staat in de ruwe
// pixels linksboven, zodat te zien is of de stand in de pixels zit.

import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { bytesOf, gpsAnywhere, isJpeg } from "../_helpers/jpeg";
import { deleteAccount } from "../_helpers/deleteAccount";
import {
  as,
  DAY,
  FILM_COVER_KEY,
  getMessage,
  HOUR,
  MINUTE,
  Net,
  newT,
  P,
  passTime,
  pushApi,
  register,
  rowsOf,
  runFor,
  runSending,
  seedWorld,
  send,
  SITE_URL,
  storageCount,
  sweep,
  testArgs,
  usePushEnv,
  type MessageId,
  type SendArgs,
  type T,
  type World,
} from "./_push";

usePushEnv();

// --- beelden ------------------------------------------------------------------

/** Blauw met een rood vlak linksboven in de ruwe pixels. */
async function picture(width: number, height: number, opts: { gps?: boolean; png?: boolean } = {}): Promise<Uint8Array> {
  const raw = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3;
      const red = x < width / 5 && y < height / 5;
      raw[i] = red ? 255 : 0;
      raw[i + 2] = red ? 0 : 255;
    }
  }
  const img = sharp(raw, { raw: { width, height, channels: 3 } });
  if (opts.png) return new Uint8Array(await img.png().toBuffer());
  let jpg = img.jpeg({ quality: 85 });
  if (opts.gps) {
    jpg = jpg.withExif({
      IFD3: { GPSLatitudeRef: "N", GPSLatitude: "52/1 6/1 0/1", GPSLongitudeRef: "E", GPSLongitude: "6/1 0/1 0/1" },
    });
  }
  return new Uint8Array(await jpg.toBuffer());
}

/** Afmetingen, en in welke hoek het rode vlak staat, zonder een stand toe te passen. */
async function look(bytes: Uint8Array): Promise<{ width: number; height: number; corner: string; orientation?: number }> {
  const meta = await sharp(Buffer.from(bytes)).metadata();
  const { data, info } = await sharp(Buffer.from(bytes)).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const red = (x: number, y: number) => {
    const i = (y * info.width + x) * info.channels;
    return data[i]! > 180 && data[i + 2]! < 80;
  };
  const [dx, dy] = [Math.floor(info.width / 20), Math.floor(info.height / 20)];
  const corners: Array<[string, number, number]> = [
    ["linksboven", dx, dy],
    ["rechtsboven", info.width - 1 - dx, dy],
    ["linksonder", dx, info.height - 1 - dy],
    ["rechtsonder", info.width - 1 - dx, info.height - 1 - dy],
  ];
  return {
    width: info.width,
    height: info.height,
    corner: corners.filter(([, x, y]) => red(x, y)).map(([n]) => n).join(","),
    ...(meta.orientation !== undefined ? { orientation: meta.orientation } : {}),
  };
}

// --- opzet --------------------------------------------------------------------

type Cover = { photoId: Id<"photos">; albumPhotoId: Id<"albumPhotos"> };

/** Een foto van `owner` als omslag van het album van De Club. */
async function albumCover(
  t: T,
  w: World,
  opts: { owner?: keyof World["users"]; exifOrientation?: number; formats?: boolean; inAlbum?: Id<"albums"> } = {},
): Promise<Cover> {
  const ownerId = w.users[opts.owner ?? "max"];
  const klein = await picture(512, 256, { gps: true });
  const original = await picture(900, 450, { gps: true });
  return await t.run(async (ctx) => {
    const store = (b: Uint8Array) => ctx.storage.store(new Blob([b as BlobPart], { type: "image/jpeg" }));
    const storageId = await store(original);
    const photoId = await ctx.db.insert("photos", {
      ownerId,
      storageId,
      createdAt: Date.now(),
      ...(opts.exifOrientation ? { exifOrientation: opts.exifOrientation } : {}),
      ...(opts.formats === false ? {} : { formats: { klein: await store(klein), groot: await store(original) } }),
    });
    await ctx.db.patch(ownerId, { photoCount: 1 });
    const albumId = opts.inAlbum ?? w.album;
    const album = (await ctx.db.get(albumId))!;
    const albumPhotoId = await ctx.db.insert("albumPhotos", {
      albumId, photoId, groupId: album.groupId, addedAt: Date.now(), addedBy: ownerId,
    });
    await ctx.db.patch(w.album, { coverPhotoId: photoId });
    return { photoId, albumPhotoId };
  });
}

async function world(): Promise<{ t: T; w: World; net: Net }> {
  const t = newT();
  const w = await seedWorld(t);
  await register(t, "lea", P.lea);
  const net = new Net();
  net.s3Reply = { status: 200, bytes: await picture(1200, 800, { png: true }) };
  return { t, w, net };
}

const albumTarget = (w: World): Partial<SendArgs> => ({ target: { kind: "album", id: w.album }, withPhoto: true });
const filmTarget = (w: World): Partial<SendArgs> => ({ target: { kind: "film", id: w.film }, withPhoto: true });

/** De fotolink van het laatste bericht, als pad. */
function linkOf(net: Net): string {
  const image = (net.sends.at(-1)?.richContent as { image?: string } | undefined)?.image;
  expect(image, "het bericht heeft geen foto").toBeTypeOf("string");
  expect(image!.startsWith(`${SITE_URL}/beeld/push/`), image).toBe(true);
  return image!.slice(SITE_URL.length);
}

async function snapshot(res: Response) {
  const headers = Object.fromEntries([...res.headers].sort());
  return { status: res.status, body: Buffer.from(await bytesOf(res)).toString("base64"), headers };
}

async function expectGone(t: T, path: string): Promise<void> {
  const unknown = await snapshot(await t.fetch(`/beeld/push/${"x".repeat(43)}`));
  expect(unknown.status).toBe(404);
  expect(await snapshot(await t.fetch(path))).toEqual(unknown);
}

/** Stuurt een bericht en geeft de link; de foto is op dat moment op te halen. */
async function sent(t: T, w: World, net: Net, over: Partial<SendArgs>): Promise<{ id: MessageId; path: string }> {
  const id = await send(t, w, over);
  await runSending(t, net);
  const path = linkOf(net);
  expect((await t.fetch(path)).status).toBe(200);
  return { id, path };
}

// --- het beeld ------------------------------------------------------------------

describe("het beeld achter de link", () => {
  it("een album: *klein*, rechtop in de pixels, zonder tag en zonder metadata", async () => {
    const { t, w, net } = await world();
    await albumCover(t, w, { exifOrientation: 6 }); // een kwartslag met de klok mee
    const id = await send(t, w, albumTarget(w));
    await runSending(t, net);
    expect(net.sends[0]!.mutableContent).toBe(true);
    expect(Object.keys(net.sends[0]!.richContent as object)).toEqual(["image"]);
    const res = await t.fetch(linkOf(net)); // zonder login
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/jpeg");
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    const bytes = await bytesOf(res);
    expect(isJpeg(bytes)).toBe(true);
    expect(gpsAnywhere(bytes)).toBe(0);
    expect(bytes.length).toBeLessThanOrEqual(200_000);
    const seen = await look(bytes);
    expect(seen).toMatchObject({ width: 256, height: 512, corner: "rechtsboven" });
    expect(seen.orientation ?? 1).toBe(1);
    expect((await getMessage(t, id)).photo).toBe(true);
  });

  for (const kind of ["film", "trailer"] as const) {
    it(`een ${kind}: de omslag uit S3, verkleind tot 512, als JPEG`, async () => {
      const { t, w, net } = await world();
      await send(t, w, { target: { kind: "film", id: w[kind] }, withPhoto: true });
      await runSending(t, net);
      const bytes = await bytesOf(await t.fetch(linkOf(net)));
      expect(isJpeg(bytes)).toBe(true);
      expect(await look(bytes)).toMatchObject({ width: 512, height: 341, corner: "linksboven" });
      expect(net.s3.length).toBeGreaterThan(0);
      expect(net.s3.every((u) => decodeURIComponent(u).includes("covers/"))).toBe(true); // nooit de film zelf
    });
  }

  it("de link zegt niets over film, album, foto of telefoon, is lang, en is per bericht anders", async () => {
    const { t, w, net } = await world();
    const { photoId } = await albumCover(t, w);
    await send(t, w, filmTarget(w));
    await runSending(t, net);
    const first = linkOf(net);
    const id = await send(t, w, filmTarget(w));
    await runSending(t, net);
    const second = linkOf(net);
    expect(second).not.toBe(first);
    expect(first).toMatch(/^\/beeld\/push\/[A-Za-z0-9_-]{22,}$/);
    const payload = decodeURIComponent(JSON.stringify(net.sends));
    for (const secret of [FILM_COVER_KEY, "proef omslag", "amazonaws", "X-Amz", "AKIA", photoId]) {
      expect(payload).not.toContain(secret);
    }
    expect(second).not.toContain(id);
    const key = second.split("/").at(-1)!;
    const answers = JSON.stringify([
      await getMessage(t, id),
      await as.olga(t).query(pushApi.list, { groupId: w.groups.club }),
    ]);
    expect(answers).not.toContain(key);
  });

  it("een proef krijgt dezelfde foto", async () => {
    const { t, w, net } = await world();
    await register(t, "olga", P.olga);
    await albumCover(t, w);
    await as.olga(t).mutation(pushApi.sendTest, testArgs(w, albumTarget(w)));
    await runSending(t, net);
    expect(net.sends.map((m) => m.to)).toEqual([P.olga]);
    expect((await t.fetch(linkOf(net))).status).toBe(200);
  });
});

// --- geen foto, wel een bericht -------------------------------------------------------

describe("zonder foto komt het bericht gewoon aan", () => {
  const without: Array<[string, (t: T, w: World, net: Net) => Promise<Partial<SendArgs>>]> = [
    ["de oprichter zette hem uit", async (t, w) => { await albumCover(t, w); return { ...albumTarget(w), withPhoto: false }; }],
    ["een album zonder omslag", async (_t, w) => albumTarget(w)],
    ["een film zonder omslag", async (_t, w) => ({ target: { kind: "film", id: w.bareFilm }, withPhoto: true })],
    ["de groep, ook met een omslag", async (t, w) => {
      const { photoId } = await albumCover(t, w);
      await t.run((ctx) => ctx.db.patch(w.groups.club, { coverPhotoId: photoId }));
      return { target: { kind: "group" }, withPhoto: true };
    }],
    ["een afrekening, ook met een foto", async (t, w) => {
      const bytes = await picture(300, 200);
      await t.run(async (ctx) => {
        const imageStorageId = await ctx.storage.store(new Blob([bytes as BlobPart], { type: "image/jpeg" }));
        await ctx.db.patch(w.event, { imageStorageId });
      });
      return { target: { kind: "event", id: w.event }, withPhoto: true };
    }],
    ["een omslag die niet (meer) in het album staat", async (t, w) => {
      await albumCover(t, w, { inAlbum: w.otherAlbum });
      return albumTarget(w);
    }],
    ["een gemelde omslag", async (t, w) => {
      const { photoId } = await albumCover(t, w);
      await t.run((ctx) => ctx.db.patch(photoId, { flaggedAt: Date.now(), flaggedBy: w.users.lea }));
      return albumTarget(w);
    }],
    ["een omslag zonder *klein*: nooit het origineel", async (t, w) => {
      await albumCover(t, w, { formats: false });
      return albumTarget(w);
    }],
    ["S3 geeft 403", async (_t, w, net) => { net.s3Reply = { status: 403 }; return filmTarget(w); }],
    ["S3 geeft geen antwoord", async (_t, w, net) => { net.s3Reply = "hang"; return filmTarget(w); }],
    ["S3 geeft geen beeld", async (_t, w, net) => {
      net.s3Reply = { status: 200, bytes: new TextEncoder().encode("<Error/>") };
      return filmTarget(w);
    }],
    ["de config van S3 ontbreekt", async (_t, w) => { delete process.env.FILMS_S3_BUCKET; return filmTarget(w); }],
  ];
  for (const [label, prepare] of without) {
    it(label, async () => {
      const { t, w, net } = await world();
      const over = await prepare(t, w, net);
      const before = await storageCount(t);
      const id = await send(t, w, over);
      await runSending(t, net);
      expect(net.sends.map((m) => m.to)).toEqual([P.lea]);
      expect(net.sends[0]).not.toHaveProperty("richContent");
      expect(net.sends[0]).not.toHaveProperty("mutableContent");
      expect((await getMessage(t, id)).photo).toBe(false);
      expect(await storageCount(t)).toBe(before);
    });
  }
});

// --- hoe lang, en wat hem eerder stopt ---------------------------------------------------

describe("hoe lang de link werkt", () => {
  it("24 uur na de tik, niet langer, ook vóór de opruimronde; daarna is de kopie weg", async () => {
    const { t, w, net } = await world();
    await albumCover(t, w);
    const before = await storageCount(t);
    const tapped = Date.now();
    const { path } = await sent(t, w, net, albumTarget(w));
    expect(await storageCount(t)).toBe(before + 1);
    await runFor(t, tapped + DAY - MINUTE - Date.now(), net);
    await sweep(t);
    expect((await t.fetch(path)).status).toBe(200);
    await runFor(t, 2 * MINUTE, net);
    await expectGone(t, path);
    await runFor(t, HOUR, net);
    await sweep(t);
    await runFor(t, MINUTE, net);
    expect(await storageCount(t)).toBe(before);
    expect((await rowsOf(t, "pushMessages")).every((m) => m.photoStorageId === undefined)).toBe(true);
  });

  const stops: Array<[string, (t: T, w: World, c: Cover) => Promise<unknown>]> = [
    ["de foto gaat uit het album", (t, w, c) =>
      as.olga(t).mutation(api.albums.removePhoto, { albumId: w.album, photoId: c.photoId })],
    ["de foto wordt verwijderd", (t, _w, c) => as.max(t).mutation(api.photos.remove, { photoId: c.photoId })],
    ["de eigenaar gaat uit de groep", (t, w) =>
      as.max(t).mutation(api.groups.removeMember, { groupId: w.groups.club, userId: w.users.max })],
    ["de eigenaar verwijdert zijn account", (t) => deleteAccount(t, as.max(t))],
    ["de foto wordt gemeld", (t, w, c) =>
      t.run((ctx) => ctx.db.patch(c.photoId, { flaggedAt: Date.now(), flaggedBy: w.users.lea }))],
    ["het album wordt verwijderd", (t, w) => as.olga(t).mutation(api.albums.remove, { albumId: w.album })],
    ["de groep wordt verwijderd", (t, w) => as.olga(t).mutation(api.groups.remove, { groupId: w.groups.club })],
  ];
  for (const [label, stop] of stops) {
    it(`${label}: meteen 404`, async () => {
      const { t, w, net } = await world();
      const cover = await albumCover(t, w);
      const { path } = await sent(t, w, net, albumTarget(w));
      await stop(t, w, cover);
      await expectGone(t, path);
    });
  }

  it("een andere omslag kiezen stopt de link niet: de foto staat nog in het album", async () => {
    const { t, w, net } = await world();
    await albumCover(t, w);
    const { path } = await sent(t, w, net, albumTarget(w));
    await as.olga(t).mutation(api.albums.update, { albumId: w.album, coverPhotoId: null });
    expect((await t.fetch(path)).status).toBe(200);
  });

  it("de film uit de lijst: 404", async () => {
    const { t, w, net } = await world();
    const { path } = await sent(t, w, net, filmTarget(w));
    await t.mutation(internal.films.replaceAll, { items: [] });
    await expectGone(t, path);
  });
});

describe("de route", () => {
  it("elke andere sleutel geeft dezelfde 404: leeg, kapot, te lang, een id, een begin van een echte", async () => {
    const { t, w, net } = await world();
    const { id, path } = await sent(t, w, net, filmTarget(w));
    for (const key of ["", "%E0%A4%A", "a".repeat(5000), id, w.film, P.lea, path.split("/").at(-1)!.slice(0, -1)]) {
      await expectGone(t, `/beeld/push/${key}`);
    }
  });

  it("geen CORS", async () => {
    const { t, w, net } = await world();
    const { path } = await sent(t, w, net, filmTarget(w));
    const res = await t.fetch(path, { headers: { Origin: "https://app.clubalmanac.com" } });
    expect([...res.headers.keys()].filter((h) => h.startsWith("access-control"))).toEqual([]);
  });
});

describe("geen wees in storage (§A7)", () => {
  it("MON1 en prune-storage kennen de kopie zolang hij er is", async () => {
    const { t, w, net } = await world();
    await sent(t, w, net, filmTarget(w));
    expect(await t.query(internal.migration.integrityReport, {})).toEqual([]);
    const inventory = await t.query(internal.migration.storageInventory, { sampleSize: 100 });
    expect(inventory.orphanSample).toEqual([]);
  });

  it("groep verwijderd na het versturen: de kopie is weg", async () => {
    const { t, w, net } = await world();
    await sent(t, w, net, filmTarget(w));
    await as.olga(t).mutation(api.groups.remove, { groupId: w.groups.club });
    await runFor(t, HOUR, net);
    expect(await storageCount(t)).toBe(0);
  });

  it("groep verwijderd terwijl de foto wordt gemaakt: geen bericht en geen kopie", async () => {
    const { t, w, net } = await world();
    net.beforeS3 = async () => {
      net.beforeS3 = null;
      await as.olga(t).mutation(api.groups.remove, { groupId: w.groups.club });
    };
    await send(t, w, filmTarget(w));
    await runFor(t, HOUR, net);
    expect(net.sends).toEqual([]);
    expect(await storageCount(t)).toBe(0);
  });

  it("lid vertrokken terwijl de foto wordt gemaakt: hij krijgt het bericht niet", async () => {
    const { t, w, net } = await world();
    await register(t, "max", P.max);
    net.beforeS3 = async () => {
      net.beforeS3 = null;
      await as.lea(t).mutation(api.groups.removeMember, { groupId: w.groups.club, userId: w.users.lea });
    };
    await send(t, w, filmTarget(w));
    await runSending(t, net);
    expect(net.sentTo).toEqual([P.max]);
  });
});

describe("een foto-stap die stopt of te laat is (fix-cyclus 1, F7)", () => {
  it("de foto-stap komt nooit klaar: na een minuut gaat het bericht, één keer, zonder foto", async () => {
    const { t, w, net } = await world();
    net.s3Reply = "crash";
    const before = await storageCount(t);
    const id = await send(t, w, filmTarget(w));
    await passTime(50_000);
    expect(net.s3).toHaveLength(1);
    expect(net.sends).toEqual([]);
    await passTime(20_000);
    expect(net.sentTo).toEqual([P.lea]);
    expect(net.sends[0]).not.toHaveProperty("richContent");
    await passTime(5 * MINUTE);
    expect(net.sends).toHaveLength(1);
    expect((await getMessage(t, id)).photo).toBe(false);
    expect(await storageCount(t)).toBe(before);
  });

  it("de kopie komt pas klaar als het bericht al weg is: geen wees in storage, geen tweede bericht, geen foto", async () => {
    const { t, w, net } = await world();
    const before = await storageCount(t);
    // De server hapert: S3 antwoordt na twee minuten, en de eigen tijdslimiet
    // van 30 seconden loopt niet af. De kopie wordt dus gewoon gemaakt.
    const realTimer = globalThis.setTimeout;
    vi.spyOn(globalThis, "setTimeout").mockImplementation(((fn: () => void, ms?: number, ...rest: unknown[]) =>
      ms === 30_000 ? 0 : realTimer(fn, ms, ...rest)) as typeof setTimeout);
    net.beforeS3 = async () => await passTime(2 * MINUTE);
    const digest = crypto.subtle.digest.bind(crypto.subtle);
    let stored = 0;
    vi.spyOn(crypto.subtle, "digest").mockImplementation(async (algorithm, data) => {
      // convex-test maakt een hash van elk bestand dat het opslaat.
      if (isJpeg(ArrayBuffer.isView(data) ? new Uint8Array(data.buffer) : new Uint8Array(data))) stored++;
      return await digest(algorithm, data);
    });
    const id = await send(t, w, filmTarget(w));
    await runFor(t, 10 * MINUTE, net);
    expect(stored, "er is geen kopie opgeslagen, dus deze test zegt niets").toBe(1);
    expect(net.sentTo).toEqual([P.lea]);
    expect(net.sends[0]).not.toHaveProperty("richContent");
    expect((await getMessage(t, id)).photo).toBe(false);
    expect(await storageCount(t)).toBe(before);
    expect(await t.query(internal.migration.integrityReport, {})).toEqual([]);
  });
});
