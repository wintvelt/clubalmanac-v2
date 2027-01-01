import { convexTest } from "convex-test";
import { ConvexError } from "convex/values";
import type { GenericId } from "convex/values";
import type { FunctionReference } from "convex/server";
import { afterEach, beforeEach, expect, vi } from "vitest";
import schema from "../../convex/schema";
import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { modules } from "../_helpers/modules";
import { registerUser, withUser } from "../_helpers/auth";
import { seedMember } from "../_helpers/membership";

// WP59 — gedeelde opzet voor de tests van de pushberichten, met een nagebootste
// Expo Push Service. Spec: docs/work-packages/WP59-pushberichten.md
// §Spec-criticus aanvullingen (A2 functies, A3 telefoons, A4 grenzen, A5 wat er
// naar Expo gaat, A6 versturen en uitkomst, A7 foto, A9 tabellen).
//
// Alle namen, tokens, sleutels en bestandsnamen hier zijn verzonnen. De vorm
// van de antwoorden van Expo komt uit docs.expo.dev/push-notifications/
// sending-notifications (gelezen 2027-01-01).

export type T = ReturnType<typeof convexTest>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type R = Record<string, any>;
export type Client = ReturnType<typeof withUser>;

// --- omgeving -------------------------------------------------------------------

/** Maandag 4 januari 2027, 10:00 in Nederland. */
export const FIXED_NOW = Date.UTC(2027, 0, 4, 9, 0, 0);
export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

export const EXPO_KEY = "expo-geheim-niet-echt-0123456789";
export const SITE_URL = "https://proef-club-123.eu-west-1.convex.site";
export const WEBMASTER = "wm@x.com";
/** De omslag van de film in S3: verzonnen, en nergens terug te zien. */
export const FILM_COVER_KEY = "covers/proef omslag 2026.png";
export const FILM_VIDEO_KEY = "Proef film 2026.mp4";
export const TRAILER_COVER_KEY = "covers/proef trailer 2026.png";

const ENV: Record<string, string> = {
  EXPO_ACCESS_TOKEN: EXPO_KEY,
  CONVEX_SITE_URL: SITE_URL,
  CLUBALMANAC_STAGE: "prod",
  WEBMASTER_EMAILS: WEBMASTER,
  MAILJET_VERIFIED_SENDERS: "info@clubalmanac.com",
  MAILJET_API_KEY: "k",
  MAILJET_API_SECRET: "s",
  FILMS_S3_ACCESS_KEY_ID: "AKIATESTPUSH00000001",
  FILMS_S3_SECRET_ACCESS_KEY: "testgeheim/push+NIET-ECHT",
  FILMS_S3_REGION: "eu-central-1",
  FILMS_S3_BUCKET: "test-push-bucket",
};

export function newT(): T {
  return convexTest(schema, modules);
}

