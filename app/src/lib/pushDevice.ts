import type { SecureBackend } from "../auth/clerkStorage";
import { parseJson, PUSH_KEYS, readRegistration, type Registration } from "./pushStore";

// WP60 §A4: deze telefoon aanmelden en afmelden voor meldingen. Puur: de
// opslag, de backend en het toestel komen als argument binnen (data/push.ts).
//
// - `enter`, `turnOn`, `fresh` en `flush` lopen na elkaar. `signOut` en
//   `turnOff` wachten daar niet op: ze verhogen `epoch`, en wat nog liep geldt
//   dan niet meer. Komt er daarna toch een aanmeld-id terug, dan meldt de app
//   dat meteen af.
// - Een aanmeld-id staat altijd eerst op de afmeldlijst (op het toestel) en
//   gaat er pas af als de backend antwoordde.
// - Fouten blijven binnen: hun tekst kan het push-token bevatten.

export type PushPermission = "granted" | "ask" | "blocked";
export type PushOutcome = "on" | "off" | "refused" | "blocked" | "failed";
export type PushState = { ready: boolean; on: boolean; permission: PushPermission; registrationId: string | null };
export type PushSession = { userId: string; sessionId: string };
export type FreshRegistration = { ok: true; registrationId: string | null } | { ok: false };

export type PushDevice = {
  enter(s: PushSession): Promise<void>;
  flush(): Promise<void>;
  turnOn(): Promise<PushOutcome>;
  turnOff(): Promise<PushOutcome>;
  signOut(deletedUserId?: string): Promise<void>;
  asked(): Promise<boolean>;
  markAsked(): Promise<boolean>;
  fresh(): Promise<FreshRegistration>;
  state(): PushState;
  subscribe(l: () => void): () => void;
  /** Hetzelfde als `subscribe`; die naam is in de app van Convex (liveQueryAccess.test.ts). */
  onChange(l: () => void): () => void;
};

export const SERVER_WAIT_MS = 10_000;
export const SIGN_OUT_WAIT_MS = 5_000;
const RETRY_MS = 15_000;
const MAX_RETRIES = 5;
// Ruim binnen de 2048 bytes van de opslag.
const MAX_UNREGISTER = 30;

/** Kan deze build meldingen krijgen? Android alleen met Firebase, het web niet. */
export function pushAvailable(o: { platform: string; firebase: boolean }): boolean {
  return o.platform === "ios" || (o.platform === "android" && o.firebase);
}

export const TIMED_OUT = Symbol("te laat");

