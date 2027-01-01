import { useAuth } from "@clerk/expo";
import { useMutation } from "convex/react";
import { router, usePathname } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { api } from "../convexApi";
import { homeDecisions, homeSessionKey } from "../lib/homeDecision";
import { isModalPath, OPEN_TAP_CONFIRMATION } from "../lib/pushTap";
import { createTapFlow } from "../lib/pushTaps";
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
let here: { pathname: string; session: string | null } = { pathname: "/", session: null };
const tapFlow = createTapFlow({
  taps: pushTaps,
  ask: () => askConfirmation(OPEN_TAP_CONFIRMATION),
  now: Date.now,
  open: (path) => {
    // De keuze van Home gaat niet over het doel heen.
    homeDecisions.markDecided(here.session);
    if (isModalPath(here.pathname) && router.canGoBack()) router.back();
    router.push(path, { withAnchor: true });
  },
});

export function PushTapHandler() {
  const gate = useAuthState();
  const { userId, sessionId } = useAuth();
  const pathname = usePathname();
  const covered = useDialogOpen();
  const tap = useTap();
  useEffect(() => {
    here = { pathname, session: homeSessionKey(userId, sessionId) };
    tapFlow.check({ gate, userId: userId ?? null, pathname, covered });
  }, [tap, gate, userId, sessionId, pathname, covered]);
  // Zonder navigator opent er niets, ook niet na een antwoord op de vraag.
  useEffect(() => () => tapFlow.check({ gate: "loading", userId: null, pathname: "/", covered: false }), []);
  return null;
}
