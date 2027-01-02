import { useAuth } from "@clerk/expo";
import type { FunctionReturnType } from "convex/server";
import { router, Stack, useLocalSearchParams, useNavigation } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import type { Id } from "../../../convex/_generated/dataModel";
import { Button } from "../components/Button";
import { EditableTitle, type TitleEdit } from "../components/EditableTitle";
import { Icon } from "../components/Icon";
import { LinkButton } from "../components/LinkButton";
import { AnimatedPressable, FadeIn, PressShade, TileZoom, useArrivals, usePressMotion } from "../components/Motion";
import { ProfileAvatar } from "../components/Photo";
import { FounderKey } from "../components/FounderButton";
import { ListRow, ListSection } from "../components/ListRow";
import { Notice } from "../components/Notice";
import { QueryBoundary } from "../components/QueryBoundary";
import { Screen } from "../components/Screen";
import { MoneySubtabs } from "../components/MoneySubtabs";
import { SegmentedTabs } from "../components/SegmentedTabs";
import { useWideLayout } from "../components/wideLayout";
import { useWideMain } from "../components/wideMain";
import { InvitedSection } from "./InvitesScreens";
import { EmptyState, LoadingState } from "../components/States";
import { Text } from "../components/Text";
import { UnreadLabel } from "../components/UnreadLabel";
import { YearHeading } from "../components/YearHeading";
import { api } from "../convexApi";
import { useDeparting, useNoticeUntilBlur } from "../data/adminState";
import { forgetLastGroup } from "../data/lastGroup";
import { READ_ONLY } from "../data/readOnly";
import { useMyGroups } from "../data/homeGroupState";
import { useLiveQuery } from "../data/useLiveQuery";
import { groupRights, memberActions, type Role } from "../lib/groupAdmin";
import { groupFaceView } from "../lib/faces";
import { groupHasClaims, moneyChoice, moneyTabs, shownMoneyTab, type MoneyTabKey } from "../lib/claims";
import { groupHasFilms } from "../lib/films";
import { groupHasSettlements, groupTabs, type GroupTabKey } from "../lib/settlements";
import { albumPath, editGroupPath, newAlbumPath, personPath, sendMessagePath, type BackTab } from "../lib/groupRoutes";
import {
  albumsByYear,
  displayYear,
  groupErrorKind,
  memberName,
  memberSections,
  sectionTitle,
  unreadBadge,
  yearOf,
} from "../lib/groups";
import { backTabFrom, resolveBackTab } from "../lib/tapRoute";
import { radius, size, space, useTheme } from "../theme";
import { FilmProjectBanners, StartFilmProjectButton } from "./FilmProjectParts";
import { FilmsTab } from "./FilmsTab";
import { ClaimsTab } from "./ClaimsTab";
import { SettlementsTab } from "./SettlementsTab";
import { toMyGroups } from "./AlbumParts";
import { AlbumCoverTile, CoverHeader, LoadError } from "./GroupParts";
import { WideSide, WideSplit } from "./WideSide";
import { useMemberActions } from "./MemberActions";
import { SortFacesRow } from "./FaceScreens";

// WP21 (pariteit): Films tussen Albums en Leden, alleen in een groep met films.
// WP41: Geld als vierde tab na Leden, alleen in een groep met afrekeningen.
type Tab = GroupTabKey;

// WP16: Groep, met de groepstabs Albums en Leden (besluit 5). Alleen de
// zichtbare tab heeft een live query (§Routes): de andere is niet gemount.
// WP21: in een groep met films staat Films ertussen. De filmlijst loopt wel
// altijd mee (klein): hij beslist of die tab er is.
// WP41: in een groep met afrekeningen staat Geld achteraan. Ook de tijdlijn
// loopt altijd mee: hij beslist of die tab er is (invariant 8). Haalt het
// clubboek de laatste weg, dan verdwijnt de tab.
// WP48: Geld ook in de groep van de declaraties (isEnabled loopt altijd mee,
// klein). Met afrekeningen én declaraties staan er subtabs onder (besluit 1,
// 2); de keuze van het lid blijft staan zolang er beide zijn (A1.11, F5).
// Geen lid (meer), of de groep bestaat niet: de NOT_MEMBER-fout van de
// backend, opgevangen door de grens hieronder (invarianten 5 en 9).
export function GroupScreen() {
  const { groupId, tab } = useLocalSearchParams<{ groupId: string; tab?: string }>();
  const id = String(groupId) as Id<"groups">;
  // WP28b A-invariant 23: na verlaten of verwijderen geen "geen lid" tussendoor.
  const departing = useDeparting(id);
  return (
    <QueryBoundary
      key={id}
      fallback={(error, reset) =>
        departing ? <Departing /> : <GroupFailed groupId={id} error={error} reset={reset} />
      }
    >
      <GroupContent groupId={id} routeTab={backTabFrom(tab)} />
    </QueryBoundary>
  );
}

