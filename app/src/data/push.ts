import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import { useSyncExternalStore } from "react";
import { Linking, Platform } from "react-native";
import { isReceiving, setReceiving } from "../../modules/clubalmanac-push";
import { secureBackend as store } from "../auth/deviceClerkStorage";
import { createPushDevice, pushAvailable, type PushPermission } from "../lib/pushDevice";
import { PUSH_KEYS, readRegistration } from "../lib/pushStore";
import { tapFrom, tapFromStore, tapToStore, type Tap } from "../lib/pushTap";

// WP60: de meldingen op dit toestel. De regels staan in lib/pushDevice.ts en
// lib/pushTap.ts; hier de opslag, de backend en het systeem. Web: push.web.ts.
//
// Invariant 12: fouten van expo-notifications en Convex kunnen het push-token
// bevatten. Nooit loggen of tonen.

export const PUSH_AVAILABLE = pushAvailable({
  platform: Platform.OS,
  firebase: Constants.expoConfig?.extra?.firebase === true,
});

const CHANNEL = "berichten";
const android = Platform.OS === "android";

export type PushServer = {
  register(args: { pushToken: string; sessionId: string }): Promise<string>;
  unregister(args: { registrationId: string }): Promise<unknown>;
};
let server: PushServer | null = null;
export function setPushServer(next: PushServer): void {
  server = next;
}
function backend(): PushServer {
  if (!server) throw new Error("Nog geen verbinding.");
  return server;
}

// --- Het systeem -----------------------------------------------------------------------

async function permission(): Promise<PushPermission> {
  if (!PUSH_AVAILABLE) return "blocked";
  const { granted, canAskAgain } = await Notifications.getPermissionsAsync();
  if (!granted) return canAskAgain ? "ask" : "blocked";
  if (!android) return "granted";
  const channel = await Notifications.getNotificationChannelAsync(CHANNEL);
  return channel?.importance === Notifications.AndroidImportance.NONE ? "blocked" : "granted";
}

async function makeChannel(): Promise<void> {
  if (!android) return;
  await Notifications.setNotificationChannelAsync(CHANNEL, {
    name: "Berichten",
    importance: Notifications.AndroidImportance.HIGH,
  });
}

// Het token dat het systeem het laatst gaf, alleen in het geheugen.
let deviceToken: string | null = null;
// Hoe vaak dit toestel stil werd gezet, en of dat nog loopt.
let stops = 0;
let stopping: Promise<unknown> = Promise.resolve();

async function token(): Promise<string> {
  const before = stops;
  await stopping.catch(() => {});
  await makeChannel();
  if (android && !(await isReceiving())) {
    // Firebase bewaart berichten voor een toestel zonder internet. Met een nieuw
    // token vervallen die: anders komen ze bij het volgende account alsnog.
    await Notifications.unregisterForNotificationsAsync();
    if (before !== stops) throw new Error("Intussen stil gezet.");
    await setReceiving(true);
  }
  if (before !== stops) throw new Error("Intussen stil gezet.");
  const devicePushToken = await Notifications.getDevicePushTokenAsync();
  deviceToken = JSON.stringify(devicePushToken.data);
  // Met een eigen `baseUrl` (hier de gewone) houdt expo-notifications het token
  // niet zelf bij. Anders meldt het toestel zich na uitloggen bij de volgende
  // start weer aan, en staat het token op Android leesbaar op schijf.
  const { data } = await Notifications.getExpoPushTokenAsync({
    devicePushToken,
    projectId: Constants.expoConfig?.extra?.eas?.projectId,
    baseUrl: "https://exp.host/--/api/v2/",
  });
  return data;
}

/** Dit toestel toont niets meer, ook zonder internet en met de app dicht. */
function stop(): Promise<void> {
  stops++;
  deviceToken = null;
  const work = (async () => {
    // Op Android mislukt het afmelden zonder internet; de module houdt alles tegen.
    if (android) await setReceiving(false);
    await Notifications.dismissAllNotificationsAsync();
    await Notifications.unregisterForNotificationsAsync().catch((error: unknown) => {
      if (!android) throw error;
    });
  })();
  stopping = work;
  return work;
}

export const pushDevice = createPushDevice({
  store,
  server: {
    register: (pushToken, sessionId) => backend().register({ pushToken, sessionId }),
    unregister: (registrationId) => backend().unregister({ registrationId }),
  },
  phone: {
    permission,
    ask: async () => {
      // Android 13 en hoger vraagt pas iets als er een kanaal is.
      await makeChannel();
      await Notifications.requestPermissionsAsync({
        ios: { allowAlert: true, allowSound: true, allowBadge: false },
      });
      return permission();
    },
    token,
    stop,
  },
});

