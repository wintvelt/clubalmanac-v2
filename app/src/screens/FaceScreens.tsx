import { useMutation } from "convex/react";
import { ConvexError } from "convex/values";
import type { FunctionReturnType } from "convex/server";
import { router, Stack, useIsFocused, useLocalSearchParams } from "expo-router";
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
  type RefObject,
} from "react";
import { Alert, FlatList, StyleSheet, Switch, useWindowDimensions, View } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import type { Id } from "../../../convex/_generated/dataModel";
import { Button } from "../components/Button";
import { FounderKey } from "../components/FounderButton";
import { Icon } from "../components/Icon";
import { ListRow, ListSection } from "../components/ListRow";
import { AnimatedPressable, PressShade, usePressMotion } from "../components/Motion";
import { Notice } from "../components/Notice";
import { PhotoImage } from "../components/Photo";
import { QueryBoundary } from "../components/QueryBoundary";
import { Screen } from "../components/Screen";
import { SegmentedTabs } from "../components/SegmentedTabs";
import { SmallButton } from "../components/SmallButton";
import { EmptyState, LoadingState } from "../components/States";
import { Text } from "../components/Text";
import { VideoBadge } from "../components/VideoPlayer";
import { api } from "../convexApi";
import { useMyGroups } from "../data/homeGroupState";
import { useLiveQuery } from "../data/useLiveQuery";
import {
  clusterCountText,
  consentRow,
  faceRefusal,
  groupFaceView,
  photoCount,
  photosOfCountText,
  photosOfPages,
  type PhotosOfAnswer,
  type PhotosOfList,
} from "../lib/faces";
import { memberActions, type Role } from "../lib/groupAdmin";
import { consentPath, personPath, personPhotoPath, sortFacesPath, type FaceBase } from "../lib/groupRoutes";
import { formatPhotoDate } from "../lib/photos";
import { videoLabel } from "../lib/videos";
import { size, space, useTheme } from "../theme";
import { columnsFor } from "./AlbumScreen";
import { FaceCrop, MemberPickerSheet, type Target } from "./FaceParts";
import { LoadError } from "./GroupParts";
import { useMemberActions } from "./MemberActions";
import { ActionsButton } from "./PhotoMenu";

// WP50: de schermen van gezichtsherkenning. Spec:
// docs/work-packages/WP50-gezichten-app.md (besluiten 1, 3, 4, 7; A-invarianten
// 2, 10-13). Niets hiervan op het web (C7): de routes hebben een `.web.tsx`
// met NotOnWebScreen, en Profiel en Bewerk groep tonen de rij en de schakelaar
// daar niet.

type Status = { kind: "error" | "success" | "info"; title: string; message?: string } | null;