export function usePushEnv(): void {
  let before: Record<string, string | undefined> = {};
  beforeEach(() => {
    before = Object.fromEntries(Object.keys(ENV).map((n) => [n, process.env[n]]));
    Object.assign(process.env, ENV);
    vi.useFakeTimers();
    vi.setSystemTime(FIXED_NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
    for (const [n, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[n];
      else process.env[n] = value;
    }
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
}

// --- het contract (§A2) -----------------------------------------------------------

export type MessageId = GenericId<"pushMessages">;
export type Target =
  | { kind: "film"; id: Id<"films"> }
  | { kind: "album"; id: Id<"albums"> }
  | { kind: "event"; id: Id<"settlements"> }
  | { kind: "group" };
export type TestArgs = {
  groupId: Id<"groups">;
  title: string;
  body: string;
  target: Target;
  withPhoto: boolean;
};
export type SendArgs = TestArgs & { requestId: string };
export type Message = {
  _id: MessageId;
  title: string;
  body: string;
  target: { kind: Target["kind"]; id: string | null; name: string };
  photo: boolean;
  sentAt: number;
  status: "sending" | "checking" | "done";
  total: number;
  accepted: number;
  failed: number;
  unknown: number;
  problem: null | "NOT_CONFIGURED" | "NONE_ACCEPTED";
};

export const pushApi = (
  api as unknown as {
    push: {
      register: FunctionReference<"mutation", "public", { pushToken: string; sessionId: string }, string>;
      unregister: FunctionReference<"mutation", "public", { registrationId: string }, null>;
      hasOtherPhones: FunctionReference<"query", "public", { registrationId: string | null }, boolean>;
      stopOtherPhones: FunctionReference<"mutation", "public", { registrationId: string | null }, null>;
      reach: FunctionReference<"query", "public", { groupId: Id<"groups"> }, { members: number; reachable: number }>;
      send: FunctionReference<"mutation", "public", SendArgs, MessageId>;
      sendTest: FunctionReference<"mutation", "public", TestArgs, MessageId>;
      list: FunctionReference<"query", "public", { groupId: Id<"groups"> }, Message[]>;
      get: FunctionReference<"query", "public", { messageId: MessageId }, Message>;
    };
  }
).push;

/** Het uurlijkse vangnet (§A9): een mutation of een action, dat kiest B. */
export async function sweep(t: T): Promise<void> {
  const ref = (internal as unknown as { push: { sweep: FunctionReference<"mutation", "internal", Record<string, never>> } })
    .push.sweep;
  const load = (modules as Record<string, (() => Promise<unknown>) | undefined>)["../../convex/push.ts"];
  if (!load) throw new Error("convex/push.ts bestaat niet");
  const mod = (await load()) as { sweep: { isMutation?: boolean } };
  if (mod.sweep.isMutation) await t.mutation(ref, {});
  else await t.action(ref as unknown as FunctionReference<"action", "internal", Record<string, never>>, {});
}

// --- wereld -----------------------------------------------------------------------

export const as = {
  olga: (t: T) => withUser(t, "user_olga"),
  adam: (t: T) => withUser(t, "user_adam"),
  lea: (t: T) => withUser(t, "user_lea"),
  max: (t: T) => withUser(t, "user_max"),
  nora: (t: T) => withUser(t, "user_nora"),
  piet: (t: T) => withUser(t, "user_piet"),
  carol: (t: T) => withUser(t, "user_carol"),
  wm: (t: T) => withUser(t, "user_wm", WEBMASTER),
};
export type Who = keyof typeof as;

export type World = Awaited<ReturnType<typeof seedWorld>>;

/**
 * Groep "De Club": olga oprichter, adam admin, lea, max en nora lid. Groep
 * "Ander": piet oprichter, lea ook lid. carol en wm (webmaster) zijn nergens
 * lid. De Club heeft een film en een trailer met omslag, een film zonder, een
 * album en een afrekening; Ander heeft van elk één. Niemand heeft een telefoon.
 */
export async function seedWorld(t: T) {
  const users = {} as Record<Who, Id<"users">>;
  for (const who of Object.keys(as) as Who[]) {
    users[who] = await registerUser(t, `user_${who}`, who === "wm" ? WEBMASTER : `${who}@x.com`, `Naam ${who}`);
  }
  const now = Date.now();
  const ids = await t.run(async (ctx) => {
    const club = await ctx.db.insert("groups", { name: "De Club", createdBy: users.olga, createdAt: now });
    const other = await ctx.db.insert("groups", { name: "Ander", createdBy: users.piet, createdAt: now });
    const film = (groupId: Id<"groups">, kind: "film" | "trailer", title: string, order: number, coverKey?: string) =>
      ctx.db.insert("films", {
        groupId, kind, title, year: 2026, videoKey: FILM_VIDEO_KEY, order, ...(coverKey ? { coverKey } : {}),
      });
    const settlement = (groupId: Id<"groups">, name: string, key: string) =>
      ctx.db.insert("settlements", {
        groupId, key, name, period: "juni 2026", startDate: "2026-06-12", settledOn: null, publishedOn: "2026-06-20",
        lustrum: false, costPerPerson: null, parts: [], rows: [],
        totals: { costs: 0, club: 0, fromPot: 0, potBefore: null, potAfter: null, advanced: 0, balance: 0, open: 0 },
        receivedAt: now,
      });
    return {
      groups: { club, other },
      film: await film(club, "film", "Proeffilm", 0, FILM_COVER_KEY),
      trailer: await film(club, "trailer", "Proeftrailer", 1, TRAILER_COVER_KEY),
      bareFilm: await film(club, "film", "Film zonder omslag", 2),
      otherFilm: await film(other, "film", "Andere film", 3, FILM_COVER_KEY),
      album: await ctx.db.insert("albums", { groupId: club, name: "Zomer", createdBy: users.olga, createdAt: now }),
      otherAlbum: await ctx.db.insert("albums", { groupId: other, name: "Winter", createdBy: users.piet, createdAt: now }),
      event: await settlement(club, "Clubweekend", "1"),
      otherEvent: await settlement(other, "Ander weekend", "2"),
    };
  });
  const { club, other } = ids.groups;
  await seedMember(t, { groupId: club, userId: users.olga, role: "admin" });
  await seedMember(t, { groupId: club, userId: users.adam, role: "admin" });
  for (const who of ["lea", "max", "nora"] as const) await seedMember(t, { groupId: club, userId: users[who] });
  await seedMember(t, { groupId: other, userId: users.piet, role: "admin" });
  await seedMember(t, { groupId: other, userId: users.lea });
  return { users, ...ids };
}

/** Een geldig token voor een verzonnen telefoon. */
export const phone = (name: string) => `ExponentPushToken[${`${name}AAAAAAAAAAAAAAAAAAAAAA`.slice(0, 22)}]`;

/** De standaardsessie van een lid in deze tests. */
export const sessionOf = (who: string) => `sess_${who}_1`;

export async function register(t: T, who: Who, pushToken: string, sessionId = sessionOf(who)): Promise<string> {
  return await as[who](t).mutation(pushApi.register, { pushToken, sessionId });
}

/** De telefoons van de standaardopzet: olga, adam, max één; lea twee; nora geen. */
export const P = {
  olga: phone("olga"),
  adam: phone("adam"),
  lea: phone("lea"),
  lea2: phone("leatwee"),
  max: phone("max"),
} as const;

export async function seedPhones(t: T): Promise<Record<keyof typeof P, string>> {
  return {
    olga: await register(t, "olga", P.olga),
    adam: await register(t, "adam", P.adam),
    lea: await register(t, "lea", P.lea),
    lea2: await register(t, "lea", P.lea2, "sess_lea_2"),
    max: await register(t, "max", P.max),
  };
}

/** Wie een gewoon bericht krijgt met de standaardtelefoons. */
export const ALL_OTHERS = [P.adam, P.lea, P.lea2, P.max].sort();

export const TITLE = "Nieuwe clubfilm";
export const BODY = "De film van afgelopen zomer staat klaar.";

let requestCounter = 0;
export function testArgs(w: World, over: Partial<TestArgs> = {}): TestArgs {
  return { groupId: w.groups.club, title: TITLE, body: BODY, target: { kind: "group" }, withPhoto: false, ...over };
}
export function sendArgs(w: World, over: Partial<SendArgs> = {}): SendArgs {
  return { ...testArgs(w, over), requestId: over.requestId ?? `verzoek-${++requestCounter}` };
}

export const send = (t: T, w: World, over: Partial<SendArgs> = {}) => as.olga(t).mutation(pushApi.send, sendArgs(w, over));
export const getMessage = (t: T, messageId: MessageId) => as.olga(t).query(pushApi.get, { messageId });
export const counts = (m: Message) => ({ total: m.total, accepted: m.accepted, failed: m.failed, unknown: m.unknown });

// --- rijen ------------------------------------------------------------------------

export type PushTable = "pushDevices" | "pushMessages" | "pushDeliveries";

export async function rowsOf(t: T, table: PushTable): Promise<R[]> {
  return await t.run(async (ctx) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (await (ctx.db as any).query(table).collect()) as R[];
  });
}

export async function storageCount(t: T): Promise<number> {
  return await t.run(async (ctx) => (await ctx.db.system.query("_storage").collect()).length);
}

// --- uitkomsten -------------------------------------------------------------------

export async function codeOf(p: Promise<unknown>): Promise<unknown> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ConvexError) return (e.data as { code?: unknown }).code;
    return `geen ConvexError: ${e instanceof Error ? e.message : String(e)}`;
  }
  return "geen fout";
}

