import type { S3Credentials } from "./s3Presign";

// WP21: de S3-config van de clubfilms. Apart van convex/films.ts sinds WP59,
// zodat de Node-action convex/pushPhoto.ts hem ook kan lezen.

const ENV_NAMES = {
  accessKeyId: "FILMS_S3_ACCESS_KEY_ID",
  secretAccessKey: "FILMS_S3_SECRET_ACCESS_KEY",
  region: "FILMS_S3_REGION",
  bucket: "FILMS_S3_BUCKET",
} as const;

/**
 * De S3-config uit de env. Fail-loud: ontbreekt er één of is hij leeg, dan een
 * fout met `FILMS_S3_CONFIG_MISSING:` en de namen (nooit de waarden).
 */
export function filmsS3Config(): S3Credentials {
  const missing: string[] = [];
  const read = (name: string): string => {
    const value = process.env[name];
    if (value === undefined || value.trim() === "") missing.push(name);
    return value?.trim() ?? "";
  };
  const creds: S3Credentials = {
    accessKeyId: read(ENV_NAMES.accessKeyId),
    secretAccessKey: read(ENV_NAMES.secretAccessKey),
    region: read(ENV_NAMES.region),
    bucket: read(ENV_NAMES.bucket),
  };
  if (missing.length > 0) throw new Error(`FILMS_S3_CONFIG_MISSING: ${missing.join(", ")} niet gezet`);
  return creds;
}
