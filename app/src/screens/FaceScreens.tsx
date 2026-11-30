import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { memo, useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode, type RefObject } from "react";
import { Alert, FlatList, StyleSheet, Switch, useWindowDimensions, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { Id } from "../../../convex/_generated/dataModel";
import { Button } from "../components/Button";
import { FounderKey } from "../components/FounderButton";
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
import { clusterCountText, consentRow, faceRefusal, groupFaceView, photoCount } from "../lib/faces";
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

type Status = { kind: "error" | "success"; title: string; message?: string } | null;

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

function MyPhotosRow({ userId }: { userId: Id<"users"> }) {
  const photos = useLiveQuery(api.faces.photosOf, { userId });
  return (
    <ListSection>
      <ListRow
        title="Foto's waarop ik sta"
        icon="photos"
        value={photos === undefined ? null : String(photos.length)}
        onPress={() => router.push(personPath({ kind: "profile" }, userId))}
      />
    </ListSection>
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

type PersonPhoto = FunctionReturnType<typeof api.faces.photosOf>[number];

const GAP = 2;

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
  const photos = useLiveQuery(api.faces.photosOf, groupId ? { userId, groupId } : { userId });
  return (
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
      initialNumToRender={columns * 6}
      windowSize={5}
      removeClippedSubviews
    />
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
  // design.md §6 "Bezig na een tik": per kaart wat er loopt, en daarna de
  // uitkomst bij die kaart. Verdween de kaart (alles toegewezen), dan staat de
  // uitkomst bovenaan. De andere kaarten blijven te gebruiken: elke handeling
  // is een eigen transactie in de backend.
  const [running, setRunning] = useState<Record<string, Running>>({});
  const [results, setResults] = useState<{ clusterId: string; status: Status }[]>([]);
  const runningRef = useRef<Record<string, Running>>({});

  // Per antwoord één keer: de kaarten (aantal foto's, drie gezichten). Een
  // kaart die niet veranderde, houdt dezelfde gezichten (zie ClusterCardView).
  const cards = useMemo(
    () => clusters?.map((cluster) => ({ cluster, card: { photos: cluster.photoCount, sample: cluster.samples } })),
    [clusters],
  );
  // Handelingen via een ref: de kaarten hoeven niet opnieuw te tekenen als ze veranderen.
  const handlers = useRef<{ assign: (c: Cluster, photos: number) => void; notMember: (c: Cluster) => void }>(null!);

  // De kaarten verschijnen zodra de groepjes er zijn; de leden zijn pas nodig bij "Dit is…".
  if (cards === undefined) {
    return (
      <Screen underHeader>
        <SortFacesHeader />
        <LoadingState label="Gezichten laden…" />
      </Screen>
    );
  }

  const clearResult = (clusterId: string) => setResults((before) => before.filter((r) => r.clusterId !== clusterId));
  const setRun = (clusterId: string, kind: Running | null) => {
    const next = { ...runningRef.current };
    if (kind) next[clusterId] = kind;
    else delete next[clusterId];
    runningRef.current = next;
    setRunning(next);
  };

  const attempt = async (
    clusterId: string,
    kind: Running,
    work: () => Promise<Status>,
    name: string | null,
    action: "assignCluster" | "markNotMember",
  ) => {
    if (runningRef.current[clusterId]) return;
    setRun(clusterId, kind);
    clearResult(clusterId);
    let status: Status;
    try {
      status = await work();
    } catch (error) {
      const r = faceRefusal(error, { action, by: "founder", withFace: false, name });
      status = { kind: "error", title: r.title, message: r.message };
    }
    setRun(clusterId, null);
    setResults((before) => [...before.filter((r) => r.clusterId !== clusterId), { clusterId, status }]);
  };

  const chooseMember = (cluster: Cluster, photos: number) => {
    clearResult(cluster.clusterId);
    setChoosing({ cluster, photos });
  };

  const assignTo = (cluster: Cluster, photos: number, target: Target) => {
    const isMe = target.userId === me;
    const to = isMe ? "jou" : (target.name ?? "dit lid");
    void attempt(
      cluster.clusterId,
      "assign",
      async () => {
        const { assigned } = await assignCluster({ groupId, clusterId: cluster.clusterId, userId: target.userId });
        // 0 kan veel betekenen (de schakelaar ging net uit, het groepje is weg, het
        // lid besliste al): geen reden noemen die misschien niet klopt.
        if (assigned === 0) return { kind: "error", title: "Er is niets veranderd" };
        return {
          kind: "success",
          title: `${photoCount(assigned)} toegewezen aan ${to}`,
          message:
            assigned < photos
              ? `Bij de andere foto's besliste ${isMe ? "je" : "het lid"} zelf al, of ${isMe ? "sta je" : "staat het lid"} er al op.`
              : undefined,
        };
      },
      target.name,
      "assignCluster",
    );
  };

  const notMember = async (cluster: Cluster) => {
    clearResult(cluster.clusterId);
    const ok = await confirm(
      "Geen lid?",
      "Deze gezichten komen niet meer terug bij Gezichten indelen, en de app herkent ze niet meer.",
      "Geen lid",
    );
    if (!ok) return;
    void attempt(
      cluster.clusterId,
      "mark",
      async () => {
        const { marked } = await markNotMember({ groupId, clusterId: cluster.clusterId });
        return marked === 0
          ? { kind: "error", title: "Er is niets veranderd" }
          : { kind: "success", title: "Gemarkeerd als geen lid" };
      },
      null,
      "markNotMember",
    );
  };

  handlers.current = { assign: chooseMember, notMember: (c) => void notMember(c) };
  const present = new Set(cards.map((c) => c.cluster.clusterId));
  const orphans = results.filter((r) => !present.has(r.clusterId));

  // Een gevirtualiseerde lijst: alleen kaarten in (of vlak bij) beeld laden hun uitsneden.
  return (
    <SafeAreaView edges={["left", "right"]} style={[styles.flex, { backgroundColor: colors.bg }]}>
      <SortFacesHeader />
      <MemberPickerSheet
        groupId={groupId}
        me={me}
        visible={choosing !== null}
        onClose={() => setChoosing(null)}
        onChoose={(target) => {
          const c = choosing;
          setChoosing(null);
          if (c) assignTo(c.cluster, c.photos, target);
        }}
      />
      <FlatList
        data={cards}
        keyExtractor={(c) => c.cluster.clusterId}
        contentContainerStyle={[styles.column, styles.cards]}
        ListHeaderComponent={
          orphans.length > 0 ? (
            <View style={styles.group}>
              {orphans.map((r) => (
                <StatusNotice key={r.clusterId} status={r.status} />
              ))}
            </View>
          ) : undefined
        }
        ListEmptyComponent={<EmptyState icon="groups" title="Alles is ingedeeld" />}
        renderItem={({ item: { cluster, card } }) => (
          <ClusterCardView
            cluster={cluster}
            card={card}
            running={running[cluster.clusterId]}
            status={results.find((r) => r.clusterId === cluster.clusterId)?.status ?? null}
            handlers={handlers}
          />
        )}
        extraData={{ running, results }}
        initialNumToRender={4}
        windowSize={5}
        maxToRenderPerBatch={4}
        removeClippedSubviews
        onEndReached={loadMore}
        onEndReachedThreshold={1}
        ListFooterComponent={!fresh && cards.length > 0 ? <LoadingState /> : undefined}
      />
    </SafeAreaView>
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

type CardHandlers = { assign: (c: Cluster, photos: number) => void; notMember: (c: Cluster) => void };

const ClusterCardView = memo(
  function ClusterCardView({
    cluster,
    card,
    running,
    status,
    handlers,
  }: {
    cluster: Cluster;
    card: { photos: number; sample: Cluster["samples"] };
    running: Running | undefined;
    status: Status;
    handlers: RefObject<CardHandlers>;
  }) {
    const { colors } = useTheme();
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
          style={styles.crops}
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
        <View style={styles.buttons}>
          <SmallButton
            title="Dit is…"
            icon="user"
            disabled={running === "mark"}
            busyTitle={running === "assign" ? busyText : undefined}
            onPress={() => handlers.current.assign(cluster, card.photos)}
          />
          <SmallButton
            title="Geen lid"
            disabled={running === "assign"}
            busyTitle={running === "mark" ? busyText : undefined}
            onPress={() => handlers.current.notMember(cluster)}
          />
        </View>
        <StatusNotice status={status} />
      </View>
    );
  },
  // Een nieuw antwoord van `clusters` maakt nieuwe objecten; een kaart met
  // dezelfde gezichten en hetzelfde aantal tekent niet opnieuw.
  (a, b) =>
    a.cluster.clusterId === b.cluster.clusterId &&
    a.card.photos === b.card.photos &&
    a.card.sample.length === b.card.sample.length &&
    a.card.sample.every((f, i) => {
      const g = b.card.sample[i]!;
      return f._id === g._id && f.exifOrientation === g.exifOrientation && f.hasFormats === g.hasFormats;
    }) &&
    a.running === b.running &&
    a.status === b.status &&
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
});
