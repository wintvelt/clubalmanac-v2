import { useAuth } from "@clerk/expo";
import { usePathname } from "expo-router";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Button } from "../components/Button";
import { Icon } from "../components/Icon";
import { Notice } from "../components/Notice";
import { Text } from "../components/Text";
import { useAuthState } from "../data/authStateContext";
import { useKnownMyGroups } from "../data/homeGroupState";
import { pushDevice, usePushState, useTaps } from "../data/push";
import { useDialogOpen, usePickChecked } from "../data/screenBusy";
import { useAppState } from "../data/useAppState";
import { homeDecisions, homeSessionKey } from "../lib/homeDecision";
import { POPUP_DELAY_MS, POPUP_TEXT, popupDue } from "../lib/pushPopup";
import { radius, size, space, useTheme } from "../theme";

// WP60 §A5: de eenmalige vraag om meldingen. Wanneer hij komt, staat in
// lib/pushPopup.ts. Gevraagd geldt zodra hij verschijnt.
export function PushPopup() {
  const { userId, sessionId } = useAuth();
  const gate = useAuthState();
  const appState = useAppState();
  const pathname = usePathname();
  const push = usePushState();
  const groupCount = useKnownMyGroups(userId)?.length;
  const { tap, opened } = useTaps();
  const dialogOpen = useDialogOpen();
  const pickChecked = usePickChecked();
  const sessionKey = homeSessionKey(userId, sessionId);
  const homeDecided = useSyncExternalStore(homeDecisions.onDecided, () => homeDecisions.isDecided(sessionKey));
  const asked = useAsked(push.ready);
  const [visible, setVisible] = useState(false);

  const due = popupDue({
    gate,
    appState,
    pathname,
    homeDecided,
    groupCount,
    push,
    asked,
    openedByLinkOrTap: opened,
    taskWaiting: tap !== null || !pickChecked,
    dialogOpen,
  });
  const stillDue = useRef(due);
  stillDue.current = due;
  const once = useRef(false);

  useEffect(() => {
    if (!due || once.current) return;
    const timer = setTimeout(() => {
      once.current = true;
      void pushDevice.markAsked().then((saved) => {
        if (saved && stillDue.current) setVisible(true);
      });
    }, POPUP_DELAY_MS);
    return () => clearTimeout(timer);
  }, [due]);

  if (!visible || opened) return null;
  return <Question onClose={() => setVisible(false)} />;
}

// Pas te lezen als de telefoon weet wie er is ingelogd. Tot dan: gevraagd.
function useAsked(ready: boolean): boolean {
  const [asked, setAsked] = useState(true);
  useEffect(() => {
    if (!ready) return;
    let alive = true;
    void pushDevice.asked().then((value) => alive && setAsked(value));
    return () => {
      alive = false;
    };
  }, [ready]);
  return asked;
}

function Question({ onClose }: { onClose: () => void }) {
  const { colors } = useTheme();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function turnOn() {
    setBusy(true);
    setFailed(false);
    const outcome = await pushDevice.turnOn();
    setBusy(false);
    if (outcome === "failed") setFailed(true);
    else onClose();
  }

  return (
    <Modal
      transparent
      visible
      animationType="fade"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={() => {
        if (!busy) onClose();
      }}
    >
      <SafeAreaView style={styles.scrim}>
        <View style={[styles.card, { backgroundColor: colors.surface }]}>
          <ScrollView bounces={false} contentContainerStyle={styles.content}>
            <Icon name="bell" size={48} color={colors.primary} />
            <Text variant="emptyTitle" accessibilityRole="header" style={styles.title}>
              {POPUP_TEXT.title}
            </Text>
            <View style={styles.action}>
              <Button title={POPUP_TEXT.on} busy={busy} onPress={() => void turnOn()} />
              {failed && <Notice kind="error" message={POPUP_TEXT.failed} />}
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: busy }}
              disabled={busy}
              onPress={onClose}
              style={({ pressed }) => [styles.later, (pressed || busy) && styles.dim]}
            >
              <Text variant="button" color="primary">
                {POPUP_TEXT.later}
              </Text>
            </Pressable>
          </ScrollView>
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    padding: size.screenMargin,
    backgroundColor: "rgba(0, 0, 0, 0.5)",
  },
  card: { width: "100%", maxWidth: 360, flexShrink: 1, borderRadius: radius.groupPhoto },
  content: { alignItems: "center", gap: space.l, padding: space.xl },
  title: { textAlign: "center" },
  later: { minHeight: size.touchMin, justifyContent: "center", paddingHorizontal: space.l },
  dim: { opacity: 0.5 },
  action: { alignSelf: "stretch", gap: space.m },
});
