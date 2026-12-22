import { useMutation } from "convex/react";
import { router } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ActivityIndicator, Alert, Pressable, StyleSheet, View } from "react-native";
import type { Id } from "../../../convex/_generated/dataModel";
import { dismissActionMenu, showActionMenu } from "../components/ActionMenu";
import { Icon } from "../components/Icon";
import { Notice } from "../components/Notice";
import { SmallButton } from "../components/SmallButton";
import { Text } from "../components/Text";
import { api } from "../convexApi";
import { successTap } from "../data/haptics";
import { useLiveQuery } from "../data/useLiveQuery";
import { locationPath, myLocationPath, myRotatePath, rotatePath } from "../lib/groupRoutes";
import { placeShareActions, placeShareLabel, shareNotice, type PlaceShareAction } from "../lib/placeShare";
import { addOutcome, myPhotoActions } from "../lib/myPhotos";
import { profilePhotoNotice } from "../lib/profileEdit";
import {
  deletedTitle,
  deleteMessage,
  photoActionLabel,
  photoActions,
  selectionPlan,
  selectionSummary,
  type PhotoAction,
  type Role,
  type SelectionAction,
} from "../lib/photoActions";
import { photoLayers, size, space, useTheme } from "../theme";
import { READ_ONLY } from "../data/readOnly";

// WP17b: het foto-menu (detail: knop "Acties" rechtsboven; raster: lang
// drukken) en het selectiemenu. Het menu toont alleen wat de user mag
// (invariant 1 en 10); de backend beslist. Een weigering geeft één NL-melding
// en verandert niets. De melding staat onder de foto of onderaan het raster
// en blijft tot de volgende actie (design.md §6).

// WP50: `link` voor een melding die ergens heen leidt (bv. het toestemmingsscherm).
export type Feedback = {
  kind: "error" | "success";
  title: string;
  message?: string;
  link?: { title: string; onPress: () => void };
};

// Wat het menu over een foto moet weten. Alle velden staan in albums.listPhotos.
// `ownerName`: voor de melding bij "Als profielfoto" (WP27 vraag 3).
// WP17d: `hasFormats` (delen alleen met formaten) en `exifOrientation` (rechtop delen).
export type MenuPhoto = {
  photoId: Id<"photos">;
  ownerId: Id<"users">;
  addedBy: Id<"users">;
  ownerName?: string;
  hasFormats?: boolean;
  exifOrientation?: number;
  // WP37: een filmpje (de rij heeft `video`).
  isVideo?: boolean;
};

// WP17d: "Delen" en "Locatie wijzigen" bij de acties van WP17b.
export type MenuAction = PhotoAction | PlaceShareAction;

function menuActionLabel(action: MenuAction): string {
  return action === "share" || action === "location" ? placeShareLabel(action) : photoActionLabel(action);
}

const SHARE_FAILED: Feedback = {
  kind: "error",
  title: "Helaas, delen is niet gelukt",
  message: "Probeer het later opnieuw.",
};

// Wie kijkt, en met welke rol in de groep van dit album. De maker van het
// album telt niet (WP28 A-keuze 2, WP28b A-invariant 22).
export type MenuContext = { me: Id<"users">; role: Role };

const FAILED: Feedback = {
  kind: "error",
  title: "Helaas, dat lukte niet",
  message: "Er is niets veranderd. Probeer het later opnieuw.",
};

const SUCCESS: Record<Exclude<PhotoAction, "rotate" | "delete">, Feedback> = {
  albumCover: { kind: "success", title: "Albumcover ingesteld", message: "Elk lid ziet deze foto nu als cover van het album." },
  groupCover: { kind: "success", title: "Groepscover ingesteld", message: "Elk lid ziet deze foto nu als cover van de groep." },
  profilePhoto: { kind: "success", title: "Profielfoto ingesteld" },
  removeFromAlbum: { kind: "success", title: "Uit het album gehaald" },
  // WP20: ook als de foto al gemeld was (invariant 4: dat hoort de melder niet).
  flag: { kind: "success", title: "Je melding is doorgegeven", message: "De eigenaar krijgt bericht, zonder jouw naam." },
};