function confirm(title: string, message: string, verb: string): Promise<boolean> {
  return new Promise((resolve) => {
    Alert.alert(
      title,
      message,
      [
        { text: "Annuleren", style: "cancel", onPress: () => resolve(false) },
        { text: verb, style: "destructive", onPress: () => resolve(true) },
      ],
      // WP42 A2: op Android sluit terug of ernaast tikken de vraag, als Annuleren.
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}

function StatusNotice({ status }: { status: Status }) {
  return status ? <Notice kind={status.kind} title={status.title} message={status.message} /> : null;
}

// --- De rij in Profiel (besluit 1, antwoord 6) ----------------------------------------------

/**
 * Het blok met Uitnodigingen (`children`), met direct daaronder de rij
 * "Gezichtsherkenning" en de stand: als een van je groepen het aan heeft of
 * je toestemming aan staat. Een eigen grens: lukt het lezen niet, dan valt
 * alleen deze rij weg.
 */
export function InvitesAndFacesSection({ children }: { children: ReactNode }) {
  return (
    <QueryBoundary fallback={() => <ListSection>{children}</ListSection>}>
      <InvitesAndFacesContent>{children}</InvitesAndFacesContent>
    </QueryBoundary>
  );
}

function InvitesAndFacesContent({ children }: { children: ReactNode }) {
  const myGroups = useMyGroups();
  const consent = useLiveQuery(api.faces.myConsent, {});
  const row = consentRow({ myGroups, consent });
  return (
    <ListSection>
      {children}
      {row.visible && (
        <ListRow title="Gezichtsherkenning" icon="user" value={row.value} onPress={() => router.push(consentPath())} />
      )}
    </ListSection>
  );
}

// --- Het toestemmingsscherm (A-invariant 10) ----------------------------------------------

export function ConsentScreen() {
  return (
    <QueryBoundary
      fallback={(_error, reset) => (
        <Screen underHeader>
          <LoadError title="Gezichtsherkenning laden lukt niet" onRetry={reset} />
        </Screen>
      )}
    >
      <ConsentContent />
    </QueryBoundary>
  );
}

function ConsentContent() {
  const { colors } = useTheme();
  const me = useLiveQuery(api.users.profile, {});
  const consent = useLiveQuery(api.faces.myConsent, {});
  const myGroups = useMyGroups();
  const setConsent = useMutation(api.faces.setConsent);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(null);
  const inFlight = useRef(false);

  if (consent === undefined || me === undefined) {
    return (
      <Screen underHeader>
        <LoadingState label="Laden…" />
      </Screen>
    );
  }
  const anyOn = myGroups?.some((g) => g.faceRecognition === true) ?? false;

  const change = async (on: boolean) => {
    // Alleen een echte wijziging, en één tegelijk.
    if (inFlight.current || on === consent) return;
    setStatus(null);
    if (!on) {
      const ok = await confirm(
        "Gezichtsherkenning uitzetten?",
        "De app wist meteen wat hij van je gezicht weet, en op welke foto's je staat. Dat is niet terug te draaien.",
        "Uitzetten",
      );
      if (!ok) return;
    }
    inFlight.current = true;
    setBusy(true);
    try {
      await setConsent({ on });
      setStatus(
        on
          ? { kind: "success", title: "Gezichtsherkenning staat aan" }
          : {
              kind: "success",
              title: "Gezichtsherkenning staat uit",
              message: "Wat de app van je gezicht wist, is gewist.",
            },
      );
    } catch (error) {
      const r = faceRefusal(error, { action: "setConsent", by: "self", withFace: false, name: null });
      setStatus({ kind: "error", title: r.title, message: r.message });
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  return (
    <Screen underHeader>
      <View style={styles.group}>
        <ListSection>
          <View style={styles.switchRow}>
            <Text variant="listRow" style={styles.flex}>
              Herken mij op foto's
            </Text>
            <Switch
              value={consent}
              disabled={busy}
              onValueChange={(on) => void change(on)}
              accessibilityLabel="Herken mij op foto's"
              trackColor={{ true: colors.success, false: colors.line }}
            />
          </View>
        </ListSection>
        <StatusNotice status={status} />
        <Text variant="meta" color="muted">
          Leden van je groepen zien op welke foto's je staat. Zet je dit uit, dan wist de app meteen wat hij van je
          gezicht weet.
        </Text>
        <Text variant="meta" color="muted">
          De app herkent je pas nadat je jezelf een paar keer aanwees, met "Dit ben ik…" bij een foto.
        </Text>
      </View>
      {consent && anyOn && me && (
        <QueryBoundary fallback={() => null}>
          <MyPhotosRow userId={me._id} />
        </QueryBoundary>
      )}
    </Screen>
  );
}

// WP57 A5: het aantal uit dezelfde keten, met een doel van één pagina:
// exact als alles er is, anders met een plus (nooit te laag).
function MyPhotosRow({ userId }: { userId: Id<"users"> }) {
  const photos = usePhotosOf(userId, undefined);
  return (
    <>
      {photos.probes}
      <ListSection>
        <ListRow
          title="Foto's waarop ik sta"
          icon="photos"
          value={photosOfCountText(photos.list)}
          onPress={() => router.push(personPath({ kind: "profile" }, userId))}
        />
      </ListSection>
    </>
  );
}

// --- De schakelaar in Bewerk groep (besluit 7, A-invariant 11) ------------------------------

/** Alleen voor de oprichter; werkt meteen, los van Bewaar. */
export function FaceSwitchBlock({
  groupId,
  group,
  me,
}: {
  groupId: Id<"groups">;
  group: { createdBy: string; faceRecognition?: boolean };
  me: Id<"users">;
}) {
  const { colors } = useTheme();
  const setSwitch = useMutation(api.groups.setFaceRecognition);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(null);
  const inFlight = useRef(false);
  if (!groupFaceView({ me, group }).faceSwitch) return null;
  const on = group.faceRecognition === true;

  const change = async (next: boolean) => {
    if (inFlight.current || next === on) return;
    setStatus(null);
    if (!next) {
      const ok = await confirm(
        "Gezichtsherkenning uitzetten?",
        "De groepjes en de automatische herkenning in deze groep vervallen. Wat met de hand is aangewezen, blijft.",
        "Uitzetten",
      );
      if (!ok) return;
    }
    inFlight.current = true;
    setBusy(true);
    try {
      await setSwitch({ groupId, on: next });
      setStatus(
        next
          ? {
              kind: "success",
              title: "Gezichtsherkenning staat aan",
              message: "Het duurt even voor er gezichten te zien zijn.",
            }
          : { kind: "success", title: "Gezichtsherkenning staat uit" },
      );
    } catch (error) {
      const r = faceRefusal(error, { action: "setFaceRecognition", by: "founder", withFace: false, name: null });
      setStatus({ kind: "error", title: r.title, message: r.message });
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  return (
    <View style={styles.group}>
      <ListSection>
        <View style={styles.switchRow}>
          <Text variant="listRow" style={styles.flex}>
            Gezichtsherkenning
          </Text>
          <FounderKey />
          <Switch
            value={on}
            disabled={busy}
            onValueChange={(next) => void change(next)}
            accessibilityLabel="Gezichtsherkenning, alleen de oprichter"
            trackColor={{ true: colors.success, false: colors.line }}
          />
        </View>
      </ListSection>
      <StatusNotice status={status} />
      <Text variant="meta" color="muted">
        Leden die het zelf aanzetten, zien op welke foto's ze staan. Alleen de oprichter zet dit aan of uit.
      </Text>
    </View>
  );
}

// --- "Foto's met …" (besluit 3, A-invariant 13, C1) -----------------------------------------

type PhotosOfPage = FunctionReturnType<typeof api.faces.photosOfPage>;
export type PersonPhoto = PhotosOfPage["page"][number];

const GAP = 2;

// WP57: zoveel foto's per pagina van `photosOfPage` (het maximum van de backend).
export const PHOTOS_OF_STEP = 100;

type PhotosOfChain = { key: string; limit: number; pages: (PhotosOfAnswer<PersonPhoto> | undefined)[] };

/**
 * WP57 (invarianten 1-3, A1-A3): de foto's van een lid via `photosOfPage`,
 * stap voor stap. Elke pagina is een eigen live query (een probe, die
 * `probes` moet tekenen); pagina k+1 begint waar pagina k nu eindigt
 * (`photosOfPages`). Een nieuwe lijst pas als elke pagina een antwoord heeft
 * op zijn huidige cursor; tot dan blijft de vorige staan. `loadMore` verhoogt
 * het doel met een stap, pas als de huidige stap binnen is.
 */
export function usePhotosOf(userId: Id<"users">, groupId: Id<"groups"> | undefined) {
  const key = `${userId}/${groupId ?? ""}`;
  const [chain, setChain] = useState<PhotosOfChain>({ key, limit: PHOTOS_OF_STEP, pages: [] });
  // Een ander lid of een andere groep: een nieuwe keten, nooit pagina's van de vorige.
  const own = chain.key === key ? chain : { key, limit: PHOTOS_OF_STEP, pages: [] };
  if (chain.key !== key) setChain(own);
  const { cursors, list: fresh } = useMemo(
    () => photosOfPages({ pages: own.pages, limit: own.limit }),
    [own.pages, own.limit],
  );
  const last = useRef<{ key: string; list: PhotosOfList<PersonPhoto> } | null>(null);
  if (fresh) last.current = { key, list: fresh };
  const list = last.current?.key === key ? last.current.list : null;

  const onAnswer = useCallback((chainKey: string, index: number, answer: PhotosOfAnswer<PersonPhoto>) => {
    setChain((c) => {
      if (c.key !== chainKey) return c;
      const before = c.pages[index];
      if (before && before.cursor === answer.cursor && before.value === answer.value) return c;
      const pages = c.pages.slice();
      pages[index] = answer;
      return { ...c, pages };
    });
  }, []);

  const ready = fresh !== null;
  // De stand van nu, voor `loadMore`: die blijft dezelfde functie, zodat een
  // effect dat hem aanroept niet opnieuw draait omdat er geladen wordt (S1).
  const now = useRef({ key, ready, list, limit: own.limit });
  now.current = { key, ready, list, limit: own.limit };
  // Een vraag om meer tijdens een live verversing komt daarna (anders blijft
  // het eind van het raster staan tot je opnieuw scrolt).
  const wanted = useRef(false);
  const loadMore = useCallback(() => {
    const { key: k, ready: r, list: l, limit } = now.current;
    // Nog geen lijst: de eerste stap komt vanzelf. Klaar: er is niets meer.
    if (l === null || l.isDone) return;
    const loaded = l.items.length;
    if (!r) {
      // Laadt de gevraagde stap nog, dan is deze vraag al onderweg: per vraag één stap.
      if (limit <= loaded) wanted.current = true;
      return;
    }
    wanted.current = false;
    setChain((c) =>
      c.key !== k || c.limit !== limit ? c : { ...c, limit: Math.max(c.limit, loaded) + PHOTOS_OF_STEP },
    );
  }, []);
  useEffect(() => {
    if (ready && wanted.current) loadMore();
  }, [ready, loadMore]);

  const probes = cursors.map((cursor, index) => (
    <PhotosOfPageProbe
      key={index}
      chainKey={key}
      index={index}
      cursor={cursor}
      userId={userId}
      groupId={groupId}
      onAnswer={onAnswer}
    />
  ));
  return { list, loadingMore: list !== null && !list.isDone && !ready, loadMore, probes };
}

/** Eén pagina van de keten; tekent niets en meldt zijn antwoord met de cursor erbij. */
function PhotosOfPageProbe({
  chainKey,
  index,
  cursor,
  userId,
  groupId,
  onAnswer,
}: {
  chainKey: string;
  index: number;
  cursor: string | null;
  userId: Id<"users">;
  groupId: Id<"groups"> | undefined;
  onAnswer: (chainKey: string, index: number, answer: PhotosOfAnswer<PersonPhoto>) => void;
}) {
  const value = useLiveQuery(api.faces.photosOfPage, {
    userId,
    ...(groupId ? { groupId } : {}),
    paginationOpts: { numItems: PHOTOS_OF_STEP, cursor },
  });
  useEffect(() => {
    if (value !== undefined) onAnswer(chainKey, index, { cursor, value });
  }, [chainKey, index, cursor, value, onAnswer]);
  return null;
}

/** De plek van "Foto's met …" uit de route: de groep, Mijn foto's of Profiel. */
export function useFaceBase(kind: "group" | "mine" | "profile"): FaceBase {
  const { groupId } = useLocalSearchParams<{ groupId?: string }>();
  return useMemo(() => (kind === "group" ? { kind, groupId: String(groupId) } : { kind }), [kind, groupId]);
}

export function personTitle(isMe: boolean, name: string | undefined): string {
  if (isMe) return "Foto's met jou";
  return name ? `Foto's met ${name}` : "Foto's";
}

export function PersonPhotosScreen({ kind }: { kind: "group" | "mine" | "profile" }) {
  const { userId, naam } = useLocalSearchParams<{ userId: string; naam?: string }>();
  const base = useFaceBase(kind);
  const uid = String(userId) as Id<"users">;
  return (
    <QueryBoundary
      key={uid}
      fallback={(_error, reset) => (
        <Screen underHeader>
          <LoadError title="Deze foto's laden lukt niet" onRetry={reset} />
        </Screen>
      )}
    >
      <PersonPhotosContent base={base} userId={uid} name={naam ? String(naam) : undefined} />
    </QueryBoundary>
  );
}

function PersonPhotosContent({ base, userId, name }: { base: FaceBase; userId: Id<"users">; name?: string }) {
  const { colors } = useTheme();
  const { width } = useWindowDimensions();
  const me = useLiveQuery(api.users.profile, {});
  const myGroups = useMyGroups();
  const group = base.kind === "group" ? myGroups?.find((g) => g._id === base.groupId) : undefined;
  // Alleen "In <groep>" als je uit een groep komt met de schakelaar aan.
  const groupOn = group?.faceRecognition === true;
  const [where, setWhere] = useState<"group" | "all">("group");
  const inGroup = groupOn && where === "group";
  const isMe = me?._id === userId;
  const title = personTitle(isMe, name);

  const columns = columnsFor(width);
  const tile = Math.floor((width - GAP * (columns - 1)) / columns);

  return (
    <SafeAreaView edges={["left", "right"]} style={[styles.flex, { backgroundColor: colors.bg }]}>
      <Stack.Screen options={{ title }} />
      {base.kind === "group" && group && (
        <MemberActionsHeader
          groupId={group._id}
          groupName={group.name}
          founderId={group.createdBy}
          userId={userId}
          name={name ?? null}
        />
      )}
      {/* Zonder groep met de schakelaar aan alleen "Overal", zonder balk (A-invariant 13). */}
      {myGroups === undefined && base.kind === "group" ? (
        <LoadingState label="Foto's laden…" />
      ) : (
        <QueryBoundary
          key={inGroup ? "groep" : "overal"}
          fallback={(_error, reset) => (
            <View style={styles.column}>
              <LoadError title="Deze foto's laden lukt niet" onRetry={reset} />
            </View>
          )}
        >
          <PersonGrid
            base={base}
            userId={userId}
            name={name}
            isMe={isMe}
            groupId={inGroup && base.kind === "group" ? (base.groupId as Id<"groups">) : undefined}
            columns={columns}
            tile={tile}
            header={
              groupOn && group ? (
                <View style={[styles.column, styles.header]}>
                  <SegmentedTabs
                    tabs={[
                      { key: "group", title: `In ${group.name}` },
                      { key: "all", title: "Overal" },
                    ]}
                    selected={where}
                    onSelect={setWhere}
                  />
                </View>
              ) : (
                <View style={styles.headerSpace} />
              )
            }
          />
        </QueryBoundary>
      )}
    </SafeAreaView>
  );
}

function PersonGrid({
  base,
  userId,
  name,
  isMe,
  groupId,
  columns,
  tile,
  header,
}: {
  base: FaceBase;
  userId: Id<"users">;
  name?: string;
  isMe: boolean;
  groupId?: Id<"groups">;
  columns: number;
  tile: number;
  header: ReactElement;
}) {
  const chain = usePhotosOf(userId, groupId);
  const photos = chain.list?.items;
  return (
    <>
      {chain.probes}
      <FlatList
        key={columns}
        data={photos ?? []}
        numColumns={columns}
        keyExtractor={(p) => p.photo._id}
        columnWrapperStyle={columns > 1 ? { gap: GAP } : undefined}
        contentContainerStyle={styles.list}
        ItemSeparatorComponent={Separator}
        ListHeaderComponent={header}
        ListEmptyComponent={
          <View style={styles.column}>
            {photos === undefined ? (
              <LoadingState label="Foto's laden…" />
            ) : (
              <EmptyState
                icon="photos"
                title={isMe ? "Nog geen foto's met jou" : name ? `Nog geen foto's met ${name}` : "Nog geen foto's"}
              />
            )}
          </View>
        }
        renderItem={({ item }) => (
          <PersonTile
            item={item}
            size={tile}
            onPress={() =>
              router.push(personPhotoPath(base, userId, item.photo._id, { inGroup: groupId !== undefined, name }))
            }
          />
        )}
        // WP57 A3: aan het eind het doel hoger.
        onEndReached={chain.loadMore}
        onEndReachedThreshold={1.5}
        ListFooterComponent={photos && photos.length > 0 && chain.loadingMore ? <LoadingState /> : undefined}
        initialNumToRender={columns * 6}
        windowSize={5}
        removeClippedSubviews
      />
    </>
  );
}

function Separator() {
  return <View style={{ height: GAP }} />;
}

function PersonTile({ item, size: tile, onPress }: { item: PersonPhoto; size: number; onPress: () => void }) {
  const { photo } = item;
  const press = usePressMotion("tile");
  return (
    <AnimatedPressable
      accessibilityRole="button"
      accessibilityLabel={
        photo.video ? videoLabel(formatPhotoDate(photo), photo.video.durationMs) : `Foto van ${formatPhotoDate(photo)}`
      }
      onPress={press.withRelease(onPress)}
      onPressIn={press.onPressIn}
      onPressOut={press.onPressOut}
      style={[{ width: tile, height: tile }, press.style]}
    >
      <PhotoImage
        photoId={photo._id}
        format="klein"
        exifOrientation={photo.exifOrientation}
        hasFormats={photo.hasFormats}
        box={{ width: tile, height: tile }}
        retryPress={press}
      />
      {photo.video && <VideoBadge durationMs={photo.video.durationMs} />}
      <PressShade style={press.shadeStyle} />
    </AnimatedPressable>
  );
}

/**
 * C1 (a): wat een admin bij dit lid mag (rol, oprichter, uit de groep
 * halen), onder Acties in de kop, met de melding bovenaan.
 */
function MemberActionsHeader({
  groupId,
  groupName,
  founderId,
  userId,
  name,
}: {
  groupId: Id<"groups">;
  groupName: string;
  founderId: string;
  userId: Id<"users">;
  name: string | null;
}) {
  return (
    <QueryBoundary fallback={() => null}>
      <MemberActionsHeaderContent
        groupId={groupId}
        groupName={groupName}
        founderId={founderId}
        userId={userId}
        name={name}
      />
    </QueryBoundary>
  );
}

function MemberActionsHeaderContent({
  groupId,
  groupName,
  founderId,
  userId,
  name,
}: {
  groupId: Id<"groups">;
  groupName: string;
  founderId: string;
  userId: Id<"users">;
  name: string | null;
}) {
  const members = useLiveQuery(api.groups.listMembers, { groupId });
  const me = useLiveQuery(api.users.profile, {});
  const { status, busy, openMenu } = useMemberActions(groupId, groupName);
  const myRole = members?.find((m) => m.membership.userId === me?._id)?.membership.role;
  const target = members?.find((m) => m.membership.userId === userId);
  const actions =
    me && myRole && target
      ? memberActions({ me: me._id, role: myRole, founderId }, { userId, role: target.membership.role as Role })
      : [];
  return (
    <>
      <Stack.Screen
        options={{
          headerRight:
            actions.length > 0
              ? () => (
                  <ActionsButton
                    accessibilityLabel="Acties voor dit lid"
                    onPress={() => {
                      if (!busy) openMenu(actions, { userId, name });
                    }}
                  />
                )
              : undefined,
        }}
      />
      {(status || busy) && (
        <View style={[styles.column, styles.statusTop]}>
          {busy ? (
            <Text variant="meta" color="muted" accessibilityLiveRegion="polite">
              Bezig…
            </Text>
          ) : (
            status && <Notice kind={status.kind} message={status.text} />
          )}
        </View>
      )}
    </>
  );
}

// --- De rij in Leden (besluit 4, G1) ----------------------------------------------------------

/**
 * "Gezichten indelen" met de sleutel en het aantal groepjes uit
 * `faces.clusterCount` (een lichte telling, "99+"). Een eigen grens: lukt het
 * tellen niet, dan de rij zonder getal.
 */
export function SortFacesRow({ groupId }: { groupId: Id<"groups"> }) {
  const row = (value: string | null) => (
    <ListSection>
      <ListRow
        title="Gezichten indelen"
        icon="groups"
        accessory={<FounderKey />}
        value={value}
        onPress={() => router.push(sortFacesPath(groupId))}
      />
    </ListSection>
  );
  return (
    <QueryBoundary fallback={() => row(null)}>
      <SortFacesRowContent groupId={groupId} row={row} />
    </QueryBoundary>
  );
}

function SortFacesRowContent({ groupId, row }: { groupId: Id<"groups">; row: (value: string | null) => ReactElement }) {
  const count = useLiveQuery(api.faces.clusterCount, { groupId });
  return row(count ? clusterCountText(count) : null);
}

// --- Gezichten indelen (besluit 4, A-invariant 12) -------------------------------------------

type Cluster = FunctionReturnType<typeof api.faces.clusterSummaries>["page"][number];

// G1 (WP53): zoveel kaarten per stap; meer bij het doorscrollen.
const CLUSTER_STEP = 20;

const CROP = 56;

export function SortFacesScreen() {
  const { groupId } = useLocalSearchParams<{ groupId: string }>();
  const gid = String(groupId) as Id<"groups">;
  return (
    <QueryBoundary
      key={gid}
      fallback={(_error, reset) => (
        <Screen underHeader>
          <LoadError title="De gezichten laden lukt niet" onRetry={reset} />
        </Screen>
      )}
    >
      <SortFacesContent groupId={gid} />
    </QueryBoundary>
  );
}

function SortFacesContent({ groupId }: { groupId: Id<"groups"> }) {
  const group = useLiveQuery(api.groups.getWithCover, { groupId });
  const me = useLiveQuery(api.users.profile, {});
  if (group === undefined || me === undefined) {
    return (
      <Screen underHeader>
        <LoadingState label="Laden…" />
      </Screen>
    );
  }
  const view = group && me ? groupFaceView({ me: me._id, group }) : null;
  // Geen oprichter meer, of de schakelaar staat uit: zeggen, met de weg terug.
  if (!view?.sortFaces || !me) {
    return (
      <Screen underHeader>
        <Notice
          kind="error"
          title={view?.faceSwitch ? "Gezichtsherkenning staat uit" : "Dat kan alleen de oprichter"}
          message={
            view?.faceSwitch
              ? "Zet het aan bij Bewerk groep om gezichten in te delen."
              : "Misschien is iemand anders net oprichter geworden."
          }
        />
        <Button title="Terug" variant="secondary" icon="back" onPress={() => router.back()} />
      </Screen>
    );
  }
  return <Clusters groupId={groupId} me={me._id} />;
}

type CardEntry = { cluster: Cluster; card: { photos: number; sample: Cluster["samples"] } };
type Outcome = { status: NonNullable<Status>; outcome: string | null };

function Clusters({ groupId, me }: { groupId: Id<"groups">; me: Id<"users"> }) {
  const { colors } = useTheme();
  // G1: `faces.clusterSummaries`, per stap. Eén live query die groeit (zoals
  // Mijn foto's): de lijst verschuift niet tussen pagina's, en tijdens het
  // laden van de volgende stap blijft de vorige staan. Alleen het toegangspad
  // (useLiveQuery) leest live data (WP15a invariant 6).
  const [limit, setLimit] = useState(CLUSTER_STEP);
  const result = useLiveQuery(api.faces.clusterSummaries, {
    groupId,
    paginationOpts: { numItems: limit, cursor: null },
  });
  const last = useRef<NonNullable<typeof result> | null>(null);
  if (result !== undefined) last.current = result;
  const clusters = last.current?.page;
  const fresh = result !== undefined;
  const isDone = last.current?.isDone ?? false;
  const loadMore = () => {
    if (fresh && !isDone) setLimit((l) => (l === limit ? l + CLUSTER_STEP : l));
  };
  // "Dit is…": voor welk groepje het blad met de lidkeuze open is.
  const [choosing, setChoosing] = useState<{ cluster: Cluster; photos: number } | null>(null);
  const assignCluster = useMutation(api.faces.assignCluster);
  const markNotMember = useMutation(api.faces.markNotMember);
  // design.md §6 "Bezig na een tik": per kaart wat er loopt. De andere kaarten
  // blijven te gebruiken: elke handeling is een eigen transactie in de backend.
  const [running, setRunning] = useState<Record<string, Running>>({});
  const runningRef = useRef<Record<string, Running>>({});
  // Besluit Wouter (fix-cyclus 5): een kaart blijft na een gelukte handeling op
  // zijn plek staan, met aan wie hij is toegewezen en zonder knoppen, tot je
  // het scherm verlaat of ververst. De backend haalt hem meteen uit de lijst;
  // de app houdt hem vast. Zo kan hetzelfde groepje niet nog eens.
  const [handled, setHandled] = useState<Record<string, { entry: CardEntry; outcome: string }>>({});
  // De volgorde zoals getoond: een kaart verspringt niet als de backend de
  // groepjes opnieuw sorteert (een kleiner groepje na een deel-toewijzing).
  const order = useRef<string[]>([]);
  // De melding over de lijst (een snack), niet erin: er verschuift niets.
  const [snack, setSnack] = useState<{ status: NonNullable<Status>; key: number } | null>(null);
  const inView = useIsFocused();
  const reset = () => {
    setHandled({});
    order.current = [];
    setSnack(null);
  };
  useEffect(() => {
    if (!inView) reset();
  }, [inView]); // eslint-disable-line react-hooks/exhaustive-deps

  // Per antwoord één keer: de kaarten (aantal foto's, drie gezichten). Een
  // kaart die niet veranderde, houdt dezelfde gezichten (zie ClusterCardView).
  const live = useMemo<CardEntry[] | undefined>(
    () => clusters?.map((cluster) => ({ cluster, card: { photos: cluster.photoCount, sample: cluster.samples } })),
    [clusters],
  );
  const cards = useMemo(() => {
    if (!live) return undefined;
    const byId = new Map(live.map((e) => [e.cluster.clusterId, e]));
    for (const [id, h] of Object.entries(handled)) byId.set(id, h.entry);
    const known = new Set(order.current);
    const ids = [
      ...order.current.filter((id) => byId.has(id)),
      ...live.map((e) => e.cluster.clusterId).filter((id) => !known.has(id)),
    ];
    order.current = ids;
    return ids.map((id) => byId.get(id)!);
  }, [live, handled]);
  // Handelingen via een ref: de kaarten hoeven niet opnieuw te tekenen als ze veranderen.
  const handlers = useRef<CardHandlers>(null!);

  // De kaarten verschijnen zodra de groepjes er zijn; de leden zijn pas nodig bij "Dit is…".
  if (cards === undefined) {
    return (
      <Screen underHeader>
        <SortFacesHeader />
        <LoadingState label="Gezichten laden…" />
      </Screen>
    );
  }

  const setRun = (clusterId: string, kind: Running | null) => {
    const next = { ...runningRef.current };
    if (kind) next[clusterId] = kind;
    else delete next[clusterId];
    runningRef.current = next;
    setRunning(next);
  };

  const attempt = async (
    entry: CardEntry,
    kind: Running,
    work: () => Promise<Outcome>,
    name: string | null,
    action: "assignCluster" | "markNotMember",
  ) => {
    const clusterId = entry.cluster.clusterId;
    if (runningRef.current[clusterId] || handled[clusterId]) return;
    setRun(clusterId, kind);
    setSnack(null);
    let out: Outcome;
    try {
      out = await work();
    } catch (error) {
      if (__DEV__)
        console.log("[WP50] " + action + " geweigerd", error instanceof ConvexError ? error.data : "geen code");
      const r = faceRefusal(error, { action, by: "founder", withFace: false, name });
      out = { status: { kind: "error", title: r.title, message: r.message }, outcome: null };
    }
    setRun(clusterId, null);
    const outcome = out.outcome;
    if (outcome !== null) setHandled((before) => ({ ...before, [clusterId]: { entry, outcome } }));
    setSnack({ status: out.status, key: Date.now() });
  };

  const chooseMember = (entry: CardEntry) => {
    setSnack(null);
    setChoosing({ cluster: entry.cluster, photos: entry.card.photos });
  };

  const assignTo = (entry: CardEntry, target: Target) => {
    const isMe = target.userId === me;
    const to = isMe ? "jou" : (target.name ?? "dit lid");
    const photos = entry.card.photos;
    void attempt(
      entry,
      "assign",
      async () => {
        const { assigned } = await assignCluster({
          groupId,
          clusterId: entry.cluster.clusterId,
          userId: target.userId,
        });
        if (__DEV__) console.log("[WP50] assignCluster", { photos, assigned });
        // 0 is geen fout (fix-cyclus 6): de backend sloeg elke foto over, omdat
        // het lid er zelf al over besliste of al op een ander gezicht staat (of
        // het groepje net weg is). Een neutrale melding; de kaart blijft bruikbaar.
        if (assigned === 0) {
          return {
            status: {
              kind: "info",
              title: `Niets toegewezen aan ${to}`,
              message: `Bij deze foto's besliste ${isMe ? "je" : "het lid"} zelf al, of ${isMe ? "sta je" : "staat het lid"} er al op.`,
            },
            outcome: null,
          };
        }
        return {
          status: {
            kind: "success",
            title: `${photoCount(assigned)} toegewezen aan ${to}`,
            message:
              assigned < photos
                ? `Bij de andere foto's besliste ${isMe ? "je" : "het lid"} zelf al, of ${isMe ? "sta je" : "staat het lid"} er al op.`
                : undefined,
          },
          outcome: `Toegewezen aan ${to}`,
        };
      },
      target.name,
      "assignCluster",
    );
  };

  const notMember = async (entry: CardEntry) => {
    setSnack(null);
    const ok = await confirm(
      "Geen lid?",
      "Deze gezichten komen niet meer terug bij Gezichten indelen, en de app herkent ze niet meer.",
      "Geen lid",
    );
    if (!ok) return;
    void attempt(
      entry,
      "mark",
      async () => {
        const { marked } = await markNotMember({ groupId, clusterId: entry.cluster.clusterId });
        return marked === 0
          ? { status: { kind: "info", title: "Er is niets veranderd" }, outcome: null }
          : { status: { kind: "success", title: "Gemarkeerd als geen lid" }, outcome: "Geen lid" };
      },
      null,
      "markNotMember",
    );
  };

  handlers.current = { assign: chooseMember, notMember: (e) => void notMember(e) };

  // Een gevirtualiseerde lijst: alleen kaarten in (of vlak bij) beeld laden hun uitsneden.
  return (
    <SafeAreaView edges={["left", "right"]} style={[styles.flex, { backgroundColor: colors.bg }]}>
      <SortFacesHeader />
      <MemberPickerSheet
        groupId={groupId}
        me={me}
        clusterId={choosing?.cluster.clusterId}
        visible={choosing !== null}
        onClose={() => setChoosing(null)}
        onChoose={(target) => {
          const c = choosing;
          setChoosing(null);
          const entry = c && cards.find((e) => e.cluster.clusterId === c.cluster.clusterId);
          if (entry) assignTo(entry, target);
        }}
      />
      <FlatList
        data={cards}
        keyExtractor={(c) => c.cluster.clusterId}
        contentContainerStyle={[styles.column, styles.cards]}
        ListEmptyComponent={<EmptyState icon="groups" title="Alles is ingedeeld" />}
        renderItem={({ item }) => (
          <ClusterCardView
            entry={item}
            running={running[item.cluster.clusterId]}
            outcome={handled[item.cluster.clusterId]?.outcome ?? null}
            handlers={handlers}
          />
        )}
        extraData={{ running, handled }}
        initialNumToRender={4}
        windowSize={5}
        maxToRenderPerBatch={4}
        removeClippedSubviews
        onEndReached={loadMore}
        onEndReachedThreshold={1}
        // Verversen: de afgehandelde kaarten weg, de volgorde van de backend.
        refreshing={false}
        onRefresh={reset}
        ListFooterComponent={!fresh && cards.length > 0 ? <LoadingState /> : undefined}
      />
      {snack && <Snack key={snack.key} status={snack.status} onClose={() => setSnack(null)} />}
    </SafeAreaView>
  );
}

const SNACK_MS = 6000;

/**
 * Besluit Wouter (fix-cyclus 5, bewust anders dan design.md §6): de melding
 * na toewijzen of "Geen lid" als snack onderin over de lijst, met Sluiten;
 * verdwijnt na een paar seconden vanzelf. VoiceOver leest hem voor (Notice).
 */
function Snack({ status, onClose }: { status: NonNullable<Status>; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  // Eén keer per melding (de lijst tekent vaak opnieuw; dat zet de tijd niet terug).
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const timer = setTimeout(() => close.current(), SNACK_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <View pointerEvents="box-none" style={[styles.snack, { bottom: insets.bottom + space.m }]}>
      <View style={styles.snackInner}>
        <Notice kind={status.kind} title={status.title} message={status.message}>
          <SmallButton title="Sluiten" onPress={onClose} />
        </Notice>
      </View>
    </View>
  );
}

// De titel met de sleutel ernaast. Een kenmerk, geen knop: niet rechtsboven
// (iOS zet daar elk element in een knopvorm), niet tikbaar; VoiceOver leest
// alleen de titel als kop.
function SortFacesHeader() {
  return (
    <Stack.Screen
      options={{
        headerTitle: () => (
          <View style={styles.navTitle} accessible accessibilityRole="header" accessibilityLabel="Gezichten indelen">
            <Text variant="navTitle" numberOfLines={1} allowFontScaling={false}>
              Gezichten indelen
            </Text>
            <FounderKey />
          </View>
        ),
      }}
    />
  );
}

type Running = "assign" | "mark";

const SLOW_MS = 3000;

type CardHandlers = { assign: (e: CardEntry) => void; notMember: (e: CardEntry) => void };

const ClusterCardView = memo(
  function ClusterCardView({
    entry,
    running,
    outcome,
    handlers,
  }: {
    entry: CardEntry;
    running: Running | undefined;
    outcome: string | null;
    handlers: RefObject<CardHandlers>;
  }) {
    const { colors } = useTheme();
    const { card } = entry;
    // Duurt het lang, dan zegt de knop waarmee de app bezig is.
    const [slow, setSlow] = useState(false);
    useEffect(() => {
      setSlow(false);
      if (!running) return;
      const timer = setTimeout(() => setSlow(true), SLOW_MS);
      return () => clearTimeout(timer);
    }, [running]);
    const busyText = slow ? `Bezig met ${photoCount(card.photos)}…` : running === "assign" ? "Toewijzen…" : "Markeren…";
    return (
      <View style={[styles.card, { backgroundColor: colors.surface }]}>
        <View
          style={[styles.crops, outcome !== null && styles.done]}
          accessible
          accessibilityRole="image"
          accessibilityLabel={`Een groepje gezichten op ${photoCount(card.photos)}`}
        >
          {card.sample.map((f) => (
            <FaceCrop key={f._id} face={f} size={CROP} />
          ))}
        </View>
        <Text variant="albumMeta" color="muted">
          {photoCount(card.photos)}
        </Text>
        {outcome !== null ? (
          // Afgehandeld: aan wie, zonder knoppen (niet nog eens toe te wijzen).
          <View style={styles.outcome} accessible accessibilityLabel={outcome}>
            <Icon name="check" size={20} color={colors.success} filled />
            <Text variant="bodyStrong">{outcome}</Text>
          </View>
        ) : (
          <View style={styles.buttons}>
            <SmallButton
              title="Dit is…"
              icon="user"
              disabled={running === "mark"}
              busyTitle={running === "assign" ? busyText : undefined}
              onPress={() => handlers.current.assign(entry)}
            />
            <SmallButton
              title="Geen lid"
              disabled={running === "assign"}
              busyTitle={running === "mark" ? busyText : undefined}
              onPress={() => handlers.current.notMember(entry)}
            />
          </View>
        )}
      </View>
    );
  },
  // Een nieuw antwoord van de backend maakt nieuwe objecten; een kaart met
  // dezelfde gezichten en hetzelfde aantal tekent niet opnieuw.
  (a, b) =>
    a.entry.cluster.clusterId === b.entry.cluster.clusterId &&
    a.entry.card.photos === b.entry.card.photos &&
    a.entry.card.sample.length === b.entry.card.sample.length &&
    a.entry.card.sample.every((f, i) => {
      const g = b.entry.card.sample[i]!;
      return f._id === g._id && f.exifOrientation === g.exifOrientation && f.hasFormats === g.hasFormats;
    }) &&
    a.running === b.running &&
    a.outcome === b.outcome &&
    a.handlers === b.handlers,
);

const styles = StyleSheet.create({
  flex: { flex: 1 },
  group: { gap: space.s },
  switchRow: {
    minHeight: size.row,
    flexDirection: "row",
    alignItems: "center",
    gap: space.m,
    paddingHorizontal: space.l,
    paddingVertical: space.s,
  },
  column: {
    width: "100%",
    maxWidth: size.maxTextColumn,
    alignSelf: "center",
    paddingHorizontal: size.screenMargin,
  },
  header: { paddingVertical: space.l },
  headerSpace: { height: space.l },
  statusTop: { paddingTop: space.m },
  list: { paddingBottom: space.xxl },
  navTitle: { flexDirection: "row", alignItems: "center", gap: space.xs },
  cards: { paddingVertical: space.l, paddingBottom: space.xxl, gap: space.m },
  card: { borderRadius: 14, padding: space.m, gap: space.s },
  crops: { flexDirection: "row", gap: space.s },
  buttons: { flexDirection: "row", flexWrap: "wrap", gap: space.s },
  done: { opacity: 0.5 },
  outcome: { minHeight: size.smallButton, flexDirection: "row", alignItems: "center", gap: space.s },
  snack: { position: "absolute", left: 0, right: 0 },
  snackInner: {
    width: "100%",
    maxWidth: size.maxTextColumn,
    alignSelf: "center",
    paddingHorizontal: size.screenMargin,
  },
});