export async function expectCode(p: Promise<unknown>, code: string): Promise<void> {
  expect(await codeOf(p)).toBe(code);
}

// --- de nagebootste buitenwereld ------------------------------------------------------

/** Wat Expo met een bericht aan dit token doet. */
export type SendBehaviour =
  | "ok"
  | "network" // de verbinding breekt: onbekend of het bericht is aangenomen
  | "hang" // geen antwoord tot de server het opgeeft
  | "crash" // de server stopt midden in het verzoek: de functie komt nooit verder
  | "garbage" // 200 met iets dat geen JSON is
  | "no-id" // ticket ok zonder id
  | { ticket: string } // ticket met fout
  | { http: number; code?: string }; // het hele verzoek geweigerd
export type ReceiptBehaviour = "ok" | "missing" | { error: string };

export type PushMessage = R & { to: string };

function urlOf(input: RequestInfo | URL): string {
  return typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

/** Wacht tot de server het verzoek zelf afbreekt. */
function untilAborted(signal: AbortSignal | null | undefined): Promise<never> {
  return new Promise((_, reject) => {
    const stop = () => reject(new DOMException("The operation was aborted.", "AbortError"));
    if (signal?.aborted) stop();
    else signal?.addEventListener("abort", stop);
  });
}

export class Net {
  /** Elk bericht dat bij Expo aankwam, ook als het antwoord verloren ging. */
  sends: PushMessage[] = [];
  /** Elk verzoek aan Expo (versturen en ontvangstbewijzen), met de tijd. */
  expo: Array<{ path: "send" | "getReceipts"; auth: string | null; at: number; count: number }> = [];
  mails: R[] = [];
  s3: string[] = [];
  /** Verzoeken die nu hangen: dan moet de klok lopen. */
  hanging = 0;

  /** Per token: de antwoorden op rij; het laatste blijft gelden. */
  private plan = new Map<string, SendBehaviour[]>();
  private receiptPlan = new Map<string, ReceiptBehaviour>();
  /** Statuscodes voor de eerstvolgende aanroepen van getReceipts. */
  receiptsHttp: number[] = [];
  /** Tokens van een ander Expo-project. */
  foreign = new Set<string>();
  /** Loopt vlak voordat Expo een bericht verwerkt. */
  beforeSend: ((m: PushMessage) => Promise<void>) | null = null;

  /** De omslag in S3. */
  s3Reply: "hang" | "crash" | { status: number; bytes?: Uint8Array } = { status: 404 };
  beforeS3: (() => Promise<void>) | null = null;

  private tickets = new Map<string, string>();

  constructor() {
    vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => this.handle(input, init));
  }

  on(token: string, ...behaviour: SendBehaviour[]): this {
    this.plan.set(token, behaviour);
    return this;
  }
  receipt(token: string, behaviour: ReceiptBehaviour): this {
    this.receiptPlan.set(token, behaviour);
    return this;
  }
  /** De tokens waar een bericht heen ging, gesorteerd, met herhalingen. */
  get sentTo(): string[] {
    return this.sends.map((m) => m.to).sort();
  }
  requests(path: "send" | "getReceipts") {
    return this.expo.filter((r) => r.path === path);
  }

  private async handle(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const url = new URL(urlOf(input));
    if (url.hostname === "exp.host" && url.pathname.endsWith("/push/send")) return await this.expoSend(init);
    if (url.hostname === "exp.host" && url.pathname.endsWith("/push/getReceipts")) return this.expoReceipts(init);
    if (url.hostname.includes("mailjet")) {
      const body = JSON.parse(String(init?.body)) as { Messages: R[] };
      this.mails.push(...body.Messages);
      return json({ Messages: [{ Status: "success" }] });
    }
    if (url.hostname.endsWith("amazonaws.com")) {
      this.s3.push(url.href);
      await this.beforeS3?.();
      if (this.s3Reply === "hang") {
        this.hanging++;
        return await untilAborted(init?.signal).finally(() => this.hanging--);
      }
      if (this.s3Reply === "crash") return await new Promise<never>(() => {});
      const { status, bytes } = this.s3Reply;
      return new Response((bytes ?? new Uint8Array()) as BodyInit, { status });
    }
    if (url.hostname === "api.clerk.com") return json({ deleted: true });
    throw new Error(`onverwachte fetch naar ${url.hostname}`);
  }

  private note(path: "send" | "getReceipts", init: RequestInit | undefined, count: number): void {
    this.expo.push({ path, auth: new Headers(init?.headers).get("Authorization"), at: Date.now(), count });
  }

  private async expoSend(init?: RequestInit): Promise<Response> {
    const raw = JSON.parse(String(init?.body)) as PushMessage | PushMessage[];
    const messages = Array.isArray(raw) ? raw : [raw];
    this.note("send", init, messages.length);
    this.sends.push(...messages);

    // Zoals Expo: tokens van twee projecten in één verzoek → alles geweigerd.
    const foreign = messages.filter((m) => this.foreign.has(m.to));
    if (foreign.length > 0) {
      const code = foreign.length < messages.length ? "PUSH_TOO_MANY_EXPERIENCE_IDS" : "VALIDATION_ERROR";
      return json({ errors: [{ code, message: `${foreign[0]!.to} hoort niet bij dit project` }] }, 400);
    }

    const tickets: R[] = [];
    for (const m of messages) {
      await this.beforeSend?.(m);
      const queue = this.plan.get(m.to) ?? ["ok"];
      const how = queue.length > 1 ? queue.shift()! : queue[0]!;
      if (how === "network") throw new TypeError("fetch failed");
      if (how === "hang") {
        this.hanging++;
        await untilAborted(init?.signal).finally(() => this.hanging--);
      }
      if (how === "crash") await new Promise<never>(() => {});
      if (how === "garbage") return new Response("<html>storing</html>", { status: 200 });
      if (typeof how === "object" && "http" in how) {
        return json({ errors: [{ code: how.code ?? "FOUT", message: `geweigerd voor ${m.to}` }] }, how.http);
      }
      if (how === "no-id") tickets.push({ status: "ok" });
      else if (typeof how === "object") {
        // Zo schrijft Expo het: het token staat in de tekst (§A1.3).
        tickets.push({
          status: "error",
          message: `"${m.to}" is not a registered push notification recipient`,
          details: { error: how.ticket, expoPushToken: m.to },
        });
      } else {
        const id = `ticket-${crypto.randomUUID()}`;
        this.tickets.set(id, m.to);
        tickets.push({ status: "ok", id });
      }
    }
    return json({ data: Array.isArray(raw) ? tickets : tickets[0] });
  }

  private expoReceipts(init?: RequestInit): Response {
    const { ids } = JSON.parse(String(init?.body)) as { ids: string[] };
    this.note("getReceipts", init, ids.length);
    const status = this.receiptsHttp.shift();
    if (status !== undefined && status !== 200) return json({ errors: [{ code: "FOUT", message: "storing" }] }, status);
    const data: R = {};
    for (const id of ids) {
      const token = this.tickets.get(id);
      const how = token === undefined ? "missing" : (this.receiptPlan.get(token) ?? "ok");
      if (how === "missing") continue;
      data[id] =
        how === "ok"
          ? { status: "ok" }
          : {
              status: "error",
              message: `"${token}" gaf een fout`,
              details: { error: how.error, expoPushToken: token },
            };
    }
    return json({ data });
  }
}