const FLAG_FAILED: Feedback = {
  kind: "error",
  title: "Helaas, je melding is niet doorgegeven",
  message: "Probeer het later opnieuw.",
};

// Invariant 2: wat er weggaat bij verwijderen (deleteMessage in
// src/lib/photoActions.ts; bij een filmpje met de zin over het origineel).

// WP17c: waar het menu hoort. Een album (met zijn groep), of Mijn foto's
// (null): daar is elke foto van jou en kent het menu geen album (A-invariant 13).
export type MenuPlace = { groupId: Id<"groups">; albumId: Id<"albums"> } | null;

// De rol in de groep van dit album komt uit groups.listMine (de album-reads
// geven hem niet). Laden, of geen lid: geen context, dus geen menu.
export function useMenuContext(groupId: Id<"groups">, me: Id<"users"> | undefined): MenuContext | undefined {
  const groups = useLiveQuery(api.groups.listMine, {});
  const role = groups?.find((g) => g._id === groupId)?.role;
  return useMemo(() => (role && me ? { me, role } : undefined), [role, me]);
}

export function menuActions(
  ctx: MenuContext | undefined,
  photo: MenuPhoto | undefined,
  // WP17d besluit 5 (A-invariant 13): geen standaard-plek. Een album, of null
  // voor Mijn foto's; wie hem vergeet, krijgt een typefout.
  place: MenuPlace,
): MenuAction[] {
  // WP35 A-invariant W5: op het web geen foto-menu (alleen bekijken).
  if (READ_ONLY || !ctx || !photo) return [];
  // WP17d A-invariant 6: delen bij elke foto met formaten, locatie bij een
  // eigen foto. Bovenaan; verwijderen (rood) blijft onderaan.
  // WP37 invariant 9: een filmpje deelt het bestand zelf (zonder GPS), ook
  // zonder formaten van de poster.
  const placeShare = placeShareActions({
    me: ctx.me,
    ownerId: photo.ownerId,
    hasFormats: photo.hasFormats === true || photo.isVideo === true,
  });
  const actions =
    place === null
      ? photo.ownerId === ctx.me
        ? [...placeShare, ...myPhotoActions()]
        : []
      : [...placeShare, ...photoActions({ ...ctx, ownerId: photo.ownerId, addedBy: photo.addedBy })];
  // WP37 invariant 9, A-invariant 16: niet draaien en geen profielfoto bij een
  // filmpje (de backend weigert ze ook). Cover, melden, uit album, verwijderen
  // en delen wel.
  return photo.isVideo ? actions.filter((a) => a !== "rotate" && a !== "profilePhoto") : actions;
}

// WP42 A2: op Android sluit terug of ernaast tikken de vraag, als Annuleren.
const CANCELABLE = { cancelable: true } as const;

function confirm(title: string, message: string, verb: string, onConfirm: () => void) {
  Alert.alert(
    title,
    message,
    [
      { text: "Annuleren", style: "cancel" },
      { text: verb, style: "destructive", onPress: onConfirm },
    ],
    CANCELABLE,
  );
}

// WP17d: het delen zelf (src/data/share.ts, useSharePhoto) geeft het scherm
// mee; zo laadt dit menu geen native module.
export type SharePhoto = (photo: MenuPhoto) => Promise<"shared" | "unavailable">;

// WP50: extra regels bovenaan het menu (de gezichtsacties), met wat ze doen.
export type ExtraMenuItem = { label: string; onSelect: () => void };

// WP50 C6: in het detail van "Foto's met …" alleen Delen; de rest hoort in het album.
function shareOnlyActions(ctx: MenuContext | undefined, photo: MenuPhoto | undefined): MenuAction[] {
  if (READ_ONLY || !ctx || !photo) return [];
  return placeShareActions({
    me: ctx.me,
    ownerId: photo.ownerId,
    hasFormats: photo.hasFormats === true || photo.isVideo === true,
  }).filter((a) => a === "share");
}

