import { useMutation } from "convex/react";
import { router, useIsFocused } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { StyleSheet, Switch, View } from "react-native";
import type { Id } from "../../../convex/_generated/dataModel";
import { Button } from "../components/Button";
import { ListRow, ListSection } from "../components/ListRow";
import { Notice } from "../components/Notice";
import { QueryBoundary } from "../components/QueryBoundary";
import { Screen } from "../components/Screen";
import { SmallButton } from "../components/SmallButton";
import { Text } from "../components/Text";
import { TextField } from "../components/TextField";
import { api } from "../convexApi";
import { askConfirmation } from "../data/confirm";
import { useSending, type SendCall } from "../data/pushSending";
import { useLiveQuery } from "../data/useLiveQuery";
import { messageTargetPath, sentMessagesPath } from "../lib/groupRoutes";
import {
  messageProblem,
  photoPossible,
  pushRefusal,
  reachText,
  refusalText,
  sendConfirmation,
  type PushTarget,
} from "../lib/pushMessage";
import { SLOW_MS } from "../lib/pushSend";
import { size, space, useTheme } from "../theme";
import {
  findTarget,
  FounderScreen,
  LoadingScreen,
  Outcome,
  TargetPhoto,
  useTargets,
  type FounderScreenProps,
  type Targets,
} from "./PushMessageParts";

// WP60 §A7: de oprichter stuurt een bericht aan de leden. Het concept en de
// verzending staan in data/pushSending.ts, de regels in lib/pushSend.ts.
export function SendMessageScreen() {
  return <FounderScreen>{(props) => <Loaded {...props} />}</FounderScreen>;
}

function Loaded(props: FounderScreenProps) {
  const targets = useTargets(props.groupId);
  const reach = useLiveQuery(api.push.reach, { groupId: props.groupId });
  const sending = useSending(props.userId, props.groupId);
  if (!targets || !reach || !sending.loaded) return <LoadingScreen />;
  return <Form groupId={props.groupId} targets={targets} reach={reach} sending={sending} />;
}

/** Zoals de backend een doel krijgt; de ids komen uit zijn eigen lijsten. */
const targetArg = (target: PushTarget) =>
  target as
    | { kind: "film"; id: Id<"films"> }
    | { kind: "album"; id: Id<"albums"> }
    | { kind: "event"; id: Id<"settlements"> }
    | { kind: "group" };

type Problem = { action: "send" | "test"; field: "title" | "body"; text: string };

