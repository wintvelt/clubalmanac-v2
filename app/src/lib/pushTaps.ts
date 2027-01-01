import type { SecureBackend } from "../auth/clerkStorage";
import { isRecord, parseJson, PUSH_KEYS } from "./pushStore";
import { tapDecision, tapFrom, tapFromStore, tapToStore, type Tap } from "./pushTap";
import type { GateState } from "./startupState";

// WP60 §A6, invariant 6: welke tik er wacht, welke klaar zijn, en wanneer er één
// opent. Android kan een oude tik na een herstart nog eens geven; daarom blijven
// de laatste twintig bekend. Dat staat op het toestel vóór de wachtende tik weggaat.

export const TAPS_KEPT = 20;
// Een waarde in de opslag mag 2048 bytes zijn: vijf tikken per stuk.
const PER_PART = 5;
const PARTS = Array.from({ length: TAPS_KEPT / PER_PART }, (_, i) => i);

type Response = Parameters<typeof tapFrom>[0];
/** `n` telt door; een nieuwe tik komt op de plek van de oudste. */
type Done = { n: number; key: string };
const partOf = ({ n }: Done) => Math.floor((n % TAPS_KEPT) / PER_PART);

function doneFromStore(raw: string | null): Done[] {
  const value = parseJson(raw);
  if (!Array.isArray(value)) return [];
  return value.flatMap((d: unknown) =>
    isRecord(d) && Number.isSafeInteger(d.n) && typeof d.key === "string" ? [{ n: d.n as number, key: d.key }] : [],
  );
}

export type Taps = {
  receive(response: Response): Promise<void>;
  /** Geopend of vervallen. */
  finish(tap: Tap): Promise<void>;
  /** Uitloggen. */
  forget(): Promise<void>;
  /** Bij de start en bij terugkomst in beeld: haalt ook in wat eerder niet te bewaren was. */
  loaded(): Promise<void>;
  current(): Tap | null;
  onChange(l: () => void): () => void;
};

