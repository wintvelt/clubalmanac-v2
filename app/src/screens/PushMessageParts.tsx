import { useAuth } from "@clerk/expo";
import { useAction } from "convex/react";
import { Image } from "expo-image";
import { useLocalSearchParams } from "expo-router";
import { Fragment, useEffect, useState, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import type { Id } from "../../../convex/_generated/dataModel";
import { Icon, type IconName } from "../components/Icon";
import { QueryBoundary } from "../components/QueryBoundary";
import { Screen } from "../components/Screen";
import { LoadingState } from "../components/States";
import { Text } from "../components/Text";
import { api } from "../convexApi";
import { useMyGroups } from "../data/homeGroupState";
import { useLiveQuery } from "../data/useLiveQuery";
import { coverSource } from "../lib/films";
import { newestAlbums, newestFilms, outcomeParts, type PushMessage, type PushTarget } from "../lib/pushMessage";
import { radius, size, useTheme } from "../theme";
import { AlbumCoverTile, LoadError } from "./GroupParts";
import { NotFoundScreen } from "./NotFoundScreen";

// WP60 §A7: gedeeld door Bericht sturen, Tik opent en Eerdere berichten.

export type FounderScreenProps = { groupId: Id<"groups">; userId: string };

/** Alleen voor de oprichter; een ander ziet "Niet gevonden" (invariant 1). */
export function FounderScreen({ children }: { children: (props: FounderScreenProps) => ReactNode }) {
  const { groupId } = useLocalSearchParams<{ groupId: string }>();
  const gid = String(groupId) as Id<"groups">;
  return (
    <QueryBoundary
      key={gid}
      fallback={(_error, reset) => (
        <Screen underHeader>
          <LoadError title="Laden lukt niet" onRetry={reset} />
        </Screen>
      )}
    >
      <OnlyFounder groupId={gid}>{children}</OnlyFounder>
    </QueryBoundary>
  );
}

function OnlyFounder({
  groupId,
  children,
}: {
  groupId: Id<"groups">;
  children: (props: FounderScreenProps) => ReactNode;
}) {
  const { userId } = useAuth();
  const groups = useMyGroups();
  const me = useLiveQuery(api.users.profile, {});
  if (groups === undefined || me === undefined || !userId) return <LoadingScreen />;
  const group = groups.find((g) => g._id === groupId);
  if (!group || !me || group.createdBy !== me._id) return <NotFoundScreen />;
  return <>{children({ groupId, userId })}</>;
}

export function LoadingScreen() {
  return (
    <Screen underHeader>
      <LoadingState label="Laden…" />
    </Screen>
  );
}

// --- Waar een tik naartoe kan -----------------------------------------------------------

export type TargetItem = {
  _id: string;
  target: PushTarget;
  icon: IconName;
  title: string;
  /** In de keuzelijst, bv. "Trailer · 2026". */
  detail: string | null;
  /** Op het formulier, bv. "Trailer". */
  kind: string | null;
};

export const GROUP_TARGET: TargetItem = {
  _id: "group",
  target: { kind: "group" },
  icon: "groups",
  title: "De groep",
  detail: null,
  kind: null,
};

/** De films, evenementen en albums van de groep, nieuwste eerst; undefined tijdens laden. */
export function useTargets(groupId: Id<"groups">) {
  const films = useLiveQuery(api.films.list, {});
  const events = useLiveQuery(api.settlements.listByGroup, { groupId });
  const albums = useLiveQuery(api.albums.listByGroup, { groupId });
  if (!films || !events || !albums) return undefined;
  const filmItems = newestFilms(films, groupId).map((f): TargetItem => {
    const kind = f.kind === "trailer" ? "Trailer" : "Film";
    return {
      _id: f._id,
      target: { kind: "film", id: f._id },
      icon: "film",
      title: f.title,
      detail: `${kind} · ${f.year}`,
      kind,
    };
  });
  const eventItems = events.map(
    (e): TargetItem => ({
      _id: e._id,
      target: { kind: "event", id: e._id },
      icon: "calendar",
      title: e.name,
      detail: e.period || null,
      kind: "Evenement",
    }),
  );
  const albumItems = newestAlbums(albums).map(
    (a): TargetItem => ({
      _id: a._id,
      target: { kind: "album", id: a._id },
      icon: "album",
      title: a.name,
      detail: null,
      kind: "Album",
    }),
  );
  return { films: filmItems, evenementen: eventItems, albums: albumItems, photos: { films, albums } };
}

export type Targets = NonNullable<ReturnType<typeof useTargets>>;

export const targetId = (target: PushTarget): string => (target.kind === "group" ? GROUP_TARGET._id : target.id);

/** Het gekozen doel; `undefined` als het intussen weg is. */
export function findTarget(target: PushTarget, targets: Targets): TargetItem | undefined {
  if (target.kind === "group") return GROUP_TARGET;
  const list = { film: targets.films, event: targets.evenementen, album: targets.albums }[target.kind];
  return list.find((item) => item._id === target.id);
}

/** De foto die meegaat: de omslag van de film of het album. */
export function TargetPhoto({ target, targets }: { target: PushTarget; targets: Targets }) {
  if (target.kind === "film") return <FilmThumb key={target.id} filmId={target.id as Id<"films">} />;
  const album = target.kind === "album" ? targets.photos.albums.find((a) => a._id === target.id) : undefined;
  if (!album) return null;
  return (
    <AlbumCoverTile
      albumId={album._id}
      coverPhotoId={album.coverPhotoId}
      name={album.name}
      size={size.albumTile}
      radius={radius.albumTile}
      variant="albumName"
    />
  );
}

function FilmThumb({ filmId }: { filmId: Id<"films"> }) {
  const { colors } = useTheme();
  const getCover = useAction(api.films.coverUrl);
  const [cover, setCover] = useState<{ uri: string; cacheKey: string } | null>(null);
  useEffect(() => {
    let alive = true;
    getCover({ filmId }).then(
      ({ url }) => alive && setCover(coverSource(filmId, url)),
      // Dan het icoon; de backend maakt de foto voor de melding zelf.
      () => {},
    );
    return () => {
      alive = false;
    };
  }, [filmId, getCover]);
  return (
    <View style={[styles.thumb, { backgroundColor: colors.line }]}>
      <Icon name="film" color={colors.muted} />
      {cover && <Image source={cover} style={StyleSheet.absoluteFill} contentFit="cover" accessible={false} />}
    </View>
  );
}

// --- De uitkomst (invariant 9) ----------------------------------------------------------

export function Outcome({ message }: { message: PushMessage }) {
  const parts = outcomeParts(message);
  return (
    <Text variant="albumMeta" accessibilityLiveRegion="polite">
      {parts.map((part, i) => (
        <Fragment key={part.text}>
          {i > 0 && (
            <Text variant="albumMeta" color="muted">
              {" · "}
            </Text>
          )}
          <Text variant="albumMeta" color={part.tone} style={part.tone !== "muted" && styles.strong}>
            {/* Het getal blijft bij zijn woord. */}
            {part.text.replace(/^(\d+) /, "$1\u00a0")}
          </Text>
        </Fragment>
      ))}
    </Text>
  );
}

const styles = StyleSheet.create({
  thumb: {
    width: size.albumTile,
    height: size.albumTile,
    borderRadius: radius.albumTile,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
  },
  strong: { fontWeight: "700" },
});
