import { v, type Infer } from "convex/values";

// WP59 §A5, §A6: het gesprek met de Expo Push Service. Bron:
// docs.expo.dev/push-notifications/sending-notifications (gelezen 2027-01-01).
//
// De fouttekst van Expo (`message`) bevat het token. Hij wordt hier nooit
// gelezen; alleen een bekende foutcode gaat verder (§A1.3). Deze module logt
// niets en gooit niets: elke fout is een uitkomst.

const SEND_URL = "https://exp.host/--/api/v2/push/send";
const RECEIPTS_URL = "https://exp.host/--/api/v2/push/getReceipts";
const TIMEOUT_MS = 30_000;
/** Expo: hooguit 1000 ontvangstbewijzen per verzoek. */
export const MAX_RECEIPTS_PER_CALL = 1000;

const KNOWN_CODES = new Set([
  "DeviceNotRegistered",
  "MessageTooBig",
  "MessageRateExceeded",
  "MismatchSenderId",
  "InvalidCredentials",
  "ProviderError",
  "DeveloperError",
  "ExpoError",
  "UNAUTHORIZED",
  "FORBIDDEN",
  "VALIDATION_ERROR",
  "TOO_MANY_REQUESTS",
  "PUSH_TOO_MANY_EXPERIENCE_IDS",
]);

/** Fouten van onze inrichting: ze raken elke telefoon van één soort (§A6, mail). */
export const CREDENTIAL_CODES = new Set(["InvalidCredentials", "MismatchSenderId"]);

/** De sleutel van Expo, of null als hij ontbreekt of leeg is. */
export function expoKey(): string | null {
  return process.env.EXPO_ACCESS_TOKEN?.trim() || null;
}

/** De uitkomst van één verzoek voor één telefoon (de tabel in §A6). */
export const sendOutcome = v.union(
  v.object({ kind: v.literal("ticket"), ticketId: v.string() }),
  // Zeker niet aangenomen, en het mag opnieuw (429).
  v.object({ kind: v.literal("retry") }),
  v.object({ kind: v.literal("failed"), code: v.string(), keyProblem: v.boolean() }),
  v.object({ kind: v.literal("unknown"), code: v.string() }),
);
export type SendOutcome = Infer<typeof sendOutcome>;

export type ExpoMessage = {
  to: string;
  title: string;
  body: string;
  data: { kind: string; groupId: string; id: string | null };
  sound: "default";
  priority: "high";
  ttl: number;
  collapseId: string;
  tag: string;
  richContent?: { image: string };
  mutableContent?: true;
};

type Json = Record<string, unknown>;
const asObject = (x: unknown): Json | null =>
  typeof x === "object" && x !== null && !Array.isArray(x) ? (x as Json) : null;

function knownCode(raw: unknown): string {
  return typeof raw === "string" && KNOWN_CODES.has(raw) ? raw : "ONBEKENDE_CODE";
}

const errorCodeOf = (item: Json): string => knownCode(asObject(item.details)?.error);

type Reply = { status: number; json: Json | null } | { status: null; timeout: boolean };

/** POST met de sleutel; de time-out geldt ook voor het lezen van het antwoord. */
async function post(url: string, key: string, body: unknown): Promise<Reply> {
  // Op setTimeout, niet AbortSignal.timeout (WP29 fix 5).
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    let json: Json | null = null;
    try {
      json = asObject(await res.json());
    } catch {
      // Onleesbaar of afgebroken: de status zegt genoeg.
    }
    return { status: res.status, json };
  } catch {
    return { status: null, timeout: controller.signal.aborted };
  } finally {
    clearTimeout(timer);
  }
}

/** De code bij een geweigerd verzoek (`errors[0].code`). */
function requestCode(json: Json | null): string | null {
  const first = Array.isArray(json?.errors) ? asObject(json.errors[0]) : null;
  return first ? knownCode(first.code) : null;
}

const isKeyRefusal = (status: number, code: string | null): boolean =>
  status === 401 || status === 403 || (status >= 400 && status < 500 && code === "UNAUTHORIZED");

/** Stuurt één bericht naar één telefoon (A-keuze 1). */
export async function sendToExpo(key: string, message: ExpoMessage): Promise<SendOutcome> {
  const reply = await post(SEND_URL, key, message);
  if (reply.status === null) return { kind: "unknown", code: reply.timeout ? "TIMEOUT" : "NETWERKFOUT" };
  const { status, json } = reply;
  if (status === 429) return { kind: "retry" };
  if (status >= 400 && status < 500) {
    const code = requestCode(json);
    return { kind: "failed", code: code ?? `HTTP_${status}`, keyProblem: isKeyRefusal(status, code) };
  }
  if (status < 200 || status >= 300) return { kind: "unknown", code: `HTTP_${status}` };

  const ticket = asObject(Array.isArray(json?.data) ? json.data[0] : json?.data);
  if (ticket?.status === "error") return { kind: "failed", code: errorCodeOf(ticket), keyProblem: false };
  if (ticket?.status === "ok" && typeof ticket.id === "string" && ticket.id.length > 0) {
    return { kind: "ticket", ticketId: ticket.id };
  }
  return { kind: "unknown", code: "ONLEESBAAR_ANTWOORD" };
}

export type Receipt = { ticketId: string; ok: true } | { ticketId: string; ok: false; code: string };

/**
 * De ontvangstbewijzen die er al zijn. `refused`: de sleutel is geweigerd;
 * `null`: nu geen bruikbaar antwoord, later opnieuw.
 */
export async function receiptsFromExpo(key: string, ticketIds: string[]): Promise<Receipt[] | "refused" | null> {
  const reply = await post(RECEIPTS_URL, key, { ids: ticketIds });
  if (reply.status === null) return null;
  const { status, json } = reply;
  if (isKeyRefusal(status, requestCode(json))) return "refused";
  const data = status >= 200 && status < 300 ? asObject(json?.data) : null;
  if (!data) return null;
  const out: Receipt[] = [];
  for (const ticketId of ticketIds) {
    const receipt = Object.hasOwn(data, ticketId) ? asObject(data[ticketId]) : null;
    if (receipt?.status === "ok") out.push({ ticketId, ok: true });
    else if (receipt?.status === "error") out.push({ ticketId, ok: false, code: errorCodeOf(receipt) });
  }
  return out;
}