// WP60 FC21: de tab uit de route geldt één keer. De pagina neemt hem over en
// haalt hem uit haar eigen route, ook als het doel erboven ligt.
function useRequestedTab(routeTab: BackTab | null) {
  const navigation = useNavigation();
  const [requested, setRequested] = useState(routeTab);
  const [seen, setSeen] = useState(routeTab);
  if (seen !== routeTab) {
    setSeen(routeTab);
    if (routeTab) setRequested(routeTab);
  }
  useEffect(() => {
    if (routeTab) navigation.setParams({ tab: undefined } as never);
  }, [routeTab, navigation]);
  return [requested, () => setRequested(null)] as const;
}

function GroupContent({ groupId, routeTab }: { groupId: Id<"groups">; routeTab: BackTab | null }) {
  // WP17a: met de cover (en zijn draaiing) voor de kop.
  const group = useLiveQuery(api.groups.getWithCover, { groupId });
  // WP28b: je rol voor de knoppen (groups.listMine, vondst 1).
  const mine = useMyGroups();
  const me = useLiveQuery(api.users.profile, {});
  const role = mine?.find((g) => g._id === groupId)?.role;
  // WP35 W5: op het web geen rechten: niets bewerken, geen nieuw album.
  const rights =
    !READ_ONLY && group && me && role ? groupRights({ me: me._id, role, founderId: group.createdBy }) : undefined;
  // WP50 fix-cyclus 8: Bewerk groep als klein potlood naast de titel.
  const editGroup: TitleEdit | undefined = rights?.editGroup
    ? { label: "Bewerk groep", onPress: () => router.push(editGroupPath(groupId)) }
    : undefined;
  const departing = useDeparting(groupId);
  const notice = useNoticeUntilBlur(`group:${groupId}`);
  const [tab, setTab] = useState<Tab>("albums");
  // WP21: de films van je groepen (leeg zonder toegang). Bepaalt of de tab
  // Films er is; de tab zelf speelt niets af.
  const films = useLiveQuery(api.films.list, {});
  const hasFilms = groupHasFilms(films, groupId);
  const settlements = useLiveQuery(api.settlements.listByGroup, { groupId });
  const hasSettlements = groupHasSettlements(settlements);
  const claimsEnabled = useLiveQuery(api.expenseClaims.isEnabled, { groupId });
  const hasClaims = groupHasClaims(claimsEnabled);
  const [moneyTab, setMoneyTab] = useState<MoneyTabKey | null>(null);
  // WP60 FC21: een bewaarde lijst kan oud zijn (de app lag op de achtergrond).
  // Dat een tab er niet is, staat pas vast met een verse lijst.
  const filmsKnown = useLiveQuery(api.films.list, {}, { retain: false }) !== undefined;
  const settlementsKnown = useLiveQuery(api.settlements.listByGroup, { groupId }, { retain: false }) !== undefined;
  const claimsKnown = useLiveQuery(api.expenseClaims.isEnabled, { groupId }, { retain: false }) !== undefined;
  const [requested, doneRequested] = useRequestedTab(routeTab);
  const resolved =
    requested &&
    resolveBackTab({
      requested,
      hasFilms: hasFilms || filmsKnown ? hasFilms : undefined,
      hasSettlements: hasSettlements || settlementsKnown ? hasSettlements : undefined,
      hasClaims: hasClaims || claimsKnown ? hasClaims : undefined,
    });
  if (resolved) {
    doneRequested();
    setTab(resolved.tab);
    if (resolved.moneyTab) setMoneyTab(resolved.moneyTab);
  }
  const selectTab = (next: Tab) => {
    doneRequested();
    setTab(next);
  };
  // F5: verdwijnt een subtab, dan vervalt de keuze (afgeleide state, tijdens het renderen).
  const keptMoneyTab = moneyChoice(moneyTab, { hasSettlements, hasClaims });
  if (keptMoneyTab !== moneyTab) setMoneyTab(keptMoneyTab);
  const tabs = groupTabs({ hasFilms, hasSettlements, hasClaims });
  const shownTab: Tab | null = requested ? null : tabs.some((t) => t.key === tab) ? tab : "albums";
  const subtabs = moneyTabs({ hasSettlements, hasClaims });
  const shownMoney = shownMoneyTab({ hasSettlements, hasClaims, selected: keptMoneyTab });
  // WP38c (38c-3): de oprichter ziet "Filmproject starten" (in de app, zonder
  // open project), elk lid de balk per project.
  const isFounder =
    group !== undefined && group !== null && me !== undefined && me !== null && group.createdBy === me._id;

  const wide = useWideLayout();

  if (group === null) return departing ? <Departing /> : <NotMember groupId={groupId} />;

  const content =
    shownTab === null ? (
      <LoadingState label="Laden…" />
    ) : shownTab === "albums" ? (
      <AlbumsTab groupId={groupId} canCreate={rights?.createAlbum ?? false} />
    ) : shownTab === "films" ? (
      <FilmsTab groupId={groupId} films={(films ?? []).filter((f) => f.groupId === groupId)} />
    ) : shownTab === "geld" ? (
      <>
        {subtabs.length > 0 && shownMoney !== null && (
          <MoneySubtabs tabs={subtabs} selected={shownMoney} onSelect={setMoneyTab} underTabs={!wide} />
        )}
        {shownMoney === "declaraties" ? (
          <ClaimsTab groupId={groupId} />
        ) : (
          <SettlementsTab groupId={groupId} settlements={settlements ?? []} />
        )}
      </>
    ) : group ? (
      <MembersTab
        groupId={groupId}
        groupName={group.name}
        founderId={group.createdBy}
        faceRecognition={group.faceRecognition === true}
      />
    ) : null;

  // WP35 (breed web-venster, liggende iPad): links de cover, titel, "Bewerk
  // groep" en tabs; rechts de inhoud.
  if (wide) {
    return (
      <WideSplit
        side={
          <WideSide
            name={group?.name}
            cover={group?.cover}
            description={group?.description}
            meta={group ? `Opgericht ${displayYear(group)}` : undefined}
            titleEdit={editGroup}
          >
            {group !== undefined && isFounder && (
              <View style={styles.sideActions}>
                <StartFilmProjectButton groupId={groupId} isFounder={isFounder} />
              </View>
            )}
            {group !== undefined && <FilmProjectBanners groupId={groupId} isFounder={isFounder} />}
            {group !== undefined && <SegmentedTabs tabs={tabs} selected={shownTab} onSelect={selectTab} />}
          </WideSide>
        }
      >
        <Stack.Screen options={{ title: group?.name ?? "Groep" }} />
        {/* De statusbalk regelt WideSplit al. */}
        <Screen underHeader>
          {group === undefined ? (
            <LoadingState label="Groep laden…" />
          ) : (
            <>
              {notice && <Notice kind="success" message={notice} />}
              {content}
            </>
          )}
        </Screen>
      </WideSplit>
    );
  }

  return (
    <Screen header={<CoverHeader name={group?.name} cover={group?.cover} />}>
      {/* De titel is de terugknop-tekst op het albumscherm. */}
      <Stack.Screen options={{ title: group?.name ?? "Groep" }} />
      {group === undefined ? (
        <LoadingState label="Groep laden…" />
      ) : (
        <>
          <View style={styles.intro}>
            {/* WP50 fix-cyclus 8: Bewerk groep als klein potlood naast de titel. */}
            <EditableTitle title={group.name} edit={editGroup} />
            {group.description ? <Text>{group.description}</Text> : null}
            <Text variant="meta" color="muted">
              Opgericht {displayYear(group)}
            </Text>
            {isFounder && (
              <View style={styles.actions}>
                <StartFilmProjectButton groupId={groupId} isFounder={isFounder} />
              </View>
            )}
          </View>
          <FilmProjectBanners groupId={groupId} isFounder={isFounder} />
          {notice && <Notice kind="success" message={notice} />}
          <SegmentedTabs tabs={tabs} selected={shownTab} onSelect={selectTab} />
          {content}
        </>
      )}
    </Screen>
  );
}

