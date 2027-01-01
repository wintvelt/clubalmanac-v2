import type { ConfigContext, ExpoConfig } from "expo/config";
import { withDangerousMod, type ConfigPlugin } from "expo/config-plugins";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import withNotificationService from "./plugins/withNotificationService.ts";

// WP42 A8 en B3: de sleutel van Google Maps voor Android staat niet in de
// repo. Hij komt uit de omgeving: de EAS-env-var GOOGLE_MAPS_ANDROID_API_KEY
// (EAS-omgevingen development en production), of lokaal app/.env.local. Zo
// stelt Wouter hem later in zonder codewijziging. De rest staat in app.json.
//
// Zonder sleutel crasht de Maps SDK bij het openen van de kaart. Daarom krijgt
// een build zonder sleutel een nep-waarde: de kaart blijft dan leeg (dev op de
// emulator). Een Android-build voor de leden (EAS-profiel production) zonder
// sleutel stopt hier: een grijze kaart is daar een fail.

const MAPS_KEY_VAR = "GOOGLE_MAPS_ANDROID_API_KEY";
const NO_KEY = "geen-sleutel";

// WP60 §A10: de gegevens van Firebase, voor meldingen op Android. De variabele
// is een pad naar google-services.json (niet in git). Bij `eas build --local`
// komt hij niet uit EAS mee en moet hij in de shell staan (external-services.md
// §Expo Push). Zonder bestand start de app gewoon, zonder meldingen; een
// Android-build voor de leden stopt dan.
const FIREBASE_VAR = "GOOGLE_SERVICES_JSON";

function firebaseFile(): string | null {
  const path = process.env[FIREBASE_VAR]?.trim() ?? "";
  return path !== "" && existsSync(path) && statSync(path).isFile() ? path : null;
}

// WP42: een release-build (R8 verkleint de code) crashte bij de start:
// WorkManager (via react-native-maps) maakt zijn database met Room 2.5, en R8
// haalde de lege constructor van de gegenereerde database weg. Deze regel
// houdt hem. Alleen Android; iOS verandert niet.
const ROOM_KEEP_RULE = "-keep class * extends androidx.room.RoomDatabase { <init>(); }";

const withRoomKeepRule: ConfigPlugin = (config) =>
  withDangerousMod(config, [
    "android",
    async (mod) => {
      const file = join(mod.modRequest.platformProjectRoot, "app", "proguard-rules.pro");
      const rules = readFileSync(file, "utf8");
      if (!rules.includes(ROOM_KEEP_RULE)) {
        writeFileSync(file, `${rules.trimEnd()}\n\n# WP42: Room (WorkManager) in een release-build\n${ROOM_KEEP_RULE}\n`);
      }
      return mod;
    },
  ]);

export default ({ config }: ConfigContext): ExpoConfig => {
  const key = process.env[MAPS_KEY_VAR]?.trim() ?? "";
  const forMembers = process.env.EAS_BUILD_PLATFORM === "android" && process.env.EAS_BUILD_PROFILE === "production";
  if (key === "" && forMembers) {
    throw new Error(`${MAPS_KEY_VAR} ontbreekt: een Android-build voor de leden heeft zonder sleutel een lege kaart.`);
  }
  const firebase = firebaseFile();
  if (firebase === null && forMembers) {
    throw new Error(
      `${FIREBASE_VAR} ontbreekt of wijst niet naar een bestand: een Android-build voor de leden krijgt dan geen meldingen. Bij eas build --local: zet het absolute pad in de shell.`,
    );
  }
  return {
    ...config,
    android: {
      ...config.android,
      ...(firebase !== null && { googleServicesFile: firebase }),
      config: { ...config.android?.config, googleMaps: { apiKey: key === "" ? NO_KEY : key } },
    },
    extra: { ...config.extra, firebase: firebase !== null },
    plugins: [...(config.plugins ?? []), withRoomKeepRule, withNotificationService],
  } as ExpoConfig;
};
