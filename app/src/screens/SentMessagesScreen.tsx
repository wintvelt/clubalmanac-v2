import { StyleSheet, View } from "react-native";
import type { Id } from "../../../convex/_generated/dataModel";
import { ListSection } from "../components/ListRow";
import { Screen } from "../components/Screen";
import { EmptyState } from "../components/States";
import { Text } from "../components/Text";
import { api } from "../convexApi";
import { useLiveQuery } from "../data/useLiveQuery";
import { sentAtText } from "../lib/pushMessage";
import { size, space } from "../theme";
import { FounderScreen, GROUP_TARGET, LoadingScreen, Outcome } from "./PushMessageParts";

// WP60 §A7: wat er verstuurd is, nieuwste boven, met de uitkomst live.
export function SentMessagesScreen() {
  return <FounderScreen>{({ groupId }) => <Messages groupId={groupId} />}</FounderScreen>;
}

function Messages({ groupId }: { groupId: Id<"groups"> }) {
  const messages = useLiveQuery(api.push.list, { groupId });
  if (!messages) return <LoadingScreen />;
  const now = Date.now();
  return (
    <Screen underHeader>
      {messages.length === 0 ? (
        <EmptyState icon="bell" title="Nog geen berichten" />
      ) : (
        <ListSection>
          {messages.map((m) => (
            <View key={m._id} accessible style={styles.row}>
              <Text variant="listRow">{m.title}</Text>
              <Text variant="albumMeta" color="muted">
                {sentAtText(m.sentAt, now)} · {m.target.kind === "group" ? GROUP_TARGET.title : m.target.name}
              </Text>
              <Outcome message={m} />
            </View>
          ))}
        </ListSection>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: size.row,
    justifyContent: "center",
    gap: space.xs,
    paddingHorizontal: space.l,
    paddingVertical: space.m,
  },
});
