import { useAuth } from "@clerk/expo";
import { useMutation } from "convex/react";
import { router, usePathname } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { api } from "../convexApi";
import { homeDecisions, homeSessionKey } from "../lib/homeDecision";
import { isModalPath, OPEN_TAP_CONFIRMATION, tapDecision } from "../lib/pushTap";
import { useAuthState } from "./authStateContext";
import { askConfirmation } from "./confirm";
import { useOnline } from "./online";
import {
  currentTap,
  finishTap,
  handledTapKey,
  onNewPushToken,
  PUSH_AVAILABLE,
  pushDevice,
  setPushServer,
  useTaps,
} from "./push";
import { useAppState } from "./useAppState";

// WP60 §A4: ook zonder login. Meldt af wat nog openstaat: bij elke start en
// zodra er weer internet is.
export function PushFlusher() {
  const register = useMutation(api.push.register);
  const unregister = useMutation(api.push.unregister);
  const online = useOnline();
  useEffect(() => {
    setPushServer({ register, unregister });
  }, [register, unregister]);
  useEffect(() => {
    if (PUSH_AVAILABLE && online) void pushDevice.flush();
  }, [online]);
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

// WP60 §A6: een tik op een melding. Staat in de navigator, dus pas als de app
// een scherm kan tonen; tot dan wacht de tik (data/push.ts).
export function PushTapHandler() {
  const gate = useAuthState();
  const { userId, sessionId } = useAuth();
  const pathname = usePathname();
  const { tap } = useTaps();
  const asking = useRef(false);
  const here = useRef(pathname);
  here.current = pathname;

  useEffect(() => {
    if (!tap || asking.current) return;
    const open = (path: string) => {
      // De keuze van Home gaat niet over het doel heen.
      homeDecisions.markDecided(homeSessionKey(userId, sessionId));
      if (isModalPath(here.current) && router.canGoBack()) router.back();
      router.push(path, { withAnchor: true });
    };
    const decision = tapDecision({ tap, gate, pathname, now: Date.now(), handledKey: handledTapKey() });
    if (decision.do === "wait") return;
    if (decision.do !== "ask") {
      finishTap(tap);
      if (decision.do === "open") open(decision.path);
      return;
    }
    asking.current = true;
    void askConfirmation(OPEN_TAP_CONFIRMATION).then((yes) => {
      asking.current = false;
      // Kwam er intussen een nieuwere tik, dan geldt die.
      const latest = currentTap();
      if (!latest) return;
      finishTap(latest);
      if (yes) open(latest.path);
    });
  }, [tap, gate, pathname, userId, sessionId]);
  return null;
}