// --- de klok ------------------------------------------------------------------------

// Vóór de nep-timers: echte tijd, voor werk dat echt tijd kost (sharp).
const realSetTimeout = globalThis.setTimeout;
const tick = (ms = 0) => new Promise<void>((r) => realSetTimeout(r, ms));

/**
 * Wacht tot de lopende geplande functies klaar zijn. De klok staat stil zolang
 * ze vanzelf opschieten, en loopt als een verzoek hangt (time-out).
 */
async function settle(t: T, net?: Net): Promise<void> {
  await tick();
  let done = false;
  const all = t.finishInProgressScheduledFunctions().then(() => {
    done = true;
  });
  for (let i = 0; !done; i++) {
    // Na twee seconden echte tijd wacht een functie op de klok zelf.
    if ((net && net.hanging > 0) || i > 2000) vi.advanceTimersByTime(1000);
    await tick(i < 50 ? 0 : 1);
  }
  await all;
}

/** Laat `ms` voorbijgaan; elke geplande functie loopt op zijn eigen moment. */
export async function runFor(t: T, ms: number, net?: Net): Promise<void> {
  const end = Date.now() + ms;
  for (let guard = 0; guard < 2000; guard++) {
    await settle(t, net);
    const next = await t.run(async (ctx) => {
      const jobs = await ctx.db.system.query("_scheduled_functions").collect();
      const pending = jobs.filter((j) => j.state.kind === "pending").map((j) => j.scheduledTime);
      return pending.length === 0 ? null : Math.min(...pending);
    });
    if (next === null || next > end) {
      vi.advanceTimersByTime(Math.max(0, end - Date.now()));
      await settle(t, net);
      return;
    }
    vi.advanceTimersByTime(Math.max(0, next - Date.now()) + 1);
  }
  throw new Error("runFor: er blijven functies gepland worden");
}