/** De uitkomst van `work`, of TIMED_OUT na `ms`. Een fout blijft een fout. */
export function within<T>(work: Promise<T>, ms: number): Promise<T | typeof TIMED_OUT> {
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<typeof TIMED_OUT>((resolve) => {
    timer = setTimeout(() => resolve(TIMED_OUT), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/** Alleen of het op tijd lukte. */
async function succeeds(work: () => Promise<unknown>, ms: number): Promise<boolean> {
  try {
    return (await within(work(), ms)) !== TIMED_OUT;
  } catch {
    return false;
  }
}

export function createPushDevice(deps: {
  store: SecureBackend;
  server: {
    register(pushToken: string, sessionId: string): Promise<string>;
    unregister(registrationId: string): Promise<unknown>;
  };
  phone: {
    permission(): Promise<PushPermission>;
    ask(): Promise<PushPermission>;
    token(): Promise<string>;
    stop(): Promise<void>;
  };
}): PushDevice {
  const { store, server, phone } = deps;

  let session: PushSession | null = null;
  // Tussen uitloggen hier en uitloggen bij Clerk is de sessie er nog even: die
  // meldt deze telefoon niet opnieuw aan.
  let signedOut: string | null = null;
  let registration: Registration | null = null;
  let toUnregister: string[] = [];
  let permission: PushPermission = "ask";
  let ready = false;
  // Verhoogd door uitloggen en uitzetten: een eerdere aanmelding geldt dan niet.
  let epoch = 0;
  // Van twee aanmeldingen telt het antwoord op de laatste.
  let attempts = 0;
  let adopted = 0;
  // Het systeem gaf geen token, of pas na de grens: dan vanzelf opnieuw, ook als
  // de app in beeld blijft. Geteld per keer inloggen of aanzetten.
  let misses = 0;
  let retry: ReturnType<typeof setTimeout> | undefined;
  // Uitgezet zonder dat het te bewaren was: geldt zolang de app draait.
  const unsavedOff = new Set<string>();
  // Uitgelogd terwijl de opslag niet te lezen was: de bewaarde aanmelding moet
  // weg zodra dat wel kan. En of dat ook op het toestel staat.
  let signedOutUnread = false;
  let markOnDisk = false;

  const listeners = new Set<() => void>();
  let snapshot: PushState = { ready, on: false, permission, registrationId: null };
  function changed() {
    const mine = registration && registration.userId === session?.userId ? registration.registrationId : null;
    const next: PushState = { ready, on: mine !== null && permission === "granted", permission, registrationId: mine };
    if (
      next.ready === snapshot.ready &&
      next.on === snapshot.on &&
      next.permission === snapshot.permission &&
      next.registrationId === snapshot.registrationId
    ) {
      return;
    }
    snapshot = next;
    for (const l of [...listeners]) l();
  }

  let queue: Promise<unknown> = Promise.resolve();
  function serial<T>(op: () => Promise<T>): Promise<T> {
    const next = queue.then(op, op);
    queue = next.catch(() => {});
    return next;
  }

  // --- Opslag ---

  // Eén keer per start; mislukt het lezen, dan een volgende keer opnieuw.
  let loading: Promise<void> | null = null;
  function load(): Promise<void> {
    loading ??= (async () => {
      const list = parseJson(await store.getItem(PUSH_KEYS.unregister));
      let stored = await readRegistration(store);
      if ((await store.getItem(PUSH_KEYS.signedOut)) !== null) signedOutUnread = markOnDisk = true;
      const ids = Array.isArray(list) ? list.filter((id): id is string => typeof id === "string") : [];
      toUnregister = [...new Set([...ids, ...toUnregister])];
      if (signedOutUnread) {
        if (stored) {
          await mustUnregister(stored.registrationId);
          await saved(() => store.deleteItem(PUSH_KEYS.registration));
          stored = null;
        }
        signedOutUnread = false;
        await clearMark();
      }
      // Stopte de app tijdens een afmelding, dan staat het id nog op beide plekken.
      if (registration === null && stored && !toUnregister.includes(stored.registrationId)) registration = stored;
    })().catch((error: unknown) => {
      loading = null;
      throw error;
    });
    return loading;
  }

  async function saved(write: () => Promise<void>): Promise<boolean> {
    try {
      await write();
      return true;
    } catch {
      return false;
    }
  }

  const saveList = () =>
    saved(() =>
      toUnregister.length === 0
        ? store.deleteItem(PUSH_KEYS.unregister)
        : store.setItem(PUSH_KEYS.unregister, JSON.stringify(toUnregister.slice(-MAX_UNREGISTER))),
    );

  /** Blijft hij staan, dan ruimt een volgende start een nieuwe aanmelding op. */
  async function clearMark(): Promise<boolean> {
    if (markOnDisk && (await saved(() => store.deleteItem(PUSH_KEYS.signedOut)))) markOnDisk = false;
    return !markOnDisk;
  }

  async function choice(): Promise<"aan" | "uit" | null> {
    if (!session) return null;
    if (unsavedOff.has(session.userId)) return "uit";
    const raw = await store.getItem(PUSH_KEYS.choice(session.userId));
    return raw === "aan" || raw === "uit" ? raw : null;
  }

  async function saveChoice(value: "aan" | "uit"): Promise<boolean> {
    const userId = session?.userId;
    return userId !== undefined && (await saved(() => store.setItem(PUSH_KEYS.choice(userId), value)));
  }

  async function saveOff(): Promise<void> {
    for (const userId of [...unsavedOff]) {
      if (await saved(() => store.setItem(PUSH_KEYS.choice(userId), "uit"))) unsavedOff.delete(userId);
    }
  }

  // --- Afmelden ---

  async function mustUnregister(id: string): Promise<void> {
    if (!toUnregister.includes(id)) toUnregister = [...toUnregister, id];
    await saveList();
  }

  // De aanmelding van dit toestel naar de afmeldlijst.
  async function dropRegistration(): Promise<void> {
    const old = registration;
    if (!old) return;
    registration = null;
    changed();
    await mustUnregister(old.registrationId);
    await saved(() => store.deleteItem(PUSH_KEYS.registration));
  }

  const running = new Map<string, Promise<boolean>>();
  function unregisterOnce(id: string): Promise<boolean> {
    const busy = running.get(id);
    if (busy) return busy;
    const work = succeeds(() => server.unregister(id), SERVER_WAIT_MS).finally(() => running.delete(id));
    running.set(id, work);
    return work;
  }

  /** Waar als er niets meer af te melden is. */
  async function emptyList(): Promise<boolean> {
    const ids = [...toUnregister];
    if (ids.length === 0) return true;
    const done = await Promise.all(ids.map(unregisterOnce));
    toUnregister = toUnregister.filter((id) => {
      const i = ids.indexOf(id);
      return i === -1 || !done[i];
    });
    await saveList();
    return toUnregister.length === 0;
  }

  const stopPhone = () => succeeds(() => phone.stop(), SERVER_WAIT_MS);

  // --- Aanmelden ---

  async function register(mine: number): Promise<boolean> {
    if (!session || mine !== epoch) return false;
    const { userId, sessionId } = session;
    const attempt = ++attempts;
    const current = () => mine === epoch && session?.userId === userId;
    if (!(await clearMark())) return false;

    const asked = phone.token();
    let late = false;
    const again = (ms: number) => {
      if (!current() || ++misses > MAX_RETRIES) return;
      clearTimeout(retry);
      retry = setTimeout(() => {
        if (session && current() && attempt > adopted) void enter(session);
      }, ms);
    };
    asked.then(
      () => late && again(0),
      () => again(RETRY_MS),
    );
    const pushToken = await within(asked, SERVER_WAIT_MS);
    late = pushToken === TIMED_OUT;
    if (pushToken === TIMED_OUT || !current()) return false;

    // Ook een antwoord na de grens telt nog: Convex verstuurt hem alsnog.
    const answer = server.register(pushToken, sessionId).then(async (id) => {
      if (registration?.registrationId === id) return true;
      if (!current() || attempt < adopted) {
        await mustUnregister(id);
        void flush();
        return false;
      }
      adopted = attempt;
      misses = 0;
      const old = registration;
      registration = { userId, registrationId: id };
      toUnregister = toUnregister.filter((x) => x !== id);
      if (old) toUnregister.push(old.registrationId);
      await saveList();
      // Niet te onthouden betekent later niet af te melden: dan liever niet aan.
      if (!(await saved(() => store.setItem(PUSH_KEYS.registration, JSON.stringify(registration ?? null))))) {
        if (registration?.registrationId === id) await dropRegistration();
        void flush();
        return false;
      }
      // Intussen uitgezet of uitgelogd: dan staat hij op de afmeldlijst.
      if (registration?.registrationId !== id) {
        await saved(() => store.deleteItem(PUSH_KEYS.registration));
        return false;
      }
      changed();
      if (toUnregister.length > 0) void flush();
      return true;
    });
    const result = await within(answer, SERVER_WAIT_MS);
    return result === true;
  }

  const registered = (mine: number) => register(mine).catch(() => false);

  // --- De stappen van de app ---

  function enter(s: PushSession): Promise<void> {
    if (s.sessionId === signedOut) return Promise.resolve();
    if (session?.userId !== s.userId) ready = false;
    if (session?.sessionId !== s.sessionId) misses = 0;
    session = { ...s };
    changed();
    const mine = epoch;
    return serial(async () => {
      const current = () => mine === epoch && session?.userId === s.userId;
      try {
        if (!current()) return;
        await saveOff();
        await load();
        permission = await phone.permission();
        if (registration && registration.userId !== s.userId) {
          await dropRegistration();
          await stopPhone();
        }
        const wanted = (await choice()) === "aan";
        if (!wanted || permission !== "granted") await dropRegistration();
        const clean = await emptyList();
        if (clean && wanted && permission === "granted" && current()) await registered(mine);
      } catch {
        // Opslag of systeem antwoordt niet: de volgende keer opnieuw.
      } finally {
        if (current()) {
          ready = true;
          changed();
        }
      }
    });
  }

  function flush(): Promise<void> {
    return serial(async () => {
      try {
        await load();
        await emptyList();
      } catch {
        // De volgende keer opnieuw.
      }
    });
  }

  function turnOn(): Promise<PushOutcome> {
    const mine = epoch;
    return serial(async () => {
      try {
        if (mine !== epoch) return "off";
        if (!session) return "failed";
        await load();
        const { userId } = session;
        if (!(await saveChoice("aan"))) return "failed";
        if (mine !== epoch) return "off";
        unsavedOff.delete(userId);
        permission = await phone.permission();
        if (permission === "blocked") return "blocked";
        if (permission === "ask") {
          permission = await phone.ask();
          if (permission !== "granted") return "refused";
        }
        if (mine !== epoch) return "off";
        if (!(await emptyList())) return "failed";
        misses = 0;
        if (await registered(mine)) return "on";
        return mine === epoch ? "failed" : "off";
      } catch {
        return "failed";
      } finally {
        changed();
      }
    });
  }

  async function turnOff(): Promise<PushOutcome> {
    epoch++;
    const userId = session?.userId;
    // Meteen, zodat wat intussen loopt het ook ziet.
    if (userId) unsavedOff.add(userId);
    const kept = await saveChoice("uit");
    if (userId && kept) unsavedOff.delete(userId);
    await load().catch(() => {});
    await dropRegistration();
    await Promise.all([stopPhone(), emptyList()]);
    return kept ? "off" : "failed";
  }

  async function signOut(deletedUserId?: string): Promise<void> {
    epoch++;
    signedOut = session?.sessionId ?? signedOut;
    session = null;
    ready = false;
    changed();
    const work = (async () => {
      await load().catch(async () => {
        signedOutUnread = true;
        if (await saved(() => store.setItem(PUSH_KEYS.signedOut, "1"))) markOnDisk = true;
      });
      await dropRegistration();
      if (deletedUserId) unsavedOff.delete(deletedUserId);
      if (deletedUserId) await saved(() => store.deleteItem(PUSH_KEYS.choice(deletedUserId)));
      await Promise.all([stopPhone(), emptyList()]);
    })();
    await succeeds(() => work, SIGN_OUT_WAIT_MS);
  }

  function fresh(): Promise<FreshRegistration> {
    const mine = epoch;
    return serial(async () => {
      try {
        if (!session) return { ok: false };
        await load();
        permission = await phone.permission();
        changed();
        if ((await choice()) !== "aan" || permission !== "granted") return { ok: true, registrationId: null };
        if (!(await emptyList()) || !(await registered(mine)) || !registration) return { ok: false };
        return { ok: true, registrationId: registration.registrationId };
      } catch {
        return { ok: false };
      }
    });
  }

  const subscribe = (l: () => void) => {
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  };

  return {
    enter,
    flush,
    turnOn,
    turnOff,
    signOut,
    fresh,
    // Niet te lezen telt als gevraagd: de pop-up komt dan niet.
    asked: async () => choice().then((c) => c !== null, () => true),
    markAsked: async () => {
      try {
        return (await choice()) !== null || (await saveChoice("uit"));
      } catch {
        return false;
      }
    },
    state: () => snapshot,
    subscribe,
    onChange: subscribe,
  };
}
