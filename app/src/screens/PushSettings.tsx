import { useSession } from "@clerk/expo";
import { useCallback, useEffect, useRef, useState } from "react";
import { StyleSheet, Switch, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Button } from "../components/Button";
import { ListRow, ListSection } from "../components/ListRow";
import { LinkButton } from "../components/LinkButton";
import { Modal } from "../components/Modal";
import { Notice } from "../components/Notice";
import { QueryBoundary } from "../components/QueryBoundary";
import { Screen } from "../components/Screen";
import { Text } from "../components/Text";
import { TextField } from "../components/TextField";
import { api } from "../convexApi";
import { askConfirmation } from "../data/confirm";
import { useStopOtherDevices } from "../data/otherDevices";
import { openPushSettings, pushDevice, usePushState } from "../data/push";
import { useLiveQuery } from "../data/useLiveQuery";
import { normalizeLoginCode } from "../lib/loginCode";
import { LOGIN_MESSAGES, loginErrorMessage } from "../lib/loginErrors";
import { STOP_CONFIRMATION, stopButtonShown, stopResultNotice, type StopResult } from "../lib/otherDevices";
import { switchNotice } from "../lib/pushPopup";
import { space, useTheme } from "../theme";

// WP60 §A4 en §A8: bovenaan Instellingen. De schakelaar toont of deze telefoon
// echt is aangemeld (invariant 3).
export function PushSettings() {
  // Zolang de andere toestellen worden uitgelogd, staat de schakelaar vast.
  const [busy, setBusy] = useState(false);
  return (
    <View style={styles.block}>
      <PushSwitch locked={busy} />
      <QueryBoundary fallback={() => null}>
        <OtherDevices busy={busy} setBusy={setBusy} />
      </QueryBoundary>
    </View>
  );
}

function PushSwitch({ locked }: { locked: boolean }) {
  const { colors } = useTheme();
  const { ready, on, permission } = usePushState();
  const [wanted, setWanted] = useState<boolean | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function change(next: boolean) {
    setWanted(next);
    setNotice(null);
    const outcome = next ? await pushDevice.turnOn() : await pushDevice.turnOff();
    setWanted(null);
    setNotice(switchNotice(next, outcome));
    if (outcome === "blocked") await openPushSettings();
  }

  return (
    <>
      <ListSection>
        <ListRow
          icon="bell"
          title="Meldingen"
          accessory={
            <Switch
              value={wanted ?? on}
              disabled={!ready || wanted !== null || locked}
              onValueChange={(next) => void change(next)}
              accessibilityLabel="Meldingen"
              accessibilityHint={permission === "blocked" ? "Opent de instellingen van je telefoon" : undefined}
              trackColor={{ true: colors.success, false: colors.line }}
              style={styles.switch}
            />
          }
        />
      </ListSection>
      {notice && !on && <Notice kind="error" message={notice} />}
    </>
  );
}