export function usePhotoMenu({
  place,
  ctx,
  photoIds,
  onFeedback,
  sharePhoto,
  shareOnly = false,
}: {
  place: MenuPlace;
  ctx: MenuContext | undefined;
  sharePhoto: SharePhoto;
  // WP50 C6: alleen Delen (het detail van "Foto's met …").
  shareOnly?: boolean;
  // De foto's die nu in het album staan: verdwijnt de foto van een open menu, dan sluit het.
  photoIds: readonly string[];
  onFeedback: (f: Feedback | null) => void;
}) {
  const updateAlbum = useMutation(api.albums.update);
  const updateGroup = useMutation(api.groups.update);
  const setProfilePhoto = useMutation(api.users.setProfilePhoto);
  const removeFromAlbum = useMutation(api.albums.removePhoto);
  const removePhoto = useMutation(api.photos.remove);
  const flagPhoto = useMutation(api.photos.flag);
  const openFor = useRef<string | null>(null);
  // WP17d A-invariant 12: de ref houdt een tweede tik tegen (ook binnen één
  // render), de state laat het scherm zien dat het delen bezig is.
  const shareBusy = useRef(false);
  const [sharing, setSharing] = useState(false);

  useEffect(() => {
    if (openFor.current !== null && !photoIds.includes(openFor.current)) {
      openFor.current = null;
      dismissActionMenu();
    }
  }, [photoIds]);

  // WP33 invariant 10 (besluit 2): `tap` na een rode bevestigingsknop; de
  // tik komt als de groene melding verschijnt, nooit bij een fout.
  const attempt = useCallback(
    async (run: () => Promise<unknown>, done: Feedback, failed: Feedback = FAILED, tap = false) => {
      try {
        await run();
        onFeedback(done);
        if (tap) successTap();
      } catch {
        onFeedback(failed);
      }
    },
    [onFeedback],
  );

  // WP17d besluit 3: bij andermans foto eerst één regel dat hij de app verlaat.
  const share = useCallback(
    (photo: MenuPhoto) => {
      const run = async () => {
        if (shareBusy.current) return;
        shareBusy.current = true;
        setSharing(true);
        try {
          const outcome = await sharePhoto(photo);
          if (outcome === "unavailable") onFeedback(SHARE_FAILED);
        } catch {
          onFeedback(SHARE_FAILED);
        } finally {
          shareBusy.current = false;
          setSharing(false);
        }
      };
      // Tijdens het delen doet een nieuwe tik op "Delen" niets, ook niet bij een andere foto.
      if (shareBusy.current) return;
      const base = ctx ? shareNotice({ me: ctx.me, ownerId: photo.ownerId, ownerName: photo.ownerName }) : null;
      const notice = base && photo.isVideo ? base.replace(/^Deze foto/, "Dit filmpje") : base;
      if (notice === null) {
        void run();
        return;
      }
      Alert.alert(
        photo.isVideo ? "Filmpje delen?" : "Foto delen?",
        notice,
        [
          { text: "Annuleren", style: "cancel" },
          { text: "Delen", onPress: () => void run() },
        ],
        CANCELABLE,
      );
    },
    [ctx, sharePhoto, onFeedback],
  );

  const perform = useCallback(
    (action: MenuAction, photo: MenuPhoto) => {
      const { photoId } = photo;
      if (action === "share") {
        share(photo);
        return;
      }
      if (action === "location") {
        router.push(place ? locationPath(place.groupId, place.albumId, photoId) : myLocationPath(photoId));
        return;
      }
      if (action === "rotate") {
        router.push(place ? rotatePath(place.groupId, place.albumId, photoId) : myRotatePath(photoId));
        return;
      }
      // Wat bij een album hoort, kan alleen in een album (A-invariant 13).
      if (place === null && (action === "albumCover" || action === "groupCover" || action === "removeFromAlbum")) return;
      const groupId = place?.groupId as Id<"groups">;
      const albumId = place?.albumId as Id<"albums">;
      switch (action) {
        case "albumCover":
          void attempt(() => updateAlbum({ albumId, coverPhotoId: photoId }), SUCCESS.albumCover);
          return;
        case "groupCover":
          void attempt(() => updateGroup({ groupId, coverPhotoId: photoId }), SUCCESS.groupCover);
          return;
        case "profilePhoto": {
          // Invariant 6, WP27 invariant 2: eerst zeggen dat een profielfoto
          // openbaar is; bij de foto van een ander ook van wie hij is, en dat
          // die er geen bericht van krijgt (besluit 5).
          const notice = profilePhotoNotice({ isMe: ctx?.me === photo.ownerId, name: photo.ownerName });
          Alert.alert(
            notice.title,
            notice.message,
            [
              { text: "Annuleren", style: "cancel" },
              {
                text: "Instellen",
                onPress: () => void attempt(() => setProfilePhoto({ photoId }), SUCCESS.profilePhoto),
              },
            ],
            CANCELABLE,
          );
          return;
        }
        case "removeFromAlbum": {
          const run = (confirmed: boolean) =>
            void attempt(() => removeFromAlbum({ albumId, photoId }), SUCCESS.removeFromAlbum, FAILED, confirmed);
          // Besluit 3: alleen bij de foto van een ander; die zet alleen de eigenaar terug.
          if (ctx && photo.ownerId !== ctx.me) {
            confirm(
              "Uit dit album halen?",
              "Dit is de foto van een ander. Alleen de eigenaar kan hem weer in het album zetten.",
              "Uit album halen",
              () => run(true),
            );
          } else {
            run(false);
          }
          return;
        }
        case "delete":
          // Invariant 2: altijd eerst vragen, en zeggen wat er weggaat.
          confirm(photo.isVideo ? "Filmpje overal verwijderen?" : "Foto overal verwijderen?", deleteMessage({ count: 1, videos: photo.isVideo === true ? 1 : 0 }), "Verwijderen", () =>
            void attempt(() => removePhoto({ photoId }), { kind: "success", title: deletedTitle(photo.isVideo === true) }, FAILED, true),
          );
          return;
        case "flag":
          // WP20: eerst vragen, zoals v1. De melder blijft anoniem (invariant 1).
          confirm(
            "Foto melden als ongepast?",
            "De eigenaar krijgt hiervan bericht, zonder jouw naam. Maakt de eigenaar geen bezwaar, dan wordt de foto na 14 dagen verwijderd.",
            "Melden",
            () => void attempt(() => flagPhoto({ photoId }), SUCCESS.flag, FLAG_FAILED, true),
          );
          return;
      }
    },
    [place, ctx, share, attempt, updateAlbum, updateGroup, setProfilePhoto, removeFromAlbum, removePhoto, flagPhoto],
  );

  const actionsFor = useCallback(
    (photo: MenuPhoto | undefined) => (shareOnly ? shareOnlyActions(ctx, photo) : menuActions(ctx, photo, place)),
    [ctx, place, shareOnly],
  );

  // WP50: `extra` (de gezichtsacties) staat boven de acties van de foto.
  const open = useCallback(
    (photo: MenuPhoto, extra: readonly ExtraMenuItem[] = []) => {
      const actions = actionsFor(photo);
      if (actions.length === 0 && extra.length === 0) return;
      onFeedback(null);
      const options = [...extra.map((e) => e.label), ...actions.map(menuActionLabel), "Annuleren"];
      // Verwijderen en melden zijn rood; ze staan nooit samen in het menu.
      const destructive = actions.findIndex((a) => a === "delete" || a === "flag");
      openFor.current = photo.photoId;
      showActionMenu(
        {
          options,
          cancelButtonIndex: options.length - 1,
          ...(destructive >= 0 ? { destructiveButtonIndex: extra.length + destructive } : {}),
        },
        (index) => {
          openFor.current = null;
          if (index < extra.length) {
            extra[index]?.onSelect();
            return;
          }
          const action = actions[index - extra.length];
          if (action) perform(action, photo);
        },
      );
    },
    [actionsFor, onFeedback, perform],
  );

  // WP17d A-invariant 13: "is er een menu?" met dezelfde plek als `open`.
  // WP50: met `extra` regels telt het menu ook.
  const hasActions = useCallback(
    (photo: MenuPhoto | undefined, extra = 0) => photo !== undefined && (actionsFor(photo).length > 0 || extra > 0),
    [actionsFor],
  );

  return { open, sharing, hasActions };
}

