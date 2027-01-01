import type { FreshRegistration, PushOutcome, PushSession, PushState } from "../lib/pushDevice";
import type { Tap } from "../lib/pushTap";

// WP60: de webapp krijgt geen meldingen (push.ts). Zo komt expo-notifications
// niet in de web-build.

export const PUSH_AVAILABLE = false;

const STATE: PushState = { ready: false, on: false, permission: "blocked", registrationId: null };

export const pushDevice = {
  enter: async (_s: PushSession) => {},
  flush: async () => {},
  turnOn: async (): Promise<PushOutcome> => "blocked",
  turnOff: async (): Promise<PushOutcome> => "off",
  signOut: async (_deletedUserId?: string) => {},
  asked: async () => true,
  markAsked: async () => false,
  fresh: async (): Promise<FreshRegistration> => ({ ok: false }),
  state: () => STATE,
  onChange: (_l: () => void) => () => {},
};

export function setPushServer(_server: unknown): void {}
export const usePushState = (): PushState => STATE;
export async function openPushSettings(): Promise<void> {}
export const onNewPushToken = (_listener: () => void) => () => {};

const TAPS: { tap: Tap | null; opened: boolean } = { tap: null, opened: false };
export const useTaps = () => TAPS;
export const currentTap = (): Tap | null => null;
export const handledTapKey = (): string | null => null;
export function finishTap(_tap: Tap): void {}
export async function forgetTap(): Promise<void> {}