function GroupFailed({ groupId, error, reset }: { groupId: Id<"groups">; error: unknown; reset: () => void }) {
  if (groupErrorKind(error) === "notMember") return <NotMember groupId={groupId} />;
  return (
    <Screen header={<CoverHeader />}>
      <LoadError title="Deze groep laden lukt niet" onRetry={reset} />
    </Screen>
  );
}

// WP28b A-invariant 23: de app navigeert weg; tot dan alleen "Bezig…".
function Departing() {
  return (
    <Screen header={<CoverHeader />}>
      <LoadingState label="Bezig…" keepSpinner />
    </Screen>
  );
}

// Invariant 9: geen crash en geen oude inhoud, wel een NL-melding en een weg
// naar Mijn groepen. Home vergeet deze groep (invariant 6).
function NotMember({ groupId }: { groupId: Id<"groups"> }) {
  const { userId } = useAuth();
  useEffect(() => {
    if (userId) void forgetLastGroup(userId, groupId);
  }, [userId, groupId]);
  return (
    <Screen header={<CoverHeader />}>
      <Stack.Screen options={{ title: "Groep" }} />
      <Notice
        kind="error"
        title="Je bent geen lid van deze groep"
        message="Misschien ben je uit de groep gehaald, of bestaat de groep niet meer."
      />
      <Button title="Naar Mijn groepen" icon="groups" onPress={toMyGroups} />
    </Screen>
  );
}