// --- Selectie (invariant 7, A-keuze 2) -------------------------------------------------

function photos(n: number): string {
  return n === 1 ? "1 foto" : `${n} foto's`;
}

const DONE: Record<SelectionAction, string> = {
  delete: "verwijderd",
  removeFromAlbum: "uit het album gehaald",
  addToAlbum: "toegevoegd aan het album",
};

export function useSelectionActions({
  albumId,
  ctx,
  onFeedback,
  onDone,
  onBusyChange,
}: {
  // Het album van de selectie; in Mijn foto's geen (dan geen "uit album").
  albumId?: Id<"albums">;
  ctx: MenuContext | undefined;
  onFeedback: (f: Feedback | null) => void;
  onDone: () => void;
  // Zodat de balk kan laten zien dat hij bezig is.
  onBusyChange?: (busy: boolean) => void;
}) {
  const removeFromAlbum = useMutation(api.albums.removePhoto);
  const removePhoto = useMutation(api.photos.remove);
  const addToAlbum = useMutation(api.albums.addPhoto);
  // Fix-cyclus 1, invariant 15: één ronde tegelijk. Een ref, geen state: een
  // tweede tik vóór de volgende render ziet hem ook.
  const busy = useRef(false);

  return useCallback(
    // WP17c: bij "addToAlbum" is `target` het gekozen album.
    (action: SelectionAction, selected: readonly MenuPhoto[], target?: Id<"albums">) => {
      if (busy.current || !ctx || selected.length === 0) return;
      if (action === "removeFromAlbum" && !albumId) return;
      if (action === "addToAlbum" && !target) return;
      onFeedback(null);
      const plan = selectionPlan(action, selected, ctx);
      // WP33 invariant 10 (besluit 2): na een rode bevestigingsknop een tik,
      // alleen als alles lukte (deels mislukt: geen tik).
      const finish = async (confirmed = false) => {
        if (busy.current) return;
        busy.current = true;
        onBusyChange?.(true);
        // Per foto: wat mag, gebeurt; wat de backend daarna nog weigert, telt als mislukt.
        const results = await Promise.allSettled(
          plan.allowed.map((photoId) =>
            action === "delete"
              ? removePhoto({ photoId })
              : action === "addToAlbum"
                ? addToAlbum({ albumId: target!, photoId })
                : removeFromAlbum({ albumId: albumId!, photoId }),
          ),
        );
        busy.current = false;
        onBusyChange?.(false);
        // Invariant 3: "stond er al in" is geen fout; elke andere weigering wel.
        let failed = 0;
        let alreadyIn = 0;
        for (const r of results) {
          if (r.status === "fulfilled") continue;
          if (action === "addToAlbum" && addOutcome(r.reason) === "alreadyIn") alreadyIn++;
          else failed++;
        }
        const done = plan.allowed.length - failed - alreadyIn;
        const summary = selectionSummary(action, { done, notAllowed: plan.notAllowed.length, failed, alreadyIn });
        const feedback: Feedback =
          summary === null
            ? { kind: "success", title: `${photos(done)} ${DONE[action]}` }
            : {
                // Alleen "stond er al in": geen fout.
                kind: failed > 0 || plan.notAllowed.length > 0 ? "error" : "success",
                title: done > 0 ? `${photos(done)} ${DONE[action]}` : "Er is niets veranderd",
                message: summary,
              };
        onFeedback(feedback);
        if (confirmed && feedback.kind === "success" && done > 0) successTap();
        onDone();
      };
      if (plan.allowed.length === 0) {
        void finish();
        return;
      }
      const notMine = plan.notAllowed.length;
      if (action === "addToAlbum") {
        void finish();
        return;
      }
      if (action === "delete") {
        const rest = notMine > 0 ? ` ${photos(notMine)} van anderen blijven staan.` : "";
        const n = plan.allowed.length;
        const videos = selected.filter((p) => p.isVideo === true && plan.allowed.includes(p.photoId)).length;
        confirm(`${photos(n)} overal verwijderen?`, `${deleteMessage({ count: n, videos })}${rest}`, "Verwijderen", () => void finish(true));
        return;
      }
      // Besluit 3: bevestigen als er een foto van een ander bij zit.
      const othersAllowed = selected.filter((p) => plan.allowed.includes(p.photoId) && p.ownerId !== ctx.me).length;
      if (othersAllowed > 0) {
        confirm(
          `${photos(plan.allowed.length)} uit dit album halen?`,
          `Daarbij ${othersAllowed === 1 ? "is 1 foto" : `zijn ${othersAllowed} foto's`} van een ander. Alleen de eigenaar kan die weer in het album zetten.`,
          "Uit album halen",
          () => void finish(true),
        );
        return;
      }
      void finish();
    },
    [albumId, ctx, onFeedback, onDone, onBusyChange, removeFromAlbum, removePhoto, addToAlbum],
  );
}

