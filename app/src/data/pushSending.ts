import { uuid } from "expo";
import { useEffect, useSyncExternalStore } from "react";
import { secureBackend as store } from "../auth/deviceClerkStorage";
import { pushRefusal, type PushTarget } from "../lib/pushMessage";
import {
  attemptFromStore,
  attemptToStore,
  sendStep,
  SLOW_MS,
  START,
  type Attempt,
  type SendEvent,
  type SendState,
} from "../lib/pushSend";
import { parseJson, PUSH_KEYS } from "../lib/pushStore";

// WP60 §A7: het concept en de verzending per groep. Buiten het scherm, zodat
// een laat antwoord nog telt als de oprichter intussen ergens anders is.

export type Draft = { title: string; body: string; target: PushTarget; withPhoto: boolean };
export type Sending = {
  draft: Draft;
  send: SendState;
  /** Een poging van vóór de start van de app is gelezen. */
  loaded: boolean;
};

const NEW_DRAFT: Draft = { title: "", body: "", target: { kind: "group" }, withPhoto: true };
const NEW: Sending = { draft: NEW_DRAFT, send: START, loaded: false };

// Per account en groep.
let sendings = new Map<string, Sending>();
const listeners = new Set<() => void>();

const keyOf = (userId: string, groupId: string) => PUSH_KEYS.attempt(userId, groupId);
const get = (key: string) => sendings.get(key) ?? NEW;
function set(key: string, next: Partial<Sending>): void {
  sendings = new Map(sendings).set(key, { ...get(key), ...next });
  for (const l of [...listeners]) l();
}

// --- De bewaarde poging ---

// Uitloggen wist alles; wat daarna nog binnenkomt, telt niet.
let era = 0;
let writing: Promise<unknown> = Promise.resolve();
function write(work: () => Promise<unknown>): Promise<void> {
  const next = writing.then(work).then(
    () => {},
    () => {},
  );
  writing = next;
  return next;
}

async function savedKeys(): Promise<string[]> {
  const value = parseJson(await store.getItem(PUSH_KEYS.attempts));
  return Array.isArray(value) ? value.filter((k): k is string => typeof k === "string") : [];
}

function saveAttempt(key: string, attempt: Attempt): Promise<void> {
  const mine = era;
  return write(async () => {
    if (mine !== era) return;
    const keys = await savedKeys();
    // Eerst de sleutel onthouden: uitloggen moet de poging kunnen vinden.
    if (!keys.includes(key)) await store.setItem(PUSH_KEYS.attempts, JSON.stringify([...keys, key]));
    await store.setItem(key, attemptToStore(attempt));
  });
}

function dropAttempt(key: string): Promise<void> {
  return write(async () => {
    await store.deleteItem(key);
    const keys = (await savedKeys()).filter((k) => k !== key);
    if (keys.length > 0) await store.setItem(PUSH_KEYS.attempts, JSON.stringify(keys));
    else await store.deleteItem(PUSH_KEYS.attempts);
  });
}

/** Uitloggen: geen concept, geen poging. */
export function forgetSendings(): Promise<void> {
  era++;
  sendings = new Map();
  for (const l of [...listeners]) l();
  return write(async () => {
    for (const key of await savedKeys()) await store.deleteItem(key);
    await store.deleteItem(PUSH_KEYS.attempts);
  });
}

async function load(key: string): Promise<void> {
  const mine = era;
  const send = attemptFromStore(await store.getItem(key).catch(() => null));
  if (mine !== era || get(key).loaded) return;
  set(key, { loaded: true, ...(send.step === "unknown" ? { send, draft: draftOf(send.attempt) } : {}) });
}

const draftOf = ({ title, body, target, withPhoto }: Attempt): Draft => ({ title, body, target, withPhoto });

// --- Voor het scherm ---

export type SendCall = (attempt: Attempt) => Promise<string>;

export type SendingActions = {
  edit(change: Partial<Draft>): void;
  step(event: SendEvent): SendState;
  /** Een nieuwe poging met wat er nu staat. */
  attempt(withPhoto: boolean): Attempt;
  /** Verstuurt de poging van de stap `sending`. */
  run(call: SendCall): Promise<void>;
};

export function useSending(userId: string, groupId: string): Sending & SendingActions {
  const key = keyOf(userId, groupId);
  const sending = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
    () => get(key),
  );
  useEffect(() => {
    if (!sending.loaded) void load(key);
  }, [key, sending.loaded]);

  const step = (event: SendEvent): SendState => {
    const before = get(key).send;
    const after = sendStep(before, event);
    if (after === before) return after;
    // Verstuurd: een leeg formulier.
    set(key, { send: after, ...(after.step === "sent" ? { draft: NEW_DRAFT } : {}) });
    return after;
  };

  return {
    ...sending,
    step,
    edit: (change) => {
      const now = get(key);
      // Onderweg of onbekend: de velden staan vast.
      if (now.send.step !== "editing") return;
      // Een nieuwe tekst: de vorige weigering geldt niet meer.
      const send = now.send.refusal ? { ...now.send, refusal: null } : now.send;
      set(key, { draft: { ...now.draft, ...change }, send });
    },
    attempt: (withPhoto) => ({ ...get(key).draft, withPhoto, requestId: uuid.v4() }),
    run: async (call) => {
      const { send } = get(key);
      if (send.step !== "sending") return;
      const { attempt } = send;
      const { requestId } = attempt;
      const mine = era;
      const report = (event: SendEvent) => {
        if (mine !== era) return;
        const before = get(key).send;
        if (step(event) !== before && event.type !== "failed") void dropAttempt(key);
      };
      const slow = setTimeout(() => {
        const now = get(key).send;
        if (mine === era && now.step === "sending" && now.attempt.requestId === requestId) step({ type: "slow" });
      }, SLOW_MS);
      try {
        await saveAttempt(key, attempt);
        if (mine !== era) return;
        report({ type: "answered", requestId, messageId: await call(attempt) });
      } catch (error) {
        const text = pushRefusal(error, "send");
        report(text === null ? { type: "failed", requestId } : { type: "refused", requestId, text });
      } finally {
        clearTimeout(slow);
      }
    },
  };
}