export function createTaps(deps: {
  store: SecureBackend;
  /** Van wie de meldingen op dit toestel zijn. */
  owner(): Promise<string | null>;
  now(): number;
}): Taps {
  const { store } = deps;
  let waiting: Tap | null = null;
  let done: Done[] = [];
  // Klaar, maar nog zonder plek in `done`: de opslag is nog niet gelezen.
  let pending: string[] = [];
  const unsaved = new Set<number>();
  // Op het toestel klopt nog niet alles.
  let owed = false;
  // De bewaarde tik telt alleen als er deze start nog geen andere kwam.
  let useStored = true;
  let outs = 0;

  const listeners = new Set<() => void>();
  function setWaiting(next: Tap | null): void {
    if (next === waiting) return;
    waiting = next;
    for (const l of [...listeners]) l();
  }

  // Na elkaar, zodat een oude tik een nieuwe niet wist.
  let queue: Promise<void> = Promise.resolve();
  function serial(op: () => Promise<void>): Promise<void> {
    queue = queue.then(op).catch(() => {});
    return queue;
  }

  const isDone = (key: string) => pending.includes(key) || done.some((d) => d.key === key);
  function remember(key: string): void {
    if (!isDone(key)) pending = [...pending, key].slice(-TAPS_KEPT);
  }

  // Lukt het lezen niet, dan een volgende keer opnieuw; een nieuwe tik wacht daar niet op.
  let read = false;
  async function load(): Promise<void> {
    if (read) return;
    try {
      const [raw, ...parts] = await Promise.all(
        [PUSH_KEYS.tap, ...PARTS.map(PUSH_KEYS.doneTaps)].map((key) => store.getItem(key)),
      );
      done = parts
        .flatMap((part) => doneFromStore(part ?? null))
        .sort((a, b) => a.n - b.n)
        .slice(-TAPS_KEPT);
      read = true;
      const stored = tapFromStore(raw ?? null);
      if (!stored || stored.key === waiting?.key) return;
      if (useStored && !isDone(stored.key)) {
        setWaiting(stored);
      } else {
        remember(stored.key);
        owed = true;
      }
    } catch {
      // Zie boven.
    }
  }

  const allSaved = () => pending.length === 0 && unsaved.size === 0;

  async function save(): Promise<void> {
    owed = true;
    if (read) {
      for (const key of pending) {
        const next = { n: (done.at(-1)?.n ?? -1) + 1, key };
        done = [...done, next].slice(-TAPS_KEPT);
        unsaved.add(partOf(next));
      }
      pending = [];
      for (const part of [...unsaved]) {
        try {
          await store.setItem(PUSH_KEYS.doneTaps(part), JSON.stringify(done.filter((d) => partOf(d) === part)));
          unsaved.delete(part);
        } catch {
          // De volgende keer opnieuw.
        }
      }
    }
    if (waiting) await store.setItem(PUSH_KEYS.tap, tapToStore(waiting));
    // Staat "klaar" nog niet op het toestel, dan blijft de tik daar staan.
    else if (allSaved()) await store.deleteItem(PUSH_KEYS.tap);
    owed = !allSaved();
  }

  return {
    async receive(response) {
      const at = deps.now();
      const before = outs;
      const userId = await deps.owner().catch(() => null);
      await serial(async () => {
        await load();
        const tap = tapFrom(response, at, userId ?? "");
        if (!tap || isDone(tap.key) || tap.key === waiting?.key) return;
        if (userId === null || before !== outs) {
          remember(tap.key);
        } else {
          useStored = false;
          if (waiting) remember(waiting.key);
          setWaiting(tap);
        }
        await save();
      });
    },
    finish(tap) {
      remember(tap.key);
      if (waiting?.key === tap.key) setWaiting(null);
      return serial(async () => {
        await load();
        await save();
      });
    },
    forget() {
      outs++;
      useStored = false;
      if (waiting) remember(waiting.key);
      setWaiting(null);
      return serial(async () => {
        await load();
        await save();
      });
    },
    loaded: () =>
      serial(async () => {
        await load();
        if (owed) await save();
      }),
    current: () => waiting,
    onChange(l) {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
  };
}

type Screen = { gate: GateState; userId: string | null; pathname: string; covered: boolean };

/** `check` bij elke verandering, ook zonder verbinding. */
export function createTapFlow(deps: {
  taps: Taps;
  /** "Bericht openen?" */
  ask(): Promise<boolean>;
  open(path: string): void;
  now(): number;
}): { check(i: Screen): void } {
  let screen: Screen | null = null;
  let asking = false;
  // De tik waarvoor "Openen" is gekozen, en het scherm waar dat was.
  let agreed: { key: string; pathname: string } | null = null;

  async function ask(tap: Tap): Promise<void> {
    asking = true;
    const yes = await deps.ask().catch(() => false);
    asking = false;
    // Kwam er intussen een nieuwere, dan zegt dit antwoord niets over die tik.
    if (deps.taps.current()?.key === tap.key) {
      if (yes) agreed = screen && { key: tap.key, pathname: screen.pathname };
      else void deps.taps.finish(tap);
    }
    if (screen) check(screen);
  }

  function check(i: Screen): void {
    screen = i;
    // Op een ander scherm kan ander werk staan, ook als je daarna terugkomt.
    if (agreed?.pathname !== i.pathname) agreed = null;
    const tap = deps.taps.current();
    if (!tap || asking) return;
    const decision = tapDecision({ tap, ...i, now: deps.now() });
    if (decision.do === "wait") return;
    if (decision.do === "ask" && agreed?.key !== tap.key) {
      void ask(tap);
      return;
    }
    void deps.taps.finish(tap);
    if ("path" in decision) deps.open(decision.path);
  }

  return { check };
}
