import { useAuth } from "@clerk/expo";
import { useMutation } from "convex/react";
import { router, useNavigationContainerRef, usePathname, useRootNavigationState } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { api } from "../convexApi";
import { homeDecisions, homeSessionKey } from "../lib/homeDecision";
import { isGroupRoute } from "../lib/homeGroup";
import { isModalPath, OPEN_TAP_CONFIRMATION } from "../lib/pushTap";
import { createTapFlow } from "../lib/pushTaps";
import { isModalRoute, tapSteps, type TapStep } from "../lib/tapRoute";
import { homeStack } from "../navigation/homeStack";
import { pauseStackAnimation } from "../navigation/stackAnimation";
import { useAuthState } from "./authStateContext";
import { askConfirmation } from "./confirm";
import { useOnline } from "./online";
import { onNewPushToken, PUSH_AVAILABLE, pushDevice, pushTaps, setPushServer, setSignedIn, useTap } from "./push";
import { useDialogOpen } from "./screenBusy";
import { useAppState } from "./useAppState";

// WP60 §A4: ook zonder login. Meldt af wat nog openstaat: bij elke start en
// zodra er weer internet is. En vertelt wie er is ingelogd, en bewaart bij
// terugkomst in beeld welke tikken klaar zijn als dat eerder niet lukte.
export function PushFlusher() {
  const register = useMutation(api.push.register);
  const unregister = useMutation(api.push.unregister);
  const online = useOnline();
  const { isLoaded, userId } = useAuth();
  useEffect(() => {
    if (isLoaded) setSignedIn(userId ?? null);
  }, [isLoaded, userId]);
  useEffect(() => {
    setPushServer({ register, unregister });
  }, [register, unregister]);
  useEffect(() => {
    if (PUSH_AVAILABLE && online) void pushDevice.flush();
  }, [online]);
  const active = useAppState() === "active";
  useEffect(() => {
    if (PUSH_AVAILABLE && active) void pushTaps.loaded();
  }, [active]);
  return null;
}

// Ingelogd en klaar: deze telefoon aanmelden. Ook bij terugkomst in beeld, een
// nieuw token van het systeem, en als het internet terugkomt.
export function PushSessionRunner() {
  const { userId, sessionId } = useAuth();
  const active = useAppState() === "active";
  const offline = useOnline() === false;
  const [tokens, setTokens] = useState(0);
  const entered = useRef(false);
  useEffect(() => onNewPushToken(() => setTokens((n) => n + 1)), []);
  useEffect(() => {
    if (!PUSH_AVAILABLE || !active || !userId || !sessionId) return;
    if (offline && entered.current) return;
    entered.current = true;
    void pushDevice.enter({ userId, sessionId });
  }, [active, offline, userId, sessionId, tokens]);
  return null;
}

// WP60 §A6: een tik op een melding. Staat in de navigator, ook bij een haperende
// verbinding en uitgelogd; lib/pushTaps.ts beslist wanneer hij opent. De stroom
// zelf staat hier los van: er is dan nooit een tweede vraag.
type Navigation = ReturnType<typeof useNavigationContainerRef>;
let here: { pathname: string; session: string | null; navigation: Navigation | null } = {
  pathname: "/",
  session: null,
  navigation: null,
};
const tapFlow = createTapFlow({
  taps: pushTaps,
  ask: () => askConfirmation(OPEN_TAP_CONFIRMATION),
  now: Date.now,
  open: (path) => {
    // De keuze van Home gaat niet over het doel heen.
    homeDecisions.markDecided(here.session);
    openTarget(path);
  },
});

// Wacht tot de Home-stack er is.
let waiting: string | null = null;

function openTarget(path: string) {
  waiting = null;
  const home = homeStack(here.navigation?.getRootState());
  const stack = home?.routes ?? [];
  const closes = isModalPath(here.pathname) && router.canGoBack();
  if (closes) router.back();
  // Op Android kan een modaal scherm in Home blijven liggen terwijl een andere
  // tab voor is: dat blijft, met een nieuwe groepspagina erop.
  const top = stack.at(-1);
  const modalStays = top !== undefined && isModalRoute(top) && !(closes && here.pathname !== "/toevoegen");
  const steps = tapSteps(path, modalStays ? [] : stack);
  if (steps.length > 1) {
    pauseStackAnimation();
    // Begon de app in een andere tab (een link), dan is er nog geen Home-stack:
    // van twee schermen blijft er dan maar één over. Eerst Home openen.
    if (!home?.key) {
      waiting = path;
      router.navigate("/");
      return;
    }
  }
  for (const step of steps) takeStep(step);
}

// Alle stappen gaan in één keer door de wachtrij van de router.
function takeStep(step: TapStep) {
  if (step.do === "push") {
    router.push(step.path, { withAnchor: true });
    return;
  }
  // Op sleutel: de groepspagina ligt misschien onder een modaal scherm of in een
  // andere tab.
  const home = homeStack(here.navigation?.getRootState());
  const page = home?.routes.findLast((route) => isGroupRoute(route, step.groupId));
  if (!home?.key || !page?.key) return;
  here.navigation?.dispatch({
    type: "SET_PARAMS",
    payload: { params: { tab: step.tab } },
    source: page.key,
    target: home.key,
  });
}

export function PushTapHandler() {
  const gate = useAuthState();
  const { userId, sessionId } = useAuth();
  const pathname = usePathname();
  const navigation = useNavigationContainerRef();
  const root = useRootNavigationState();
  const covered = useDialogOpen();
  const tap = useTap();
  useEffect(() => {
    here = { pathname, session: homeSessionKey(userId, sessionId), navigation };
    tapFlow.check({ gate, userId: userId ?? null, pathname, covered });
  }, [tap, gate, userId, sessionId, pathname, covered, navigation]);
  useEffect(() => {
    if (waiting !== null && homeStack(root)?.key) openTarget(waiting);
  }, [root]);
  // Zonder navigator opent er niets, ook niet na een antwoord op de vraag.
  useEffect(
    () => () => {
      waiting = null;
      tapFlow.check({ gate: "loading", userId: null, pathname: "/", covered: false });
    },
    [],
  );
  return null;
}
