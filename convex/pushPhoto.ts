"use node";

import { v } from "convex/values";
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { filmsS3Config } from "./lib/filmsS3";
import { makeMailCover } from "./lib/mailCover";
import { loadSharp } from "./lib/photoFormats";
import { PHOTO_TIMEOUT_MS } from "./lib/pushShape";
import { presignS3Get } from "./lib/s3Presign";

// WP59 §A7: de Node-stap van een pushbericht met foto. Maakt een eigen kopie
// van de omslag (zoals de foto in de uitnodigingsmail: rechtop in de pixels,
// zonder metadata, hooguit 512 px en 200 kB) en start dan het versturen. Alles
// wat misgaat, geeft een bericht zonder foto. Een log noemt alleen de reden,
// nooit de bestandsnaam, de link of de sleutel.

/** De ondertekende link naar de omslag in S3; die verlaat de server niet. */
const COVER_LINK_SECONDS = 60;

export const prepare = internalAction({
  args: { messageId: v.id("pushMessages") },
  returns: v.null(),
  handler: async (ctx, { messageId }) => {
    const source = await ctx.runQuery(internal.push.photoToPrepare, { messageId });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PHOTO_TIMEOUT_MS);
    let bytes: Uint8Array | null = null;
    try {
      if (source?.kind === "klein") {
        const blob = await ctx.storage.get(source.storageId);
        if (blob) bytes = await copyOf(new Uint8Array(await blob.arrayBuffer()), source.exifOrientation);
      } else if (source) {
        const cover = await filmCover(source.coverKey, controller.signal);
        // Een JPEG kan zijn stand in een tag hebben; die gaat anders verloren.
        const sharp = await loadSharp();
        bytes = await copyOf(cover, (await sharp(cover).metadata()).orientation);
      }
      if (controller.signal.aborted) bytes = null;
    } catch (e) {
      bytes = null;
      console.warn(`[push] omslag niet te maken, het bericht gaat zonder foto: ${reasonOf(e, controller.signal)}`);
    } finally {
      clearTimeout(timer);
    }

    if (!bytes) {
      await ctx.runMutation(internal.push.begin, { messageId });
      return null;
    }
    const storageId = await ctx.storage.store(new Blob([bytes as BlobPart], { type: "image/jpeg" }));
    // 256 bits: niet te raden, en per bericht anders.
    const key = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
    try {
      await ctx.runMutation(internal.push.begin, { messageId, photo: { key, storageId } });
    } catch (e) {
      await ctx.storage.delete(storageId); // geen wees; `begin` volgt na een minuut alsnog
      throw e;
    }
    return null;
  },
});

async function copyOf(image: Uint8Array, exifOrientation: number | undefined): Promise<Uint8Array | null> {
  return (await makeMailCover(image, exifOrientation))?.bytes ?? null;
}

class CoverError extends Error {}

async function filmCover(coverKey: string, signal: AbortSignal): Promise<Uint8Array> {
  const { url } = await presignS3Get(filmsS3Config(), coverKey, COVER_LINK_SECONDS, Date.now());
  const res = await fetch(url, { signal });
  if (!res.ok) throw new CoverError(`S3 gaf HTTP ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

function reasonOf(e: unknown, signal: AbortSignal): string {
  if (signal.aborted) return "duurde te lang";
  if (e instanceof CoverError) return e.message;
  // Noemt alleen de namen van de env-vars.
  if (e instanceof Error && e.message.startsWith("FILMS_S3_CONFIG_MISSING:")) return e.message;
  return "geen beeld of geen verbinding";
}
