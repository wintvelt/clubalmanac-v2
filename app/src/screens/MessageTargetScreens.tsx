import { router, Stack, useLocalSearchParams } from "expo-router";
import { StyleSheet, View } from "react-native";
import { ListRow, ListSection } from "../components/ListRow";
import { Screen } from "../components/Screen";
import { EmptyState } from "../components/States";
import { Text } from "../components/Text";
import { useSending } from "../data/pushSending";
import { messageTargetPath, sendMessagePath, type TargetList } from "../lib/groupRoutes";
import { shortList } from "../lib/pushMessage";
import { space } from "../theme";
import { NotFoundScreen } from "./NotFoundScreen";
import {
  FounderScreen,
  GROUP_TARGET,
  LoadingScreen,
  targetId,
  useTargets,
  type FounderScreenProps,
  type TargetItem,
} from "./PushMessageParts";

// WP60 §A7: waar een tik op het bericht naartoe gaat. Per soort de nieuwste,
// met "Alle …" als er meer zijn.

const LISTS = {
  films: { heading: "Films en trailers", all: "Alle films", icon: "film" },
  evenementen: { heading: "Evenementen", all: "Alle evenementen", icon: "calendar" },
  albums: { heading: "Albums", all: "Alle albums", icon: "album" },
} as const satisfies Record<TargetList, object>;
const ORDER: TargetList[] = ["films", "evenementen", "albums"];

export function MessageTargetScreen() {
  return <FounderScreen>{(props) => <Choices {...props} />}</FounderScreen>;
}

export function AllTargetsScreen() {
  const { lijst } = useLocalSearchParams<{ lijst: string }>();
  const list = ORDER.find((name) => name === lijst);
  if (!list) return <NotFoundScreen />;
  return (
    <>
      <Stack.Screen options={{ title: LISTS[list].all }} />
      <FounderScreen>{(props) => <All {...props} list={list} />}</FounderScreen>
    </>
  );
}

function useChoice({ groupId, userId }: FounderScreenProps) {
  const { draft, edit } = useSending(userId, groupId);
  return {
    selectedId: targetId(draft.target),
    choose: (item: TargetItem) => {
      // Bij een ander doel gaat de foto weer mee.
      if (item._id !== targetId(draft.target)) edit({ target: item.target, withPhoto: true });
      router.dismissTo(sendMessagePath(groupId));
    },
  };
}

function Row({ item, selected, onPress }: { item: TargetItem; selected: boolean; onPress: () => void }) {
  return <ListRow icon={item.icon} title={item.title} subtitle={item.detail} selected={selected} onPress={onPress} />;
}

function Choices(props: FounderScreenProps) {
  const targets = useTargets(props.groupId);
  const { selectedId, choose } = useChoice(props);
  if (!targets) return <LoadingScreen />;
  return (
    <Screen underHeader>
      <ListSection>
        <Row item={GROUP_TARGET} selected={selectedId === GROUP_TARGET._id} onPress={() => choose(GROUP_TARGET)} />
      </ListSection>
      {ORDER.filter((name) => targets[name].length > 0).map((name) => {
        const { items, more } = shortList(targets[name], selectedId);
        return (
          <View key={name} style={styles.section}>
            <Text variant="fieldLabel" color="muted" accessibilityRole="header">
              {LISTS[name].heading}
            </Text>
            <ListSection>
              {items.map((item) => (
                <Row key={item._id} item={item} selected={item._id === selectedId} onPress={() => choose(item)} />
              ))}
              {more && (
                <ListRow
                  icon={LISTS[name].icon}
                  title={LISTS[name].all}
                  onPress={() => router.push(messageTargetPath(props.groupId, name))}
                />
              )}
            </ListSection>
          </View>
        );
      })}
    </Screen>
  );
}

function All({ list, ...props }: FounderScreenProps & { list: TargetList }) {
  const targets = useTargets(props.groupId);
  const { selectedId, choose } = useChoice(props);
  if (!targets) return <LoadingScreen />;
  const items = targets[list];
  return (
    <Screen underHeader>
      {items.length === 0 ? (
        <EmptyState icon={LISTS[list].icon} title="Niets te kiezen" />
      ) : (
        <ListSection>
          {items.map((item) => (
            <Row key={item._id} item={item} selected={item._id === selectedId} onPress={() => choose(item)} />
          ))}
        </ListSection>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({ section: { gap: space.s } });