// --- Albums ---------------------------------------------------------------------

function AlbumsTab({ groupId, canCreate }: { groupId: Id<"groups">; canCreate: boolean }) {
  const albums = useLiveQuery(api.albums.listByGroupWithUnread, { groupId });
  // WP33 D4: een album dat binnenkomt (ook van een ander lid), fadet in.
  const arrivals = useArrivals(albums?.map((a) => a._id));
  // Breed: de lege stand in het midden van de rechterkolom (components/wideMain.ts).
  const wideMain = useWideMain();
  if (albums === undefined) return <LoadingState label="Albums laden…" />;
  // WP28b: "Nieuw album" op een eigen regel boven de jaren, ook in de lege toestand.
  const create = canCreate ? (
    <LinkButton title="Nieuw album" icon="plus" tone="action" onPress={() => router.push(newAlbumPath(groupId))} />
  ) : null;
  if (albums.length === 0) {
    return (
      <View style={[styles.years, wideMain && styles.grow]}>
        {create}
        <EmptyState icon="photos" title="Nog geen albums" text="In deze groep staan nog geen albums." />
      </View>
    );
  }
  return (
    <View style={styles.years}>
      {create}
      {albumsByYear(albums).map(({ year, albums: inYear }) => (
        <View key={year} style={styles.year}>
          <YearHeading year={year} />
          {inYear.map((album) => (
            <FadeIn key={album._id} active={arrivals.has(album._id)}>
              <AlbumRow
                albumId={album._id}
                coverPhotoId={album.coverPhotoId}
                name={album.name}
                unreadCount={album.unreadCount}
                onPress={() => router.push(albumPath(groupId, album._id))}
              />
            </FadeIn>
          ))}
        </View>
      ))}
    </View>
  );
}