function OtherDevices({ busy, setBusy }: { busy: boolean; setBusy: (busy: boolean) => void }) {
  const { ready, registrationId } = usePushState();
  const hasOther = useLiveQuery(api.push.hasOtherPhones, { registrationId });
  const stop = useStopOtherDevices();
  const [result, setResult] = useState<StopResult | null>(null);
  const code = useCodeStep();
  const inFlight = useRef(false);

  async function onPress() {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      if (!(await askConfirmation(STOP_CONFIRMATION))) return;
      setBusy(true);
      setResult(null);
      setResult(await stop(code.ask));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  const kind = result?.kind;
  const unfinished = busy || kind === "partly" || kind === "phonesLeft" || kind === "phonesFailed";
  // Meldde zich daarna weer een telefoon aan, dan klopt "uitgelogd" of "gestopt" niet meer.
  const outdated = hasOther === true && (kind === "done" || kind === "phonesStopped");
  const notice = result && !outdated && stopResultNotice(result);
  return (
    <>
      {stopButtonShown({ ready, hasOther, unfinished }) && (
        <ListSection>
          <ListRow
            icon="phone"
            title="Andere toestellen uitloggen"
            chevron={false}
            disabled={busy}
            value={busy ? "Bezig…" : null}
            onPress={() => void onPress()}
          />
        </ListSection>
      )}
      {notice && <Notice kind={notice.kind} message={notice.message} />}
      {code.open && <CodeStep onDone={code.done} />}
    </>
  );
}

// --- De codestap ------------------------------------------------------------------------

function useCodeStep() {
  const [open, setOpen] = useState(false);
  const answer = useRef<((ok: boolean) => void) | null>(null);
  const done = useCallback((ok: boolean) => {
    setOpen(false);
    answer.current?.(ok);
    answer.current = null;
  }, []);
  // Verdwijnt het scherm (uitgelogd), dan telt dat als Annuleren.
  useEffect(() => () => answer.current?.(false), []);
  const ask = () =>
    new Promise<boolean>((resolve) => {
      answer.current = resolve;
      setOpen(true);
    });
  return { open, ask, done };
}

// Clerk vraagt na tien minuten opnieuw een code voordat een sessie weg mag.
// Zoals de codestap van het inloggen (LoginScreen.tsx).
function CodeStep({ onDone }: { onDone: (ok: boolean) => void }) {
  const { colors } = useTheme();
  const { session } = useSession();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState<"send" | "check" | null>(null);
  const [message, setMessage] = useState<{ kind: "error" | "info"; text: string } | null>(null);
  const inFlight = useRef(false);

  const run = useCallback(async (what: "send" | "check", work: () => Promise<void>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(what);
    setMessage(null);
    try {
      await work();
    } catch (error) {
      setMessage({ kind: "error", text: loginErrorMessage(error) });
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  }, []);

  const send = useCallback(
    (again: boolean) =>
      run("send", async () => {
        if (!session) throw new Error("Geen sessie.");
        const { supportedFirstFactors } = await session.startVerification({ level: "first_factor" });
        const factor = supportedFirstFactors?.find((f) => f.strategy === "email_code");
        if (factor?.strategy !== "email_code") throw new Error("Geen code per mail.");
        await session.prepareFirstFactorVerification({
          strategy: "email_code",
          emailAddressId: factor.emailAddressId,
        });
        if (!again) return;
        setCode("");
        setMessage({ kind: "info", text: "Er is een nieuwe code onderweg. Alleen de nieuwste code werkt." });
      }),
    [run, session],
  );

  // Eén mail bij het openen, ook als Clerk de sessie intussen ververst.
  const sent = useRef(false);
  useEffect(() => {
    if (sent.current) return;
    sent.current = true;
    void send(false);
  }, [send]);

  const check = () =>
    run("check", async () => {
      const typed = normalizeLoginCode(code);
      if (typed === null) {
        setMessage({ kind: "error", text: "Een code bestaat uit 6 cijfers." });
        return;
      }
      const result = await session?.attemptFirstFactorVerification({ strategy: "email_code", code: typed });
      if (result?.status === "complete") onDone(true);
      else setMessage({ kind: "error", text: LOGIN_MESSAGES.generic });
    });

  return (
    <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={() => onDone(false)}>
      <SafeAreaView style={[styles.sheet, { backgroundColor: colors.bg }]}>
        <Screen underHeader>
          <Text variant="title" accessibilityRole="header">
            Vul de code in
          </Text>
          <TextField
            label="Code"
            value={code}
            onChangeText={setCode}
            keyboardType="number-pad"
            textContentType="oneTimeCode"
            autoComplete="one-time-code"
            returnKeyType="done"
            onSubmitEditing={() => void check()}
            editable={busy !== "check"}
            invalid={message?.kind === "error"}
          />
          <Button title="Verder" busy={busy === "check"} disabled={busy === "send"} onPress={() => void check()} />
          {message && <Notice kind={message.kind} message={message.text} />}
          <LinkButton title="Stuur een nieuwe code" disabled={busy !== null} onPress={() => void send(true)} />
          <LinkButton title="Annuleren" onPress={() => onDone(false)} />
        </Screen>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  block: { gap: space.m },
  sheet: { flex: 1 },
  // React Native zet een schakelaar zelf bovenaan de rij.
  switch: { alignSelf: "center" },
});
