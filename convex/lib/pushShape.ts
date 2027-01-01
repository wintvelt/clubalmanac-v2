import { ConvexError, v } from "convex/values";
import { hasForbiddenChar } from "./names";

// WP59: de vormen, grenzen en tekstregels van de pushberichten. Spec:
// docs/work-packages/WP59-pushberichten.md §A2, §A3 en §A4.

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export const TITLE_MAX = 50;
export const BODY_MAX = 200;
export const REQUEST_ID_MAX = 100;
export const SESSION_ID_MAX = 100;
/** Invariant 12: in 24 uur, glijdend; proeven tellen apart. Per groep: */
export const MESSAGES_PER_GROUP = 5;
export const TESTS_PER_GROUP = 20;
/** Per afzender, over al zijn groepen: */
export const MESSAGES_PER_SENDER = 10;
export const TESTS_PER_SENDER = 20;
/** Mails aan de webmaster, over alle groepen. */
export const MAILS_PER_DAY = 3;
export const DAILY_WINDOW_MS = DAY;
export const LIST_MAX = 50;

export const MAX_DEVICES_PER_USER = 10;
/** Zo lang telt een telefoon mee zonder dat de app er op start. */
export const DEVICE_KEEP_MS = 180 * DAY;

/** Wat een uur na de tik nog niet weg is, gaat niet meer weg. */
export const SEND_WINDOW_MS = HOUR;
/** Wachttijd na een 429, vóór poging 2, 3 en 4. */
export const RETRY_DELAYS_MS = [15_000, 2 * MINUTE, 15 * MINUTE];
/** Zo lang na de start van een verzoek zonder uitkomst is de server gestopt. */
export const ASKED_STALE_MS = 10 * MINUTE;
/** Expo bewaart een ontvangstbewijs 24 uur. */
export const RECEIPT_WINDOW_MS = DAY;
/** De rondes voor de ontvangstbewijzen, in ms na het eerste ticket. */
export const RECEIPT_ROUNDS_MS = [16, 30, 60, 120, 240, 420, 660, 900, 1170, 1430].map((m) => m * MINUTE);

export const PHOTO_LINK_MS = DAY;
export const PHOTO_TIMEOUT_MS = 30_000;
/** Is de foto-stap dan nog niet klaar (gestopt), dan gaat het bericht zonder foto. */
export const PHOTO_GIVE_UP_MS = MINUTE;

export const MESSAGE_KEEP_MS = 365 * DAY;
export const TEST_KEEP_MS = 2 * DAY;

export const pushTargetKind = v.union(v.literal("film"), v.literal("album"), v.literal("event"), v.literal("group"));

export const pushProblem = v.union(v.null(), v.literal("NOT_CONFIGURED"), v.literal("NONE_ACCEPTED"));

/** Het doel zoals de app het geeft: een soort en een id, nooit een link (invariant 5). */
export const pushTargetArg = v.union(
  v.object({ kind: v.literal("film"), id: v.id("films") }),
  v.object({ kind: v.literal("album"), id: v.id("albums") }),
  v.object({ kind: v.literal("event"), id: v.id("settlements") }),
  v.object({ kind: v.literal("group") }),
);

/** Eén bericht voor de oprichter (§A2). */
export const pushMessageView = v.object({
  _id: v.id("pushMessages"),
  title: v.string(),
  body: v.string(),
  target: v.object({ kind: pushTargetKind, id: v.union(v.string(), v.null()), name: v.string() }),
  photo: v.boolean(),
  sentAt: v.number(),
  status: v.union(v.literal("sending"), v.literal("checking"), v.literal("done")),
  total: v.number(),
  accepted: v.number(),
  failed: v.number(),
  unknown: v.number(),
  problem: pushProblem,
});

export function refusePush(code: string): never {
  throw new ConvexError({ code });
}

const length = (s: string): number => [...s].length;
// Een half Unicode-teken (een losse surrogaat).
const BROKEN_UNICODE = /\p{Surrogate}/u;

/** §A4: de titel zoals hij bewaard wordt, of een fout met de code. */
export function validPushTitle(raw: string): string {
  const title = raw.trim();
  if (title.length === 0) refusePush("TITLE_REQUIRED");
  if (length(title) > TITLE_MAX) refusePush("TITLE_TOO_LONG");
  if (BROKEN_UNICODE.test(title) || hasForbiddenChar(title)) refusePush("TITLE_INVALID");
  return title;
}

/** §A4: de tekst; regeleinden mogen, elke regel volgt de tekenregel van namen. */
export function validPushBody(raw: string): string {
  const body = raw.replace(/\r\n/g, "\n").trim();
  if (body.length === 0) refusePush("BODY_REQUIRED");
  if (length(body) > BODY_MAX) refusePush("BODY_TOO_LONG");
  if (BROKEN_UNICODE.test(body) || body.split("\n").some(hasForbiddenChar)) refusePush("BODY_INVALID");
  return body;
}

/** 1 tot `max` tekens, anders een fout met `code`. */
export function requireLength(value: string, max: number, code: string): void {
  if (value.length === 0 || length(value) > max) refusePush(code);
}

const PUSH_TOKEN = /^Expo(?:nent)?PushToken\[[A-Za-z0-9_-]{1,100}\]$/;

/** §A3: de vorm van een token van Expo. De fout noemt het token niet. */
export function requirePushToken(value: string): void {
  // `$` is zonder m-vlag het echte einde: een regeleinde erachter past niet.
  if (!PUSH_TOKEN.test(value)) refusePush("TOKEN_INVALID");
}

/**
 * Een token in beide schrijfwijzen, de gegeven vorm eerst. Expo kent ze allebei;
 * dezelfde inhoud telt als dezelfde telefoon (invariant 3 en 4).
 */
export function tokenForms(pushToken: string): string[] {
  const inner = pushToken.slice(pushToken.indexOf("["));
  return [pushToken, ...[`ExponentPushToken${inner}`, `ExpoPushToken${inner}`].filter((t) => t !== pushToken)];
}