// Invariant 3: tikken opent het album; pas het albumscherm zet de teller op
// nul (WP17a vraag 6). De cover *klein*, anders de letter (WP17a).
function AlbumRow({
  albumId,
  coverPhotoId,
  name,
  unreadCount,
  onPress,
}: {
  albumId: Id<"albums">;
  coverPhotoId?: string;
  name: string;
  unreadCount: number;
  onPress: () => void;
}) {
  const { colors } = useTheme();
  const badge = unreadBadge(unreadCount);
  // WP33 B1 (besluit 5): de rij krimpt en wordt iets donkerder, de cover
  // zoomt erin.
  const press = usePressMotion("tile");
  return (
    <AnimatedPressable
      accessibilityRole="button"
      accessibilityLabel={[name, badge?.accessibilityLabel].filter(Boolean).join(", ")}
      onPress={press.withRelease(onPress)}
      onPressIn={press.onPressIn}
      onPressOut={press.onPressOut}
      style={[styles.card, { backgroundColor: colors.surface }, press.style]}
    >
      <TileZoom zoom={press.coverStyle} size={size.albumTile} radius={radius.albumTile}>
        <AlbumCoverTile
          albumId={albumId}
          coverPhotoId={coverPhotoId}
          name={name}
          size={size.albumTile}
          radius={radius.albumTile}
          variant="albumName"
        />
      </TileZoom>
      <View style={styles.text}>
        {/* Albumnamen breken over regels, nooit afgekapt (design.md §3). */}
        <Text variant="albumName">{name}</Text>
        <UnreadLabel count={unreadCount} />
      </View>
      <Icon name="chevron" size={20} color={colors.muted} />
      <PressShade style={press.shadeStyle} radius={radius.albumTile} />
    </AnimatedPressable>
  );
}

// --- Leden ----------------------------------------------------------------------

// WP28b: tik op een lid opent een menu met wat jij bij dat lid mag
// (memberActions, A-invariant 18). Een rij zonder acties heeft geen pijl en
// reageert niet. De melding staat bij de ledenlijst.
// WP50 C1 (a): in een groep met gezichtsherkenning aan opent de tik "Foto's
// met …"; de acties staan daar onder Acties in de kop. De oprichter ziet
// bovenaan "Gezichten indelen" (besluit 4, C2 b: zonder aantal).
function MembersTab({
  groupId,
  groupName,
  founderId,
  faceRecognition,
}: {
  groupId: Id<"groups">;
  groupName: string;
  founderId: string;
  faceRecognition: boolean;
}) {
  const members = useLiveQuery(api.groups.listMembers, { groupId });
  const me = useLiveQuery(api.users.profile, {});
  const { status, busy, openMenu } = useMemberActions(groupId, groupName);
  // WP33 D4: een lid dat binnenkomt, fadet in.
  const arrivals = useArrivals(members?.map((m) => m.membership._id));

  if (members === undefined || me === undefined) return <LoadingState label="Leden laden…" />;
  const sections = memberSections(members, { meId: me?._id ?? null, founderId });
  const myRole = members.find((m) => m.membership.userId === me?._id)?.membership.role;
  // WP35 W5: op het web geen acties bij een lid.
  const viewer = !READ_ONLY && me && myRole ? { me: me._id as string, role: myRole, founderId } : undefined;
  const iAmFounder = viewer !== undefined && viewer.me === founderId;
  // WP19b A-invariant 12: uitnodigen en "Uitgenodigd" alleen voor een admin.
  // WP35 W5: op het web niet uitnodigen.
  const iAmAdmin = !READ_ONLY && myRole === "admin";
  // WP50 C7: op het web niets van gezichtsherkenning.
  const faces =
    !READ_ONLY && me
      ? groupFaceView({ me: me._id, group: { createdBy: founderId, faceRecognition } })
      : { faceSwitch: false, sortFaces: false, memberPhotos: false };

  return (
    <View style={styles.years}>
      {/* WP60: de oprichter stuurt hier een bericht aan de leden. */}
      {iAmFounder && (
        <ListSection>
          <ListRow
            title="Bericht sturen"
            icon="bell"
            hint="alleen de oprichter"
            accessory={<FounderKey />}
            onPress={() => router.push(sendMessagePath(groupId))}
          />
          {faces.sortFaces && <SortFacesRow groupId={groupId} />}
        </ListSection>
      )}
      <Text variant="meta" color="muted">
        {members.length === 1 ? "1 lid" : `${members.length} leden`}
      </Text>
      {busy && (
        <Text variant="meta" color="muted" accessibilityLiveRegion="polite">
          Bezig…
        </Text>
      )}
      {status && <Notice kind={status.kind} message={status.text} />}
      {sections.map((section) => (
        <View key={section.role} style={styles.section}>
          <Text variant="fieldLabel" color="muted" accessibilityRole="header">
            {sectionTitle(section.role)}
          </Text>
          <ListSection>
            {section.members.map((m) => {
              const name = memberName(m);
              const meta = [m.isMe && "Jij", `Lid sinds ${yearOf(m.membership.joinedAt)}`]
                .filter(Boolean)
                .join(" · ");
              const actions = viewer
                ? memberActions(viewer, { userId: m.membership.userId, role: m.membership.role as Role })
                : [];
              const target = { userId: m.membership.userId, name };
              const onPress = faces.memberPhotos
                ? () => router.push(personPath({ kind: "group", groupId }, target.userId, m.isMe ? null : name))
                : actions.length > 0 && !busy
                  ? () => openMenu(actions, target)
                  : undefined;
              return (
                <FadeIn key={m.membership._id} active={arrivals.has(m.membership._id)}>
                  <MemberRow
                    name={name}
                    meta={meta}
                    founder={m.isFounder}
                    user={m.user}
                    hint={faces.memberPhotos ? "Opent de foto's met dit lid" : undefined}
                    onPress={onPress}
                  />
                </FadeIn>
              );
            })}
          </ListSection>
        </View>
      ))}
      {iAmAdmin && <InvitedSection groupId={groupId} />}
      {iAmFounder && (
        <Text variant="meta" color="muted">
          Als oprichter kun je de groep niet verlaten. Maak eerst een ander lid oprichter. Ben je het enige lid,
          verwijder dan de groep bij Bewerk groep.
        </Text>
      )}
    </View>
  );
}