// --- Bouwstenen voor de schermen --------------------------------------------------------

// Rechtsboven in het detail: "Acties", met icoon en label (design.md §9).
// WP46: `onDark` voor de kop over een foto op zwart (liggend schermvullend).
// WP50 C1: ook in de kop van "Foto's met …", met een eigen label.
// WP57 A7: `busy` als het menu merkbaar wacht op de gezichtsactie: een
// spinner in de knop (design.md §6). De knop blijft even breed en reageert.
export function ActionsButton({
  onPress,
  onDark = false,
  busy = false,
  accessibilityLabel = "Acties voor deze foto",
}: {
  onPress: () => void;
  onDark?: boolean;
  busy?: boolean;
  accessibilityLabel?: string;
}) {
  const { colors } = useTheme();
  const tint = onDark ? photoLayers.text : colors.primary;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ busy }}
      onPress={onPress}
      hitSlop={space.s}
      style={({ pressed }) => [styles.actions, pressed && styles.pressed]}
    >
      {busy ? (
        <View style={styles.actionsIcon}>
          <ActivityIndicator size="small" color={tint} />
        </View>
      ) : (
        <Icon name="more" size={22} color={tint} />
      )}
      <Text variant="button" color="primary" style={onDark ? { color: tint } : undefined} maxFontSizeMultiplier={1.3}>
        Acties
      </Text>
    </Pressable>
  );
}

