import { Stack } from "expo-router";
import { filmScreenOptions } from "../../../lib/films";
import { useStackAnimationPaused } from "../../../navigation/stackAnimation";
import { CloseButton, photoDetailRouteOptions, useStackScreenOptions } from "../../../navigation/stackOptions";

// WP16 §Routes: Mijn groepen → Groep → Album → Foto (WP17a) → Draaien (WP17b).
// WP41: Groep → Afrekening → Alle bedragen / Deelnemer. Een deep link naar een groep
// opent met Mijn groepen eronder, dus de terugknop-pil werkt altijd.
// WP28b: Bewerk groep en Bewerk album boven hun scherm; Nieuwe groep en Nieuw
// album modaal, met "Sluiten" rechtsboven (design.md §7). WP48: Nieuwe
// declaratie modaal zoals Nieuw album; een declaratie onder de groep.
export const unstable_settings = { anchor: "index" };

export default function Layout() {
  const screenOptions = useStackScreenOptions();
  const still = useStackAnimationPaused();
  return (
    <Stack screenOptions={still ? { ...screenOptions, animation: "none" } : screenOptions}>
      <Stack.Screen name="index" options={{ title: "Mijn groepen", headerShown: false }} />
      <Stack.Screen name="groep/[groupId]/index" options={{ title: "Groep", headerShown: false }} />
      <Stack.Screen name="groep/[groupId]/album/[albumId]/index" options={{ title: "Album", headerShown: false }} />
      <Stack.Screen name="groep/[groupId]/album/[albumId]/foto/[photoId]" options={photoDetailRouteOptions} />
      <Stack.Screen name="groep/[groupId]/album/[albumId]/draaien/[photoId]" options={{ title: "Draaien" }} />
      <Stack.Screen name="groep/[groupId]/album/[albumId]/kaart" options={{ title: "Kaart" }} />
      <Stack.Screen name="groep/[groupId]/album/[albumId]/locatie/[photoId]" options={{ title: "Locatie wijzigen" }} />
      {/* WP21: het filmscherm van een clubfilm; geen terugveeg, zodat spoelen werkt. */}
      <Stack.Screen name="groep/[groupId]/film/[filmId]" options={filmScreenOptions} />
      {/* WP38c: de projectpagina van een filmproject. */}
      <Stack.Screen name="groep/[groupId]/filmproject/[projectId]" options={{ title: "Filmproject" }} />
      {/* WP41: Geld. De titel zet het scherm zelf (de naam van de afrekening of deelnemer). */}
      <Stack.Screen name="groep/[groupId]/geld/[settlementId]/index" options={{ title: "Afrekening" }} />
      <Stack.Screen name="groep/[groupId]/geld/[settlementId]/tabel" options={{ title: "Alle bedragen" }} />
      <Stack.Screen name="groep/[groupId]/geld/[settlementId]/deelnemer/[name]" options={{ title: "Deelnemer" }} />
      {/* WP48: één declaratie; de terugknop zegt "Geld". */}
      <Stack.Screen name="groep/[groupId]/declaratie/[claimId]" options={{ title: "Declaratie", headerBackTitle: "Geld" }} />
      <Stack.Screen name="groep/[groupId]/bewerken" options={{ title: "Bewerk groep" }} />
      {/* WP50: gezichtsherkenning. De titel van "Foto's met …" zet het scherm zelf. */}
      <Stack.Screen name="groep/[groupId]/gezichten" options={{ title: "Gezichten indelen" }} />
      {/* WP60: berichten sturen, alleen de oprichter. "Alle …" zet zijn titel zelf. */}
      <Stack.Screen name="groep/[groupId]/bericht/index" options={{ title: "Bericht sturen" }} />
      <Stack.Screen name="groep/[groupId]/bericht/doel/index" options={{ title: "Tik opent" }} />
      <Stack.Screen name="groep/[groupId]/bericht/doel/[lijst]" options={{ title: "Tik opent" }} />
      <Stack.Screen name="groep/[groupId]/berichten" options={{ title: "Eerdere berichten" }} />
      <Stack.Screen name="groep/[groupId]/persoon/[userId]/index" options={{ title: "Foto's" }} />
      <Stack.Screen name="groep/[groupId]/persoon/[userId]/foto/[photoId]" options={photoDetailRouteOptions} />
      <Stack.Screen name="groep/[groupId]/album/[albumId]/bewerken" options={{ title: "Bewerk album" }} />
      <Stack.Screen
        name="nieuwe-groep"
        options={{ title: "Nieuwe groep", presentation: "modal", headerRight: () => <CloseButton /> }}
      />
      <Stack.Screen
        name="groep/[groupId]/nieuwe-uitnodiging"
        options={{ title: "Uitnodigen", presentation: "modal", headerRight: () => <CloseButton /> }}
      />
      <Stack.Screen
        name="groep/[groupId]/nieuw-album"
        options={{ title: "Nieuw album", presentation: "modal", headerRight: () => <CloseButton /> }}
      />
      <Stack.Screen
        name="groep/[groupId]/nieuwe-declaratie"
        options={{ title: "Nieuwe declaratie", presentation: "modal", headerRight: () => <CloseButton /> }}
      />
      <Stack.Screen
        name="groep/[groupId]/nieuw-filmproject"
        options={{ title: "Filmproject starten", presentation: "modal", headerRight: () => <CloseButton /> }}
      />
    </Stack>
  );
}