type MemberUser = FunctionReturnType<typeof api.groups.listMembers>[number]["user"];

function MemberRow({
  name,
  meta,
  founder,
  user,
  hint = "Opent de acties voor dit lid",
  onPress,
}: {
  name: string | null;
  meta: string;
  founder: boolean;
  user: MemberUser;
  hint?: string;
  onPress?: () => void;
}) {
  const { colors } = useTheme();
  const label = `${name ?? "Naam onbekend"}, ${founder ? "Oprichter, " : ""}${meta}`;
  const body = (
    <>
      <ProfileAvatar
        userId={user?._id}
        name={name}
        size={size.avatar}
        exifOrientation={user?.profileOrientation}
        version={user?.profileVersion}
        hasFormats={user?.profileHasFormats}
      />
      <View style={styles.text}>
        <Text color={name ? "text" : "muted"}>{name ?? "Naam onbekend"}</Text>
        <Text variant="albumMeta" color="muted">
          {meta}
        </Text>
      </View>
      {founder && <FounderKey />}
      {onPress && <Icon name="chevron" size={20} color={colors.muted} />}
    </>
  );
  if (!onPress) {
    return (
      <View accessible accessibilityLabel={label} style={styles.member}>
        {body}
      </View>
    );
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      onPress={onPress}
      style={({ pressed }) => [styles.member, pressed && { backgroundColor: colors.line }]}
    >
      {body}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  intro: { gap: space.xs },
  years: { gap: space.xl },
  grow: { flexGrow: 1 },
  year: { gap: space.m },
  section: { gap: space.s },
  card: {
    minHeight: size.row,
    flexDirection: "row",
    alignItems: "center",
    gap: space.m,
    padding: space.m,
    borderRadius: radius.albumTile,
  },
  member: {
    minHeight: size.row,
    flexDirection: "row",
    alignItems: "center",
    gap: space.m,
    paddingHorizontal: space.l,
    paddingVertical: space.s,
  },
  text: { flex: 1, gap: space.xs },
  // "Filmproject starten" (oprichter); leeg neemt geen ruimte.
  actions: { flexDirection: "row", flexWrap: "wrap", gap: space.s, paddingTop: space.s },
  sideActions: { flexDirection: "row", flexWrap: "wrap", gap: space.s, alignSelf: "flex-start" },
});