/** De tickets zijn binnen, de ontvangstbewijzen nog niet. */
export const runSending = (t: T, net?: Net) => runFor(t, MINUTE, net);

/** Lang genoeg voor elke uitkomst (§A6: uiterlijk 26 uur), met het vangnet elk uur. */
export async function runToEnd(t: T, net?: Net): Promise<void> {
  for (let h = 0; h < 26; h++) {
    await runFor(t, HOUR, net);
    await sweep(t);
  }
  await settle(t, net);
}

/**
 * Zoals `runToEnd`, maar zonder te wachten op een functie die nooit meer
 * verder komt (gedrag `crash`).
 */
export async function runToEndAfterCrash(t: T, net: Net): Promise<void> {
  for (let i = 0; i < 2000 && net.sends.length === 0; i++) {
    vi.advanceTimersByTime(1);
    await tick();
  }
  expect(net.sends.length, "er ging nooit een verzoek uit").toBeGreaterThan(0);
  for (let h = 0; h < 26; h++) {
    vi.advanceTimersByTime(HOUR);
    for (let i = 0; i < 20; i++) await tick();
    await sweep(t);
  }
  for (let i = 0; i < 20; i++) await tick();
}

/** Laat `ms` voorbijgaan zonder te wachten op een functie die nooit meer verder komt. */
export async function passTime(ms: number): Promise<void> {
  const step = 5000;
  for (let left = ms; left > 0; left -= step) {
    for (let i = 0; i < 10; i++) await tick();
    vi.advanceTimersByTime(Math.min(step, left));
  }
  for (let i = 0; i < 50; i++) await tick();
}

/** De server valt uit: alles wat gepland staat, loopt nooit meer. */
export async function loseScheduled(t: T): Promise<void> {
  await t.run(async (ctx) => {
    for (const job of await ctx.db.system.query("_scheduled_functions").collect()) {
      if (job.state.kind === "pending") await ctx.scheduler.cancel(job._id);
    }
  });
}
