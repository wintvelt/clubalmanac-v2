import { requireNativeModule } from "expo";
import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import { useSyncExternalStore } from "react";
import { Linking, Platform } from "react-native";
import { isReceiving, setReceiving } from "../../modules/clubalmanac-push";
import { createPushDevice, pushAvailable, type PushPermission } from "../lib/pushDevice";
import { createPushPopup } from "../lib/pushPopup";
import { readRegistration } from "../lib/pushStore";
import { createPushToken } from "../lib/pushToken";
import { createTaps } from "../lib/pushTaps";
import { pushStorage } from "./pushStorage";

// WP60: de meldingen op dit toestel. De regels staan in lib/pushDevice.ts,
// lib/pushPopup.ts en lib/pushTaps.ts; hier de opslag, de backend en het systeem. Web: push.web.ts.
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

const EXPO_API = "https://exp.host/--/api/v2/";
const EXPO_WAIT_MS = 30_000;

async function expoToken(devicePushToken: Notifications.DevicePushToken): Promise<string> {
  const projectId: string | undefined = Constants.expoConfig?.extra?.eas?.projectId;
  if (!android) {
    // Met een eigen `baseUrl` (hier de gewone) houdt expo-notifications het token
    // niet zelf bij. Anders meldt het toestel zich na uitloggen bij de volgende
    // start weer aan.
    const { data } = await Notifications.getExpoPushTokenAsync({ devicePushToken, projectId, baseUrl: EXPO_API });
    return data;
  }
  // Dezelfde vraag als getExpoPushTokenAsync. Op Android kent die geen grens, en
  // hij gebruikt een verbinding opnieuw die dood kan zijn: dan lukt het pas na
  // een herstart. Daarom een grens, en elke keer een eigen verbinding.
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), EXPO_WAIT_MS);
  try {
    const deviceId = await requireNativeModule<{ getInstallationIdAsync(): Promise<string> }>(
      "NotificationsServerRegistrationModule",
    ).getInstallationIdAsync();
    const response = await fetch(`${EXPO_API}push/getExpoPushToken`, {
      method: "POST",
      headers: { "content-type": "application/json", connection: "close" },
      body: JSON.stringify({
        type: "fcm",
        deviceId: deviceId.toLowerCase(),
        development: false,
        appId: Constants.expoConfig?.android?.package,
        deviceToken: devicePushToken.data,
        projectId,
      }),
      signal: abort.signal,
    });
    const answer = response.ok ? await response.json() : null;
    const data: unknown = answer?.data?.expoPushToken;
    if (typeof data !== "string") throw new Error("Geen token van Expo.");
    return data;
  } finally {
    clearTimeout(timer);
  }
}

const phone = createPushToken<Notifications.DevicePushToken>({
  channel: makeChannel,
  gate: android ? { isReceiving, setReceiving } : null,
  dismiss: () => Notifications.dismissAllNotificationsAsync(),
  forget: () => Notifications.unregisterForNotificationsAsync(),
  deviceToken: async () => {
    const devicePushToken = await Notifications.getDevicePushTokenAsync();
    deviceToken = JSON.stringify(devicePushToken.data);
    return devicePushToken;
  },
  expoToken,
});

export const pushDevice = createPushDevice({
  store: pushStorage,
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
    token: phone.token,
    stop: () => {
      deviceToken = null;
      return phone.stop();
    },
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

// --- De pop-up en de tikken (§A5, §A6) -----------------------------------------------------

export const pushPopup = createPushPopup(pushDevice);

// Wie er is ingelogd; `undefined` tot Clerk het weet.
let signedIn: string | null | undefined;
let known: () => void = () => {};
const clerkKnows = new Promise<void>((resolve) => (known = resolve));

export function setSignedIn(userId: string | null): void {
  if (signedIn === userId) return;
  // De vraag was voor wie er tot nu toe was ingelogd.
  if (signedIn) pushPopup.close();
  signedIn = userId;
  known();
}

/** Van wie de meldingen op deze telefoon zijn. */
async function owner(): Promise<string | null> {
  const stored = await readRegistration(pushStorage).catch(() => null);
  if (stored) return stored.userId;
  await clerkKnows;
  return signedIn ?? null;
}

export const pushTaps = createTaps({ store: pushStorage, owner, now: Date.now });
export const useTap = () => useSyncExternalStore(pushTaps.onChange, pushTaps.current);

// In deze start geopend door een link of een tik: dan komt de vraag om meldingen niet.
let opened = false;
const openedListeners = new Set<() => void>();
function markOpened(): void {
  opened = true;
  for (const l of [...openedListeners]) l();
  pushPopup.close();
}

export function useOpenedByLinkOrTap(): boolean {
  return useSyncExternalStore(
    (l) => {
      openedListeners.add(l);
      return () => {
        openedListeners.delete(l);
      };
    },
    () => opened,
  );
}

async function receive(response: Notifications.NotificationResponse): Promise<void> {
  // Meteen: de vraag om meldingen komt hier niet overheen.
  markOpened();
  await pushTaps.receive(response);
  Notifications.clearLastNotificationResponse();
}

// --- Bij de start ----------------------------------------------------------------------

if (PUSH_AVAILABLE) {
  void pushTaps.loaded();
  Notifications.setNotificationHandler({
    // Met de app open: een gewone banner met geluid, zonder teller. Na
    // uitloggen niets.
    handleNotification: async () => {
      const show = (await readRegistration(pushStorage).catch(() => null)) !== null;
      return { shouldShowBanner: show, shouldShowList: show, shouldPlaySound: show, shouldSetBadge: false };
    },
  });
  // De tik die de app opende, kan langs allebei komen; de sleutel maakt er één van.
  Notifications.addNotificationResponseReceivedListener((r) => void receive(r));
  const first = Notifications.getLastNotificationResponse();
  if (first) void receive(first);
  Linking.addEventListener("url", markOpened);
  void Linking.getInitialURL().then(
    (url) => url && markOpened(),
    () => {},
  );
}
