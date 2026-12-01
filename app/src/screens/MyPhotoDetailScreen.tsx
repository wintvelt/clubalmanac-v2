import { router, Stack, useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  type FlatList,
  Platform,
  StyleSheet,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import Animated from "react-native-reanimated";
import { SafeAreaView } from "react-native-safe-area-context";
import { useSwipeInfo } from "../components/Motion";
import { QueryBoundary } from "../components/QueryBoundary";
import { Screen } from "../components/Screen";
import { LoadingState } from "../components/States";
import { Text } from "../components/Text";
import { api } from "../convexApi";
import { useAuthState } from "../data/authStateContext";
import { useSharePhoto } from "../data/share";
import { useLiveQuery } from "../data/useLiveQuery";
import { formatPhotoDate, nextAfterRemoval } from "../lib/photos";
import { size, space, useTheme } from "../theme";
import { LoadError } from "./GroupParts";
import { MY_PHOTOS_STEP, menuPhotoOf, useMyPhotos, type MyPhoto } from "./MyPhotosScreen";
import {
  DetailOverlayHeader,
  DetailStatusBar,
  PhoneDetailLayout,
  useDetailHeaderOptions,
  useDetailPlainOptions,
  usePhoneDetailLayout,
  usePhotoDetailStand,
} from "./DetailStand";
import { PhotoAlbums, PhotoDetailLayout, usePageInView, ZoomablePhoto } from "./PhotoDetailScreen";
import {
  ActionFeedback,
  SharingProgress,
  ActionsButton,
  usePhotoMenu,
  type Feedback,
  type MenuContext,
} from "./PhotoMenu";
import { WebPager } from "../components/WebPager";
import { personPath } from "../lib/groupRoutes";
import {
  FacePickOverlay,
  PickInfo,
  facePickLayer,
  PeopleLine,
  PhotoFacesProbe,
  useFaceActions,
  useFacesFor,
  useImageSizes,
  usePickChrome,
} from "./FaceParts";

// WP17c kernvondst 5: het detail vanuit Mijn foto's. Swipen door je eigen
// foto's, in de volgorde en met de schakelaar van het raster (dezelfde live
// query); aan het eind komt de volgende stap erbij. "Acties": profielfoto,
// draaien, verwijderen (A-invariant 13). Onder de foto de datum, de plaats en
// in welke albums hij staat.
export function MyPhotoDetailScreen() {
  const { photoId, n, los } = useLocalSearchParams<{ photoId: string; n?: string; los?: string }>();
  // WP46: zonder foto's de gewone kop (niet transparent, niet verborgen).
  const plain = useDetailPlainOptions();
  if (useAuthState() === "reconnecting") {
    return (
      <Screen underHeader>
        <Stack.Screen options={plain} />
      </Screen>
    );
  }
  const loaded = Math.max(MY_PHOTOS_STEP, Number(n) || MY_PHOTOS_STEP);
  return (
    <QueryBoundary
      fallback={(_error, reset) => (
        <Screen underHeader>
          <Stack.Screen options={{ ...plain, title: "Foto" }} />
          <LoadError title="Deze foto laden lukt niet" onRetry={reset} />
        </Screen>
      )}
    >
      <DetailContent initialPhotoId={String(photoId)} withoutAlbum={los === "1"} loaded={loaded} />
    </QueryBoundary>
  );
}

function DetailContent({
  initialPhotoId,
  withoutAlbum,
  loaded,
}: {
  initialPhotoId: string;
  withoutAlbum: boolean;
  loaded: number;
}) {
  const { colors } = useTheme();
  const list = useMyPhotos(withoutAlbum, loaded);
  const shown = list.photos;
  const me = useLiveQuery(api.users.profile, {});
  const ctx = useMemo<MenuContext | undefined>(() => (me ? { me: me._id, role: "member" } : undefined), [me]);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const ids = useMemo<string[]>(() => shown?.map((p) => p._id) ?? [], [shown]);
  const [current, setCurrent] = useState(initialPhotoId);
  // WP46: de stand (normaal, schermvullend, liggend met of zonder kop).
  const stand = usePhotoDetailStand();
  const headerOptions = useDetailHeaderOptions(stand);
  const phone = usePhoneDetailLayout(stand);
  const [measuredPage, setMeasuredPage] = useState<{ width: number; height: number } | null>(null);
  const page = stand.allowed ? phone.page : measuredPage;
  const flatList = useRef<FlatList<MyPhoto>>(null);
  const previousIds = useRef<string[] | null>(null);

  // De foto in beeld verdwijnt (verwijderd, of met de schakelaar in een
  // album gezet): de volgende, of terug naar het raster.
  useEffect(() => {
    if (shown === undefined) return;
    const before = previousIds.current ?? ids;
    previousIds.current = ids;
    const next = nextAfterRemoval(before, ids, current);
    if (next === null) {
      if (router.canGoBack()) router.back();
      return;
    }
    if (next !== current) setCurrent(next);
  }, [ids]); // eslint-disable-line react-hooks/exhaustive-deps

  const index = Math.max(0, ids.indexOf(current));
  const photo = shown?.[index];
  const menu = usePhotoMenu({ place: null, ctx, photoIds: ids, onFeedback: setFeedback , sharePhoto: useSharePhoto() });
  const menuPhoto = photo ? menuPhotoOf(photo) : undefined;
  // WP50: de gezichten van de foto in beeld, en de gezichtsacties boven de rest.
  const { faces, menu: faceMenu, onReport } = useFacesFor(photo?._id);
  // WP57: Acties wacht tot de gezichtsactie vaststaat (invariant 4, besluit 1).
  const faceActions = useFaceActions({
    me: me?._id,
    photo: menuPhoto,
    faces,
    menu: faceMenu,
    onFeedback: setFeedback,
    openMenu: (extra) => {
      if (menuPhoto) menu.open(menuPhoto, extra);
    },
  });
  const hasActions = menu.hasActions(menuPhoto, faceActions.extra.length);
  // WP50 fix-cyclus 3: de kiesstand op de foto ("Dit ben ik…", "Wie staat erop…").
  const pick = faceActions.pick;
  const picking = pick !== null;
  const imageSizes = useImageSizes();
  const pickOptions = usePickChrome(pick, {
    standHidesTabBar: stand.allowed && !stand.view.tabBar,
    black: stand.allowed && stand.view.black,
  });
  // De kaders staan in de foto zelf, zodat ze meezoomen; het fotovak is dat van de stand.
  const pickPhotoLayer =
    pick && menuPhoto && faces && me && page
      ? facePickLayer({
          pick,
          photo: menuPhoto,
          faces,
          me: me._id,
          frame: page,
          image: imageSizes.of(current),
        })
      : null;
  const facesNode = photo && me && (
    <PhotoFacesProbe
      photoId={photo._id}
      routeGroupId={null}
      me={me._id}
      isVideo={photo.video !== undefined}
      onReport={onReport}
    />
  );
  // WP33 invariant 7, C5: het informatieblok vervaagt mee met de swipe.
  const swipe = useSwipeInfo(index, ids.length, page?.width ?? 0);
  const infoPhoto = shown?.[swipe.infoIndex] ?? photo;

  const pager = usePageInView(flatList, index, ids.length, page?.width);

  const showPage = (i: number) => {
    const id = ids[i];
    if (id && id !== current) {
      setCurrent(id);
      setFeedback(null);
    }
  };
  const onMomentumEnd = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (!page) return;
    showPage(Math.round(e.nativeEvent.contentOffset.x / page.width));
  };

  const title = photo ? formatPhotoDate(photo) : "Foto";
  const actions =
    hasActions && menuPhoto && !picking ? (
      <ActionsButton onPress={faceActions.onActions} busy={faceActions.waiting} onDark={stand.view.black} />
    ) : undefined;
  const header = (
    <Stack.Screen
      options={{
        title,
        headerRight: actions ? () => actions : undefined,
        ...headerOptions,
        ...pickOptions,
      }}
    />
  );
  const feedbackNode = picking ? null : menu.sharing ? (
    <SharingProgress />
  ) : (
    feedback && <ActionFeedback feedback={feedback} onClose={() => setFeedback(null)} />
  );
  // WP50 fix-cyclus 6: tijdens de bewerkstand staat Zonder smoeltje in het
  // infoblok (zelfde plek, dus de foto verschuift niet).
  const infoNode = pick && !(stand.allowed && stand.view.black) ? (
    <PickInfo pick={pick} />
  ) : (
    infoPhoto && (
    <Animated.View
      style={swipe.infoStyle}
      pointerEvents={picking ? "none" : "auto"}
      accessibilityElementsHidden={picking}
      importantForAccessibility={picking ? "no-hide-descendants" : "auto"}
    >
      <PhotoInfo
        photo={infoPhoto}
        people={
          me && infoPhoto === photo ? (
            <PeopleLine
              me={me._id}
              faces={faces}
              exifOrientation={infoPhoto.exifOrientation}
              inset={false}
              onPerson={(userId, name) => router.push(personPath({ kind: "mine" }, userId, name))}
            />
          ) : null
        }
      />
    </Animated.View>
    )
  );
  const photos =
    page &&
    shown &&
    (Platform.OS === "web" ? (
      // Webapp-fix 3: op het web één foto tegelijk, zonder horizontale lijst.
      <WebPager
        index={index}
        count={ids.length}
        onChange={showPage}
        photoId={current}
        onNearEnd={list.loadMore}
        photoAt={(i) => {
          const p = shown[i];
          return p && { photoId: p._id, hasFormats: p.hasFormats };
        }}
        renderPage={(i) => {
          const p = shown[i];
          return p ? <ZoomablePhoto key={p._id} photoId={p._id} photo={p} box={page} /> : null;
        }}
      />
    ) : (
      <Animated.FlatList
        ref={flatList}
        data={shown}
        onScroll={swipe.onScroll}
        scrollEventThrottle={16}
        horizontal
        pagingEnabled
        // WP50: in de kiesstand niet naar een andere foto.
        scrollEnabled={!picking}
        showsHorizontalScrollIndicator={false}
        keyExtractor={(p) => p._id}
        getItemLayout={(_, i) => ({ length: page.width, offset: page.width * i, index: i })}
        initialScrollIndex={index}
        initialNumToRender={1}
        windowSize={3}
        maxToRenderPerBatch={2}
        onMomentumScrollEnd={onMomentumEnd}
        // WP46: een veeg die begint, stopt een wachtende enkele tik.
        onScrollBeginDrag={pager.onDragStart}
        onContentSizeChange={pager.onContentSizeChange}
        onEndReached={list.loadMore}
        onEndReachedThreshold={3}
        // WP37: weg-vegen stopt een filmpje.
        // WP46: een andere stand geeft de pagina's een andere maat.
        extraData={`${current}:${page.width}x${page.height}`}
        renderItem={({ item }) => (
          <ZoomablePhoto
            photoId={item._id}
            photo={item}
            box={page}
            active={item._id === current}
            onTap={picking ? undefined : stand.onTap}
            onImageSize={imageSizes.report(item._id)}
            picking={picking}
            pickTarget={picking && item._id === current}
            pickLayer={picking && item._id === current ? (pickPhotoLayer ?? undefined) : undefined}
            onFullscreenExit={stand.restoreStatusBar}
          />
        )}
      />
    ));

  const pickLayer = pick ? <FacePickOverlay pick={pick} black={stand.allowed && stand.view.black} /> : null;
  const photoArea = photos && (
    <View style={styles.fill}>
      {photos}
      {pickLayer}
    </View>
  );

  // WP46: op de telefoon de standen; op de iPad en het web zoals voorheen.
  if (stand.allowed) {
    return (
      <>
        {header}
        {facesNode}
        {faceActions.sheet}
        <DetailStatusBar stand={stand} />
        <PhoneDetailLayout
          layout={phone}
          photos={photoArea}
          info={infoNode}
          feedback={feedbackNode}
          scrollKey={feedback ?? menu.sharing}
          loading={shown === undefined ? <LoadingState label="Foto laden…" /> : undefined}
          header={picking ? undefined : <DetailOverlayHeader stand={stand} title={title} right={actions} />}
        />
      </>
    );
  }

  return (
    <SafeAreaView edges={["left", "right", "bottom"]} style={[styles.fill, { backgroundColor: colors.bg }]}>
      {header}
      {facesNode}
      {faceActions.sheet}
      {shown === undefined ? (
        <LoadingState label="Foto laden…" />
      ) : (
        <PhotoDetailLayout
          onPage={setMeasuredPage}
          scrollKey={feedback ?? menu.sharing}
          photos={photoArea}
          below={
            <>
              {feedbackNode && <View style={styles.feedback}>{feedbackNode}</View>}
              {infoNode}
            </>
          }
        />
      )}
    </SafeAreaView>
  );
}

// Datum en plaats, en in welke albums (geen eigenaar: het is jouw foto).
// WP50: daartussen "Op deze foto" (`people`, A-invariant 3).
function PhotoInfo({ photo, people }: { photo: MyPhoto; people?: ReactNode }) {
  const meta = [formatPhotoDate(photo), photo.locationLabel].filter(Boolean).join(" · ");
  return (
    <View style={styles.info}>
      <View
        accessible
        accessibilityLabel={`${photo.video ? "Jouw filmpje" : "Jouw foto"}, ${[formatPhotoDate(photo), photo.locationLabel].filter(Boolean).join(", ")}`}
      >
        <Text variant="bodyStrong">{photo.video ? "Jouw filmpje" : "Jouw foto"}</Text>
        <Text variant="albumMeta" color="muted">
          {meta}
        </Text>
      </View>
      {people}
      <PhotoAlbums photoId={photo._id} inset={false} />
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  info: {
    gap: space.s,
    paddingHorizontal: size.screenMargin,
    paddingVertical: space.m,
  },
  feedback: {
    width: "100%",
    maxWidth: size.maxTextColumn,
    alignSelf: "center",
    paddingHorizontal: size.screenMargin,
    paddingTop: space.m,
  },
});
