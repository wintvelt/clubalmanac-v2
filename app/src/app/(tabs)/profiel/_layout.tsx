import { Stack } from "expo-router";
import { photoDetailRouteOptions, useStackScreenOptions } from "../../../navigation/stackOptions";

// WP50: het toestemmingsscherm kan ook vanuit een foto in een andere tab
// openen ("Naar gezichtsherkenning"); dan staat Profiel eronder.
export const unstable_settings = { anchor: "index" };

export default function Layout() {
  return (
    <Stack screenOptions={useStackScreenOptions()}>
      <Stack.Screen name="index" options={{ title: "Profiel" }} />
      <Stack.Screen name="uitnodigingen" options={{ title: "Uitnodigingen" }} />
      <Stack.Screen name="gemeld" options={{ title: "Gemelde foto's" }} />
      <Stack.Screen name="meldingen" options={{ title: "Meldingen beoordelen" }} />
      <Stack.Screen name="verwijderen" options={{ title: "Account verwijderen" }} />
      {/* WP50: gezichtsherkenning, en "Foto's met jou". */}
      <Stack.Screen name="gezichtsherkenning" options={{ title: "Gezichtsherkenning" }} />
      <Stack.Screen name="persoon/[userId]/index" options={{ title: "Foto's" }} />
      <Stack.Screen name="persoon/[userId]/foto/[photoId]" options={photoDetailRouteOptions} />
    </Stack>
  );
}