export function usePushState() {
  return useSyncExternalStore(pushDevice.onChange, pushDevice.state);
}

/** De plek in de telefoon waar je meldingen voor deze app toestaat. */
export async function openPushSettings(): Promise<void> {
  const packageName = Constants.expoConfig?.android?.package;
  if (android && packageName) {
    try {
      await Linking.sendIntent("android.settings.APP_NOTIFICATION_SETTINGS", [
        { key: "android.provider.extra.APP_PACKAGE", value: packageName },
      ]);
      return;
    } catch {
      // Dan de gewone instellingen van de app.
    }
  }
  await Linking.openSettings().catch(() => {});
}

/** Het systeem gaf dit toestel een ander token. */
export function onNewPushToken(listener: () => void): () => void {
  if (!PUSH_AVAILABLE) return () => {};
  const sub = Notifications.addPushTokenListener(({ data }) => {
    // Komt ook langs bij elke eigen vraag om het token.
    const next = JSON.stringify(data);
    if (deviceToken === null || deviceToken === next) return;
    deviceToken = next;
    listener();
  });
  return () => sub.remove();
}

// --- Tikken (§A6) ----------------------------------------------------------------------

type Taps = { tap: Tap | null; opened: boolean };
let taps: Taps = { tap: null, opened: false };
let handledKey: string | null = null;
const tapListeners = new Set<() => void>();

function setTaps(next: Partial<Taps>): void {
  taps = { ...taps, ...next };
  for (const l of [...tapListeners]) l();
}

const quietly = (work: Promise<unknown>) => work.then(() => {}, () => {});

// Schrijven en wissen na elkaar, zodat een oude tik een nieuwe niet wist.
let writing: Promise<void> = quietly(
  (async () => {
    handledKey = await store.getItem(PUSH_KEYS.handledTap);
    const stored = tapFromStore(await store.getItem(PUSH_KEYS.tap));
    if (stored && taps.tap === null) setTaps({ tap: stored });
  })(),
);
const loaded = writing;
function write(work: () => Promise<unknown>): Promise<void> {
  writing = writing.then(() => quietly(work()));
  return writing;
}

async function receive(response: Notifications.NotificationResponse): Promise<void> {
  // Meteen: de vraag om meldingen komt hier niet overheen.
  setTaps({ opened: true });
  const tap = tapFrom(response, Date.now());
  await loaded;
  if (tap && tap.key !== handledKey && tap.key !== taps.tap?.key) {
    setTaps({ tap });
    await write(() => store.setItem(PUSH_KEYS.tap, tapToStore(tap)));
  }
  Notifications.clearLastNotificationResponse();
}

/** De tik die nog moet openen, en of deze start door een link of tik kwam. */
export function useTaps(): Taps {
  return useSyncExternalStore(
    (l) => {
      tapListeners.add(l);
      return () => {
        tapListeners.delete(l);
      };
    },
    () => taps,
  );
}

export const currentTap = () => taps.tap;
export const handledTapKey = () => handledKey;

/** Geopend of vervallen: deze tik komt niet terug. */
export function finishTap(tap: Tap): void {
  handledKey = tap.key;
  if (taps.tap?.key === tap.key) setTaps({ tap: null });
  void write(async () => {
    await store.setItem(PUSH_KEYS.handledTap, tap.key);
    if (taps.tap === null) await store.deleteItem(PUSH_KEYS.tap);
  });
}

/** Uitloggen: de tik was voor wie er ingelogd was. */
export function forgetTap(): Promise<void> {
  if (taps.tap) handledKey = taps.tap.key;
  setTaps({ tap: null });
  return write(() => store.deleteItem(PUSH_KEYS.tap));
}

// --- Bij de start ----------------------------------------------------------------------

if (PUSH_AVAILABLE) {
  Notifications.setNotificationHandler({
    // Met de app open: een gewone banner met geluid, zonder teller. Na
    // uitloggen niets.
    handleNotification: async () => {
      const show = (await readRegistration(store).catch(() => null)) !== null;
      return { shouldShowBanner: show, shouldShowList: show, shouldPlaySound: show, shouldSetBadge: false };
    },
  });
  // De tik die de app opende, kan langs allebei komen; de sleutel maakt er één van.
  Notifications.addNotificationResponseReceivedListener((r) => void receive(r));
  const first = Notifications.getLastNotificationResponse();
  if (first) void receive(first);
  Linking.addEventListener("url", () => setTaps({ opened: true }));
  void Linking.getInitialURL().then(
    (url) => url && setTaps({ opened: true }),
    () => {},
  );
}