function Form({
  groupId,
  targets,
  reach,
  sending,
}: {
  groupId: Id<"groups">;
  targets: Targets;
  reach: { members: number; reachable: number };
  sending: ReturnType<typeof useSending>;
}) {
  const { colors } = useTheme();
  const { draft, send, edit, step } = sending;
  const mutate = useMutation(api.push.send);
  const test = useTest(groupId);
  const [problem, setProblem] = useState<Problem | null>(null);
  const focused = useIsFocused();

  const target = findTarget(draft.target, targets);
  const withPhoto = photoPossible(draft.target, targets.photos);
  const busy = send.step === "sending";
  const locked = send.step !== "editing";

  // Verstuurd: naar de lijst, ook als het antwoord pas later kwam.
  const sent = send.step === "sent";
  useEffect(() => {
    if (!sent || !focused) return;
    step({ type: "again" });
    router.push(sentMessagesPath(groupId));
  }, [sent, focused]); // eslint-disable-line react-hooks/exhaustive-deps

  const call: SendCall = (attempt) => mutate({ groupId, ...attempt, target: targetArg(attempt.target) });

  function change(next: Parameters<typeof edit>[0]) {
    setProblem(null);
    edit(next);
  }

  /** Waar als de tekst klopt; anders staat de melding onder de knop. */
  function checked(action: "send" | "test"): boolean {
    const code = messageProblem(draft);
    setProblem(
      code && { action, field: code.startsWith("TITLE") ? "title" : "body", text: refusalText(code, action) },
    );
    return code === null;
  }

  async function onSend() {
    if (send.step !== "editing" || !checked("send")) return;
    const opened = step({ type: "confirmOpened", attempt: sending.attempt(withPhoto && draft.withPhoto) });
    if (opened.step !== "confirming") return;
    if (!(await askConfirmation(sendConfirmation(reach.reachable, opened.afterUnknown)))) {
      step({ type: "cancelled" });
      return;
    }
    if (step({ type: "confirmed" }).step === "sending") await sending.run(call, false);
  }

  function onRetry() {
    if (step({ type: "retry" }).step === "sending") void sending.run(call, true);
  }

  function onTest() {
    if (!checked("test")) return;
    void test.run({ ...draft, withPhoto: withPhoto && draft.withPhoto });
  }

  const refusal = problem?.action === "send" ? problem.text : send.step === "editing" ? send.refusal : null;
  const testRefusal = problem?.action === "test" ? problem.text : test.message;
  return (
    // Een melding onder de knop komt in beeld, ook op een klein scherm.
    <Screen underHeader keepEndInView={refusal !== null || send.step === "unknown"}>
      <TextField
        label="Titel"
        value={draft.title}
        onChangeText={(title) => change({ title })}
        editable={!locked}
        invalid={problem?.field === "title"}
        returnKeyType="next"
      />
      <TextField
        label="Bericht"
        value={draft.body}
        onChangeText={(body) => change({ body })}
        editable={!locked}
        invalid={problem?.field === "body"}
        multiline
        scrollEnabled={false}
        minHeight={size.field * 1.5}
      />
      <View style={styles.part}>
        <Text variant="fieldLabel" accessibilityRole="header">
          Tik opent
        </Text>
        <ListSection>
          <ListRow
            icon={target?.icon ?? "alert"}
            title={target?.title ?? "Niet meer te vinden"}
            subtitle={target?.kind}
            hint="Tik opent"
            disabled={locked}
            onPress={() => router.push(messageTargetPath(groupId))}
          />
          {withPhoto && (
            <View style={styles.photo}>
              <TargetPhoto target={draft.target} targets={targets} />
              <Text style={styles.photoLabel}>Foto meesturen</Text>
              <Switch
                value={draft.withPhoto}
                disabled={locked}
                onValueChange={(on) => change({ withPhoto: on })}
                accessibilityLabel="Foto meesturen"
                trackColor={{ true: colors.success, false: colors.line }}
                style={styles.switch}
              />
            </View>
          )}
        </ListSection>
      </View>
      <Text variant="meta" color="muted">
        {reachText(reach)}
      </Text>
      <Button
        title="Proef naar mijn telefoon"
        variant="secondary"
        founder
        busy={test.busy}
        disabled={locked}
        onPress={onTest}
      />
      {testRefusal && <Notice kind="error" message={testRefusal} />}
      {test.messageId && (
        <QueryBoundary fallback={() => null}>
          <TestOutcome messageId={test.messageId} />
        </QueryBoundary>
      )}
      {send.step === "unknown" ? (
        <Notice kind="error" message="Geen antwoord. Je bericht is misschien al verstuurd.">
          <View style={styles.choices}>
            <SmallButton title="Opnieuw proberen" icon="refresh" onPress={onRetry} />
            <SmallButton title="Tekst aanpassen" icon="edit" onPress={() => step({ type: "edit" })} />
          </View>
        </Notice>
      ) : (
        <Button
          title="Versturen"
          busyTitle="Versturen…"
          founder
          busy={busy}
          disabled={reach.reachable === 0}
          onPress={() => void onSend()}
        />
      )}
      {refusal && <Notice kind="error" message={refusal} />}
      <ListSection>
        <ListRow icon="history" title="Eerdere berichten" onPress={() => router.push(sentMessagesPath(groupId))} />
      </ListSection>
    </Screen>
  );
}

function TestOutcome({ messageId }: { messageId: Id<"pushMessages"> }) {
  const message = useLiveQuery(api.push.get, { messageId });
  return message ? <Outcome message={message} /> : null;
}

// De proef: geen bevestiging en niets te bewaren; hij gaat alleen naar de
// oprichter zelf.
function useTest(groupId: Id<"groups">) {
  const mutate = useMutation(api.push.sendTest);
  const [state, setState] = useState<{
    busy: boolean;
    messageId: Id<"pushMessages"> | null;
    message: string | null;
  }>({ busy: false, messageId: null, message: null });
  const latest = useRef(0);
  const running = useRef(false);

  async function run({ target, title, body, withPhoto }: { title: string; body: string; target: PushTarget; withPhoto: boolean }) {
    if (running.current) return;
    running.current = true;
    const mine = ++latest.current;
    const show = (next: Partial<typeof state>) => {
      if (mine !== latest.current) return;
      running.current = false;
      setState({ busy: false, messageId: null, message: null, ...next });
    };
    setState({ busy: true, messageId: null, message: null });
    const noAnswer = { message: "Geen antwoord. Kijk of de proef binnenkomt." };
    const slow = setTimeout(() => show(noAnswer), SLOW_MS);
    try {
      show({ messageId: await mutate({ groupId, title, body, target: targetArg(target), withPhoto }) });
    } catch (error) {
      const text = pushRefusal(error, "test");
      show(text === null ? noAnswer : { message: text });
    } finally {
      clearTimeout(slow);
    }
  }
  return { ...state, run };
}

const styles = StyleSheet.create({
  part: { gap: space.s },
  photo: {
    minHeight: size.row,
    flexDirection: "row",
    alignItems: "center",
    gap: space.m,
    paddingHorizontal: space.l,
    paddingVertical: space.s,
  },
  photoLabel: { flex: 1 },
  // React Native zet een schakelaar zelf bovenaan de rij.
  switch: { alignSelf: "center" },
  choices: { gap: space.s, marginTop: space.s },
});
