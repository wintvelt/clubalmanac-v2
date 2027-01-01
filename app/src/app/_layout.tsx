import { Stack, ThemeProvider } from "expo-router";
import App from "../../App";
import { AuthGate } from "../AuthGate";
import { useAuthState } from "../data/authStateContext";
import { OriginalsRunner } from "../data/originalsRunner";
import { PendingPickHandler } from "../data/PendingPickHandler";
import { PUSH_AVAILABLE } from "../data/push";
import { PushFlusher, PushSessionRunner, PushTapHandler } from "../data/PushRunner";
import {
  CloseButton,
  useNavigationTheme,
  useStackScreenOptions,
} from "../navigation/stackOptions";
import { PushPopup } from "../screens/PushPopup";

// Wortel van de router: providers (App.tsx), dan de auth-poort, dan één
// stack met de tabs, de modaal en de uitgelogde tabs (Inloggen · Info). Routes
// en deep links: WP15a §Routes, WP15b §Routes. WP38b: naast de poort de
// wachtrij met originelen, die ook zonder scherm loopt.
export default function RootLayout() {
  return (
    <App>
      <OriginalsRunner />
      <PushFlusher />
      <AuthGate>
        <RootStack />
      </AuthGate>
    </App>
  );
}

// De guards volgen dezelfde toestand als de poort (WP15a invarianten 4, 11).
// Een scherm achter een guard die dichtgaat, verdwijnt uit de geschiedenis:
// na uitloggen is er geen terugknop of veeggebaar terug de app in, en na
// inloggen begint de app op Home met lege stacks. In "reconnecting" blijft de
// navigator open, zonder live data (F1).
function RootStack() {
  const state = useAuthState();
  const inApp = state === "ready" || state === "reconnecting";
  const screenOptions = useStackScreenOptions();
  return (
    <ThemeProvider value={useNavigationTheme()}>
      {/* WP42c A36: een keuze die Android bewaarde terwijl de app dicht ging. */}
      {state === "ready" && <PendingPickHandler />}
      <Stack screenOptions={{ ...screenOptions, headerShown: false }}>
        <Stack.Protected guard={inApp}>
          <Stack.Screen name="(tabs)" />
          <Stack.Screen
            name="toevoegen"
            dangerouslySingular
            options={{
              presentation: "modal",
              headerShown: true,
              title: "Toevoegen",
              headerRight: () => <CloseButton />,
            }}
          />
          <Stack.Screen name="+not-found" options={{ headerShown: true, title: "Niet gevonden" }} />
        </Stack.Protected>
        <Stack.Protected guard={!inApp}>
          <Stack.Screen name="(uitgelogd)" />
        </Stack.Protected>
      </Stack>
      {/* WP60: meldingen. Aanmelden, een tik openen en de eenmalige vraag. Die
          laatste twee blijven staan als de verbinding hapert. */}
      {PUSH_AVAILABLE && (
        <>
          {state === "ready" && <PushSessionRunner />}
          <PushTapHandler />
          <PushPopup />
        </>
      )}
    </ThemeProvider>
  );
}
