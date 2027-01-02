import type { SecureBackend } from "../auth/clerkStorage";

// WP60 §A3: wat de app over meldingen onthoudt, versleuteld op het toestel en
// los van de opslag van Clerk (uitloggen wist die).

const PREFIX = "clubalmanac.push.";

// Een sleutel mag alleen letters, cijfers, ".", "-" en "_" bevatten. Elk ander
// teken (ook "_") wordt "_<hex>-", zodat twee ids nooit samenvallen.
function safe(id: string): string {
  let out = "";
  for (const ch of id) out += /^[A-Za-z0-9]$/.test(ch) ? ch : `_${ch.codePointAt(0)!.toString(16)}-`;
  return out;
}

export const PUSH_KEYS = {
  /** De aanmelding van dit toestel: `{ userId, registrationId }`. */
  registration: `${PREFIX}registration`,
  /** Aanmeld-id's die nog afgemeld moeten worden. */
  unregister: `${PREFIX}unregister`,
  /** Een tik die nog moet openen (lib/pushTap.ts). */
  tap: `${PREFIX}tap`,
  /** De tikken die klaar zijn, in stukken (lib/pushTaps.ts). */
  doneTaps: (part: number) => `${PREFIX}doneTaps.${part}`,
  /** Er is uitgelogd terwijl `registration` niet te lezen was. */
  signedOut: `${PREFIX}signedOut`,
  /** `aan` of `uit`; niets = nooit gevraagd. */
  choice: (userId: string) => `${PREFIX}choice.${safe(userId)}`,
  /** Een verzending zonder uitkomst (lib/pushSend.ts). */
  attempt: (userId: string, groupId: string) => `${PREFIX}attempt.${safe(userId)}.${safe(groupId)}`,
  /** De sleutels van zulke verzendingen, om ze bij uitloggen te kunnen wissen. */
  attempts: `${PREFIX}attempts`,
};

export function parseJson(raw: string | null): unknown {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export type Registration = { userId: string; registrationId: string };

/** De bewaarde aanmelding; niets of onleesbaar is `null`. */
export async function readRegistration(store: SecureBackend): Promise<Registration | null> {
  const value = parseJson(await store.getItem(PUSH_KEYS.registration));
  if (!isRecord(value)) return null;
  const { userId, registrationId } = value;
  return typeof userId === "string" && typeof registrationId === "string" ? { userId, registrationId } : null;
}