// WP17d A-invariant 12: zolang *groot* wordt opgehaald en klaargemaakt, staat
// er dat het delen bezig is (op 4G een paar seconden).
export function SharingProgress() {
  const { colors } = useTheme();
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel="Foto klaarmaken om te delen"
      accessibilityLiveRegion="polite"
      style={[progress.row, { backgroundColor: colors.surface, borderColor: colors.line }]}
    >
      <ActivityIndicator color={colors.primary} />
      <Text variant="body">Foto klaarmaken om te delen…</Text>
    </View>
  );
}

const progress = StyleSheet.create({
  row: {
    minHeight: size.touchMin,
    flexDirection: "row",
    alignItems: "center",
    gap: space.s,
    paddingHorizontal: space.m,
    paddingVertical: space.s,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12, // radius.listBlock; de theme-mocks in de tests kennen geen radius
  },
});

// De melding na een actie, met "Oké" om hem weg te halen.
export function ActionFeedback({ feedback, onClose }: { feedback: Feedback; onClose: () => void }) {
  const { link } = feedback;
  return (
    <Notice kind={feedback.kind} title={feedback.title} message={feedback.message}>
      {link && (
        <SmallButton
          title={link.title}
          onPress={() => {
            onClose();
            link.onPress();
          }}
        />
      )}
      <SmallButton title="Oké" onPress={onClose} />
    </Notice>
  );
}

const styles = StyleSheet.create({
  actions: {
    minHeight: size.touchMin,
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    paddingHorizontal: space.xs,
  },
  pressed: { opacity: 0.6 },
  actionsIcon: { width: 22, height: 22, alignItems: "center", justifyContent: "center" },
});

// Voor de selectiebalk en de melding onderaan het raster.
export function BottomPanel({ children }: { children: ReactNode }) {
  const { colors } = useTheme();
  return (
    <View style={[panel.bar, { backgroundColor: colors.surface, borderTopColor: colors.line }]}>
      <View style={panel.column}>{children}</View>
    </View>
  );
}

const panel = StyleSheet.create({
  bar: { borderTopWidth: StyleSheet.hairlineWidth, paddingVertical: space.m },
  column: {
    width: "100%",
    maxWidth: size.maxTextColumn,
    alignSelf: "center",
    paddingHorizontal: size.screenMargin,
    gap: space.m,
  },
});
