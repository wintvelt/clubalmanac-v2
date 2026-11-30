import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { router, usePreventRemove, type NativeStackNavigationOptions } from "expo-router";
import { ConvexError } from "convex/values";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Alert,
  Modal,
  PixelRatio,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { Id } from "../../../convex/_generated/dataModel";
import { Button } from "../components/Button";
import { FounderKey } from "../components/FounderButton";
import { Icon } from "../components/Icon";
import { ListSection } from "../components/ListRow";
import { Notice } from "../components/Notice";
import { PhotoImage } from "../components/Photo";
import { QueryBoundary } from "../components/QueryBoundary";
import { SmallButton } from "../components/SmallButton";
import { LoadingState } from "../components/States";
import { Text } from "../components/Text";
import { api } from "../convexApi";
import { useScreenReader } from "../data/accessibility";
import { READ_ONLY } from "../data/readOnly";
import { useLiveQuery } from "../data/useLiveQuery";
import {
  cropFormat,
  faceChoices,
  faceCrop,
  faceFrame,
  faceMenuItems,
  faceMenuLabel,
  faceRefusal,
  facesOn,
  founderFaceGroup,
  peopleLine,
  type FaceAction,
  type FaceChoice,
  type FaceMenuItem,
  type Rect,
} from "../lib/faces";
import { consentPath } from "../lib/groupRoutes";
import { size, space, useTheme } from "../theme";
import type { ExtraMenuItem, Feedback } from "./PhotoMenu";
import { useHideTabBar } from "./SelectionBar";

// WP50: gezichtsherkenning in het foto-detail (besluit 2, A-invarianten 1, 3-9,
// 14). Spec: docs/work-packages/WP50-gezichten-app.md. De gezichts-reads lopen
// alleen voor de foto in beeld, en pas als de foto meedoet (`facesOn`): eerst
// `albums.listForPhoto` en `groups.listMine` (die het detail al heeft), dan
// pas `faces.onPhoto`. Op het web niets (C7), bij een filmpje niets (C8).

type OnPhoto = FunctionReturnType<typeof api.faces.onPhoto>;
type ShownFace = OnPhoto["faces"][number];
type Person = OnPhoto["people"][number];

export type PhotoFaces = {
  people: Person[];
  faces: ShownFace[];
  /** `faces.myConsent`; undefined zolang hij laadt. */
  consent: boolean | undefined;
  /** De groep voor de opties van de oprichter (A-invariant 1), of null. */
  founderGroupId: Id<"groups"> | null;
};

/** Wat de probe meldt: de gezichten van één foto, of null (doet niet mee, of laadt nog). */
export type FacesReport = { photoId: string; faces: PhotoFaces | null };

type FacePhoto = {
  photoId: Id<"photos">;
  exifOrientation?: number;
  hasFormats?: boolean;
  isVideo?: boolean;
};

// --- De reads (A-invarianten 1, 14) --------------------------------------------------

/**
 * Laadt de gezichten van de foto in beeld en meldt ze aan het detail. Tekent
 * zelf niets. Een eigen grens: verdwijnt de foto of de toegang, dan meldt hij
 * "doet niet mee" en blijft het detail staan.
 */
export function PhotoFacesProbe({
  photoId,
  routeGroupId,
  me,
  isVideo,
  onReport,
}: {
  photoId: Id<"photos">;
  routeGroupId: Id<"groups"> | null;
  me: Id<"users">;
  isVideo: boolean;
  onReport: (report: FacesReport) => void;
}) {
  if (READ_ONLY || isVideo) return <Report photoId={photoId} faces={null} onReport={onReport} />;
  return (
    <QueryBoundary key={photoId} fallback={() => <Report photoId={photoId} faces={null} onReport={onReport} />}>
      <Probe photoId={photoId} routeGroupId={routeGroupId} me={me} onReport={onReport} />
    </QueryBoundary>
  );
}

function Report({
  photoId,
  faces,
  onReport,
}: {
  photoId: string;
  faces: PhotoFaces | null;
  onReport: (report: FacesReport) => void;
}) {
  useEffect(() => {
    onReport({ photoId, faces });
  }, [photoId, faces, onReport]);
  return null;
}

function Probe({
  photoId,
  routeGroupId,
  me,
  onReport,
}: {
  photoId: Id<"photos">;
  routeGroupId: Id<"groups"> | null;
  me: Id<"users">;
  onReport: (report: FacesReport) => void;
}) {
  const photoGroups = useLiveQuery(api.albums.listForPhoto, { photoId });
  const myGroups = useLiveQuery(api.groups.listMine, {});
  const on = facesOn({ photoGroups, myGroups });
  const founderGroupId = founderFaceGroup({ me, routeGroupId, photoGroups, myGroups }) as Id<"groups"> | null;
  if (!on) return <Report photoId={photoId} faces={null} onReport={onReport} />;
  return <OnPhotoProbe photoId={photoId} founderGroupId={founderGroupId} onReport={onReport} />;
}

function OnPhotoProbe({
  photoId,
  founderGroupId,
  onReport,
}: {
  photoId: Id<"photos">;
  founderGroupId: Id<"groups"> | null;
  onReport: (report: FacesReport) => void;
}) {
  const data = useLiveQuery(api.faces.onPhoto, { photoId });
  const consent = useLiveQuery(api.faces.myConsent, {});
  const faces = useMemo<PhotoFaces | null>(
    () => (data ? { people: data.people, faces: data.faces, consent, founderGroupId } : null),
    [data, consent, founderGroupId],
  );
  return <Report photoId={photoId} faces={faces} onReport={onReport} />;
}

/** De gezichten van de foto in beeld uit de laatste melding, of null. */
export function useFacesFor(photoId: string | undefined) {
  const [report, setReport] = useState<FacesReport | null>(null);
  const faces = report !== null && report.photoId === photoId ? report.faces : null;
  return { faces, onReport: setReport };
}

// --- "Op deze foto" (A-invariant 3) --------------------------------------------------------

/**
 * In het infoblok, boven "In album". Elke naam is een eigen tikvlak van
 * minstens 44 pt en opent "Foto's met …"; met grote letters lopen de namen
 * door op de volgende regel. Geen namen: geen regel.
 */
export function PeopleLine({
  me,
  faces,
  exifOrientation,
  inset = true,
  onPerson,
}: {
  me: string;
  faces: PhotoFaces | null;
  exifOrientation: number | undefined;
  inset?: boolean;
  onPerson: (userId: Id<"users">, name: string | null) => void;
}) {
  if (!faces) return null;
  const line = peopleLine({ me, people: faces.people, faces: faces.faces, exifOrientation });
  if (line.length === 0) return null;
  const names = new Map(faces.people.map((p) => [p._id as string, p.name?.trim() || null]));
  return (
    <View style={[styles.people, inset && styles.inset]}>
      {/* VoiceOver leest de kop en daarna elke naam als link; de kop herhaalt de namen niet. */}
      <Text variant="albumMeta" color="muted" accessibilityLabel="Op deze foto">
        Op deze foto:
      </Text>
      <View style={styles.names}>
        {line.map((p, i) => (
          <Pressable
            key={p.userId}
            accessibilityRole="link"
            accessibilityLabel={p.label}
            accessibilityHint={p.userId === me ? "Opent de foto's met jou" : "Opent de foto's met deze persoon"}
            onPress={() => onPerson(p.userId as Id<"users">, p.userId === me ? null : (names.get(p.userId) ?? null))}
            style={({ pressed }) => [styles.name, pressed && styles.pressed]}
          >
            <Text variant="albumMeta" color="primary">
              {p.label}
              {i < line.length - 1 ? "," : ""}
            </Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

// --- De acties (A-invarianten 4-7, 9) -----------------------------------------------------

type Step = { photoId: string; kind: "self" } | { photoId: string; kind: "founder"; groupId: Id<"groups"> };

// Een menu dat net dichtgaat (het actieblad van iOS), en meteen een nieuw
// scherm erover: even wachten, anders verschijnt het tweede niet.
function afterMenu(run: () => void) {
  setTimeout(run, Platform.OS === "ios" ? 300 : 0);
}

const CONSENT_QUESTION =
  "Leden van je groepen zien dan op welke foto's je staat. Je zet het uit in Profiel, Gezichtsherkenning.";

/** De melding van een weigering in de vorm van het detail (design.md §6). */
export function refusalFeedback(
  error: unknown,
  opts: { action: FaceAction; by: "self" | "founder"; withFace: boolean; name: string | null },
): Feedback {
  const r = faceRefusal(error, opts);
  return {
    kind: "error",
    title: r.title,
    message: r.message,
    ...(r.toConsent ? { link: { title: "Naar gezichtsherkenning", onPress: () => router.push(consentPath()) } } : {}),
  };
}

export type Target = { userId: Id<"users">; name: string | null };

/** De kiesstand op de foto in het detail (fix-cyclus 3, besluit Wouter). */
export type FacePick = {
  photoId: string;
  founder: boolean;
  target: Target;
  /** Of het doel nu op de foto staat (C5: de oprichter kan hem eraf halen). */
  onPhoto: boolean;
  busy: boolean;
  notice: Feedback | null;
  /** Met een gezicht: "dit gezicht"; zonder: "staat erop, maar zonder smoeltje". */
  choose: (faceId?: Id<"faces">) => void;
  /** C5: de oprichter haalt het lid van de foto af. */
  remove: () => void;
  cancel: () => void;
};

type PickState =
  | { photoId: string; kind: "self" }
  | { photoId: string; kind: "founder"; groupId: Id<"groups">; target: Target | null };

/**
 * De gezichtsacties onder Acties (`extra`, boven de bestaande), de kiesstand
 * op de foto (`pick`, fix-cyclus 3: geen blad meer met dezelfde foto) en bij
 * "Wie staat erop…" eerst de lidkeuze (`sheet`).
 */
export function useFaceActions({
  me,
  photo,
  faces,
  onFeedback,
}: {
  me: Id<"users"> | undefined;
  photo: FacePhoto | undefined;
  faces: PhotoFaces | null;
  onFeedback: (feedback: Feedback | null) => void;
}): { extra: ExtraMenuItem[]; pick: FacePick | null; sheet: ReactNode } {
  const assign = useMutation(api.faces.assign);
  const unassign = useMutation(api.faces.unassign);
  const setConsent = useMutation(api.faces.setConsent);
  const [state, setState] = useState<PickState | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Feedback | null>(null);
  const inFlight = useRef(false);
  const photoId = photo?.photoId;

  const start = useCallback((next: PickState | null) => {
    setNotice(null);
    setState(next);
  }, []);

  // De foto verdwijnt, of doet niet meer mee (de schakelaar ging uit): de kiesstand sluit.
  const open = state !== null && state.photoId === photoId && faces !== null;
  useEffect(() => {
    if (state === null || open) return;
    start(null);
    if (state.photoId === photoId) {
      onFeedback(
        refusalFeedback(new ConvexError({ code: "NOT_MEMBER" }), {
          action: "assign",
          by: state.kind === "self" ? "self" : "founder",
          withFace: false,
          name: null,
        }),
      );
    }
  }, [open, state]); // eslint-disable-line react-hooks/exhaustive-deps

  // Zolang `myConsent` laadt, staat "Dit ben ik…" er niet: anders vraagt de app
  // om toestemming die er misschien al is.
  const items: FaceMenuItem[] =
    me && photo
      ? faceMenuItems({
          on: faces !== null,
          me,
          people: faces?.people,
          founderGroupId: faces?.founderGroupId ?? null,
          isVideo: photo.isVideo === true,
        }).filter((item) => item !== "thisIsMe" || faces?.consent !== undefined)
      : [];

  const perform = useCallback(
    (item: FaceMenuItem) => {
      if (!me || !photoId || !faces) return;
      onFeedback(null);
      if (item === "whoIsOn") {
        const groupId = faces.founderGroupId;
        if (groupId) afterMenu(() => start({ photoId, kind: "founder", groupId, target: null }));
        return;
      }
      if (item === "thisIsMe") {
        if (faces.consent === undefined) return;
        if (faces.consent === true) {
          start({ photoId, kind: "self" });
          return;
        }
        // A-invariant 5: zonder toestemming eerst de vraag; wie aanzet, gaat verder bij deze foto.
        afterMenu(() =>
          Alert.alert(
            "Gezichtsherkenning aanzetten?",
            CONSENT_QUESTION,
            [
              { text: "Annuleren", style: "cancel" },
              {
                text: "Aanzetten",
                onPress: () => {
                  void (async () => {
                    try {
                      await setConsent({ on: true });
                      start({ photoId, kind: "self" });
                    } catch (error) {
                      onFeedback(
                        refusalFeedback(error, { action: "setConsent", by: "self", withFace: false, name: null }),
                      );
                    }
                  })();
                },
              },
            ],
            { cancelable: true },
          ),
        );
        return;
      }
      // A-invariant 6: meteen, zonder vraag (terug te draaien met "Dit ben ik…").
      if (inFlight.current) return;
      inFlight.current = true;
      void (async () => {
        try {
          await unassign({ photoId, userId: me });
          onFeedback({ kind: "success", title: "Je staat niet meer op deze foto" });
        } catch (error) {
          onFeedback(refusalFeedback(error, { action: "unassign", by: "self", withFace: false, name: null }));
        } finally {
          inFlight.current = false;
        }
      })();
    },
    [me, photoId, faces, onFeedback, setConsent, unassign, start],
  );

  const extra = items.map((item) => ({
    // C4 (besluit na A): de sleutel als emoji in het menu.
    label: item === "whoIsOn" ? `${faceMenuLabel(item)} \u{1F511}` : faceMenuLabel(item),
    onSelect: () => perform(item),
  }));

  const founder = state?.kind === "founder";
  const target: Target | null =
    state === null || !me ? null : state.kind === "self" ? { userId: me, name: null } : state.target;
  const Who = target?.name ?? "Dit lid";

  const run = (kind: "assign" | "unassign", faceId?: Id<"faces">) => {
    if (!target || !photoId || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setNotice(null);
    void (async () => {
      try {
        if (kind === "assign") {
          await assign({ photoId: photoId, userId: target.userId, ...(faceId ? { faceId } : {}) });
          start(null);
          onFeedback({ kind: "success", title: founder ? `${Who} staat op deze foto` : "Je staat op deze foto" });
        } else {
          await unassign({ photoId: photoId, userId: target.userId });
          start(null);
          onFeedback({ kind: "success", title: `${Who} staat niet meer op deze foto` });
        }
      } catch (error) {
        // De kiesstand blijft; de melding staat in de kiesbalk (A-invariant 8:
        // ook bij een gezicht dat net weg is).
        const feedback = refusalFeedback(error, {
          action: kind,
          by: founder ? "founder" : "self",
          withFace: faceId !== undefined,
          name: target.name,
        });
        const link = feedback.link;
        setNotice(
          link
            ? {
                ...feedback,
                link: {
                  title: link.title,
                  onPress: () => {
                    start(null);
                    link.onPress();
                  },
                },
              }
            : feedback,
        );
      } finally {
        inFlight.current = false;
        setBusy(false);
      }
    })();
  };

  const pick: FacePick | null =
    open && target && faces
      ? {
          photoId: state.photoId,
          founder,
          target,
          onPhoto: faces.people.some((p) => p._id === target.userId),
          busy,
          notice,
          choose: (faceId) => run("assign", faceId),
          remove: () => run("unassign"),
          cancel: () => start(null),
        }
      : null;

  // "Wie staat erop…": eerst een lid kiezen (mag een blad blijven).
  const sheet =
    me && state?.kind === "founder" ? (
      <MemberPickerSheet
        groupId={state.groupId}
        me={me}
        self={false}
        title="Wie staat erop?"
        founderKey
        visible={open && state.target === null}
        onClose={() => start(null)}
        onChoose={(chosen) => setState({ ...state, target: chosen })}
      />
    ) : null;

  return { extra, pick, sheet };
}

// WP42 A14: op Android vult de Modal het scherm, dus ook de rand bovenaan.
const EDGES =
  Platform.OS === "android" ? (["top", "left", "right", "bottom"] as const) : (["left", "right", "bottom"] as const);

/**
 * Een lid kiezen (A-invariant 7, besluit Wouter in de gate): de leden van de
 * groep, wie toestemming gaf te kiezen, de anderen grijs en niet te kiezen
 * met "geen toestemming". Een eigen lijst, geen systeemmenu: dat kan geen
 * grijze regel tonen. `self`: "Jij" bovenaan (Gezichten indelen) of niet
 * (Wie staat erop…: dat doet de oprichter met "Dit ben ik…").
 */
export function MemberPicker({
  groupId,
  me,
  self,
  onChoose,
}: {
  groupId: Id<"groups">;
  me: Id<"users">;
  self: boolean;
  onChoose: (target: Target) => void;
}) {
  return (
    <QueryBoundary
      fallback={() => (
        <View style={[styles.column, styles.list]}>
          <Notice kind="error" title="Dat lukt nu niet" message="Probeer het later opnieuw." />
        </View>
      )}
    >
      <MemberPickerContent groupId={groupId} me={me} self={self} onChoose={onChoose} />
    </QueryBoundary>
  );
}

function MemberPickerContent({
  groupId,
  me,
  self,
  onChoose,
}: {
  groupId: Id<"groups">;
  me: Id<"users">;
  self: boolean;
  onChoose: (target: Target) => void;
}) {
  const members = useLiveQuery(api.groups.listMembers, { groupId });
  const consenting = useLiveQuery(api.faces.consentingMembers, { groupId });
  if (members === undefined || consenting === undefined) return <LoadingState label="Leden laden…" />;
  const allowed = new Set(consenting.map((m) => m._id as string));
  const rows = members
    .filter((m) => self || m.membership.userId !== me)
    .map((m) => {
      const isMe = m.membership.userId === me;
      const name = m.user?.name?.trim() || null;
      return {
        userId: m.membership.userId,
        name,
        label: isMe ? "Jij" : (name ?? "Naam onbekend"),
        isMe,
        can: allowed.has(m.membership.userId),
      };
    })
    .sort(
      (a, b) =>
        Number(b.isMe) - Number(a.isMe) ||
        Number(b.can) - Number(a.can) ||
        (a.name === null ? 1 : 0) - (b.name === null ? 1 : 0) ||
        a.label.localeCompare(b.label, "nl"),
    );
  return (
    <ScrollView contentContainerStyle={[styles.column, styles.list]}>
      {!rows.some((r) => r.can) && (
        <Text color="muted">{rows.length === 0 ? "Er is nog geen ander lid." : "Niemand te kiezen."}</Text>
      )}
      <ListSection>
        {rows.map((r) => (
          <MemberPickRow
            key={r.userId}
            label={r.label}
            can={r.can}
            onPress={() => onChoose({ userId: r.userId, name: r.isMe ? null : r.name })}
          />
        ))}
      </ListSection>
    </ScrollView>
  );
}

function MemberPickRow({ label, can, onPress }: { label: string; can: boolean; onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={can ? label : `${label}, geen toestemming`}
      accessibilityState={{ disabled: !can }}
      disabled={!can}
      onPress={onPress}
      style={({ pressed }) => [styles.pickRow, pressed && can && { backgroundColor: colors.line }]}
    >
      <Icon name="user" color={can ? colors.primary : colors.muted} />
      <View style={styles.pickText}>
        <Text variant="listRow" color={can ? "text" : "muted"}>
          {label}
        </Text>
        {!can && (
          <Text variant="albumMeta" color="muted">
            geen toestemming
          </Text>
        )}
      </View>
      {can && <Icon name="chevron" size={20} color={colors.muted} />}
    </Pressable>
  );
}

/** De lidkeuze in een blad, met Annuleren ("Dit is…", "Wie staat erop…"). */
export function MemberPickerSheet({
  groupId,
  me,
  visible,
  onChoose,
  onClose,
  self = true,
  title = "Wie is dit?",
  founderKey = false,
}: {
  groupId: Id<"groups">;
  me: Id<"users">;
  visible: boolean;
  onChoose: (target: Target) => void;
  onClose: () => void;
  self?: boolean;
  title?: string;
  // C4: bij "Wie staat erop…" de sleutel naast de titel.
  founderKey?: boolean;
}) {
  const { colors } = useTheme();
  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <SafeAreaView edges={EDGES} style={[styles.fill, { backgroundColor: colors.bg }]}>
        <View style={[styles.header, { borderBottomColor: colors.line }]}>
          <Pressable
            accessibilityRole="button"
            onPress={onClose}
            hitSlop={space.s}
            style={({ pressed }) => [styles.headerButton, pressed && styles.pressed]}
          >
            <Text variant="button" color="primary">
              Annuleren
            </Text>
          </Pressable>
          <View style={styles.headerTitle}>
            <Text variant="navTitle" accessibilityRole="header" style={styles.centerText}>
              {title}
            </Text>
            {founderKey && <FounderKey />}
          </View>
          <View style={styles.headerButton} />
        </View>
        {visible && <MemberPicker groupId={groupId} me={me} self={self} onChoose={onChoose} />}
      </SafeAreaView>
    </Modal>
  );
}

type Size = { width: number; height: number };

// A-invariant 8: een tikvlak van minstens 44 × 44 pt rond het midden van het kader.
function hitRect(r: Rect): Rect {
  const width = Math.max(r.width, size.touchMin);
  const height = Math.max(r.height, size.touchMin);
  return { left: r.left + r.width / 2 - width / 2, top: r.top + r.height / 2 - height / 2, width, height };
}

/**
 * Wat de kiesstand met de rest van het detail doet (fix-cyclus 3, aanvulling
 * Wouter): geen Acties en geen terugknop in de kop (alleen "Annuleren" in de
 * kiesbalk sluit); in de zwarte standen geen kop (hij zou over de kiesbalk
 * liggen); de tabbalk weg, zoals schermvullend; terugvegen en de terugknop
 * van het systeem sluiten eerst de kiesstand. Geeft de opties voor de kop.
 */
export function usePickChrome(
  pick: FacePick | null,
  { standHidesTabBar, black }: { standHidesTabBar: boolean; black: boolean },
): NativeStackNavigationOptions {
  const picking = pick !== null;
  const cancel = useRef(pick?.cancel);
  cancel.current = pick?.cancel;
  // Haalt de stand de tabbalk al weg, dan niet nog eens (één eigenaar per wissel).
  useHideTabBar(picking && !standHidesTabBar);
  usePreventRemove(picking, () => cancel.current?.());
  if (!picking) return {};
  return {
    headerBackVisible: false,
    headerLeft: () => null,
    headerRight: undefined,
    gestureEnabled: false,
    ...(black ? { headerShown: false } : {}),
  };
}

/** De maat van het geladen beeld per foto, uit `onImageSize` van de pagina's (A-invariant 8). */
export function useImageSizes() {
  const [sizes, setSizes] = useState<Record<string, Size>>({});
  const report = useCallback(
    (photoId: string) => (image: Size) =>
      setSizes((before) => {
        const known = before[photoId];
        if (known && known.width === image.width && known.height === image.height) return before;
        return { ...before, [photoId]: image };
      }),
    [],
  );
  return { of: (photoId: string | undefined) => (photoId ? sizes[photoId] : undefined), report };
}

/** Hoeveel ruimte de kiesbalk boven en onder de foto inneemt. */
export type PickInsets = { top: number; bottom: number };

/**
 * De kiesbalken op de foto in het detail: bovenaan de opdracht met
 * "Annuleren", onderaan "… staat erop, maar zonder smoeltje" en een melding.
 * De foto staat ertussen (kleiner, zodat geen kader onder een balk valt). De
 * kaders zelf staan in de foto (`facePickLayer`), zodat ze meezoomen.
 */
export function FacePickOverlay({ pick, onInsets }: { pick: FacePick; onInsets: (insets: PickInsets) => void }) {
  const [bars, setBars] = useState<PickInsets>({ top: 0, bottom: 0 });
  const measure = (key: "top" | "bottom") => (e: LayoutChangeEvent) => {
    const h = Math.ceil(e.nativeEvent.layout.height);
    setBars((before) => (before[key] === h ? before : { ...before, [key]: h }));
  };
  useEffect(() => onInsets(bars), [bars, onInsets]);
  // Bij het sluiten weer de hele pagina voor de foto.
  useEffect(() => () => onInsets({ top: 0, bottom: 0 }), [onInsets]);

  const { target, founder } = pick;
  const who = target.name ?? "dit lid";
  const Who = target.name ?? "Dit lid";

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      <View onLayout={measure("top")} style={[styles.pickBar, styles.pickTop]}>
        <Pressable
          accessibilityRole="button"
          onPress={pick.cancel}
          hitSlop={space.s}
          style={({ pressed }) => [styles.pickCancel, pressed && styles.pressed]}
        >
          <Text variant="button" style={styles.onBar}>
            Annuleren
          </Text>
        </Pressable>
        <View style={styles.pickTitle}>
          <Text variant="bodyStrong" accessibilityRole="header" style={[styles.onBar, styles.centerText]}>
            {founder ? `Tik op het gezicht van ${who}` : "Tik op jouw gezicht"}
          </Text>
          {/* C4: bij de oprichter de gewone sleutel naast de opdracht. */}
          {founder && <FounderKey />}
        </View>
      </View>
      <View onLayout={measure("bottom")} style={[styles.pickBar, styles.pickBottom]}>
        {pick.notice && (
          <Notice kind={pick.notice.kind} title={pick.notice.title} message={pick.notice.message}>
            {pick.notice.link && <SmallButton title={pick.notice.link.title} onPress={pick.notice.link.onPress} />}
          </Notice>
        )}
        <Button
          variant="secondary"
          title={founder ? `${Who} staat erop, maar zonder smoeltje` : "Ik sta erop, maar zonder smoeltje"}
          busy={pick.busy}
          busyTitle="Bezig…"
          onPress={() => pick.choose()}
        />
        {/* C5: de oprichter haalt een lid van de foto af. */}
        {founder && pick.onPhoto && (
          <SmallButton title={`${Who} staat er niet op`} disabled={pick.busy} onPress={pick.remove} />
        )}
      </View>
    </View>
  );
}

type ShownChoice = {
  faceId: Id<"faces">;
  state: FaceChoice;
  index: number;
  face: ShownFace;
  rect: Rect;
  hit: Rect;
};

/** Wat de foto in de kiesstand krijgt: de kaders (in de zoom), en wat een tik doet. */
export type PickLayer = { node: ReactNode; onTap: (x: number, y: number) => void };

/**
 * De kaders in de foto, in punten van de foto zelf (`frame`, zonder zoom):
 * ze zoomen en schuiven mee. Pas als het beeld geladen is, en alleen bij een
 * foto met formaten; ze rekenen met de maat van het geladen beeld. Een tik:
 * het gezicht waarvan het midden het dichtst bij ligt, binnen een tikvlak van
 * minstens 44 × 44 pt; naast een kader, of op een gezicht van een ander lid,
 * doet niets.
 */
export function facePickLayer({
  pick,
  photo,
  faces,
  me,
  frame,
  image,
}: {
  pick: FacePick;
  photo: FacePhoto;
  faces: PhotoFaces;
  me: Id<"users">;
  frame: Size;
  image: Size | undefined;
}): PickLayer | null {
  if (!image || photo.hasFormats !== true || frame.height <= 0) return null;
  const byId = new Map(faces.faces.map((f) => [f._id as string, f]));
  const shown: ShownChoice[] = faceChoices({
    faces: faces.faces,
    target: pick.target.userId,
    exifOrientation: photo.exifOrientation,
  }).map((c, i) => {
    const face = byId.get(c.faceId)!;
    const rect = faceFrame(face.box, { exifOrientation: photo.exifOrientation, image, frame });
    return { ...c, index: i, face, rect, hit: hitRect(rect) };
  });
  const onTap = (x: number, y: number) => {
    if (pick.busy) return;
    let best: ShownChoice | null = null;
    let bestDistance = Infinity;
    for (const c of shown) {
      const { hit, rect } = c;
      if (x < hit.left || x > hit.left + hit.width || y < hit.top || y > hit.top + hit.height) continue;
      const distance = Math.hypot(x - (rect.left + rect.width / 2), y - (rect.top + rect.height / 2));
      if (distance < bestDistance) {
        best = c;
        bestDistance = distance;
      }
    }
    if (best && best.state !== "taken") pick.choose(best.faceId);
  };
  return { node: <FaceFrameLayer shown={shown} pick={pick} faces={faces} me={me} />, onTap };
}

/** Met VoiceOver is elk gezicht een eigen knop, in leesvolgorde ("Gezicht 2 van 4"). */
function FaceFrameLayer({
  shown,
  pick,
  faces,
  me,
}: {
  shown: ShownChoice[];
  pick: FacePick;
  faces: PhotoFaces;
  me: Id<"users">;
}) {
  const { colors } = useTheme();
  const screenReader = useScreenReader();
  const names = new Map(faces.people.map((p) => [p._id as string, p.name?.trim() || null]));
  const labelOf = (c: ShownChoice) => {
    const base = `Gezicht ${c.index + 1} van ${shown.length}`;
    if (c.state === "current")
      return `${base}, ${pick.target.userId === me ? "dit ben jij" : (pick.target.name ?? "dit lid")}`;
    if (c.state === "taken") {
      const name = c.face.userId ? names.get(c.face.userId) : null;
      return `${base}, ${name ?? "hoort bij een ander lid"}`;
    }
    return base;
  };
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents={screenReader ? "box-none" : "none"}>
      {shown.map((c) => (
        <Frame key={c.faceId} rect={c.rect} state={c.state} primary={colors.primary} />
      ))}
      {screenReader &&
        shown.map((c) => (
          <Pressable
            key={`a-${c.faceId}`}
            accessibilityRole="button"
            accessibilityLabel={labelOf(c)}
            accessibilityState={{ disabled: c.state === "taken" || pick.busy }}
            disabled={c.state === "taken" || pick.busy}
            onPress={() => pick.choose(c.faceId)}
            style={[styles.abs, { left: c.hit.left, top: c.hit.top, width: c.hit.width, height: c.hit.height }]}
          />
        ))}
    </View>
  );
}

function Frame({ rect, state, primary }: { rect: Rect; state: FaceChoice; primary: string }) {
  const style =
    state === "current"
      ? { borderWidth: 3, borderColor: primary }
      : state === "taken"
        ? { borderWidth: 1.5, borderColor: "rgba(255,255,255,0.55)", borderStyle: "dashed" as const }
        : { borderWidth: 2.5, borderColor: "#FFFFFF" };
  return (
    <View
      pointerEvents="none"
      style={[
        styles.abs,
        styles.frame,
        { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
        style,
      ]}
    >
      {/* Een donkere rand eromheen, zodat het kader ook op een lichte foto te zien is. */}
      <View style={[StyleSheet.absoluteFill, styles.frameShade]} />
    </View>
  );
}

// --- Uitsneden (antwoord 3, A-invariant 12) ----------------------------------------------

/**
 * Een gezicht rond uitgesneden, rechtop. *Klein* als het gezicht daarin groot
 * genoeg is, anders *groot*; het beeld laadt in zijn geheel (uit de cache als
 * een ander gezicht van dezelfde foto het al had). Zonder formaten: een leeg
 * rondje met het icoon.
 */
export function FaceCrop({
  face,
  size: side,
}: {
  // Een gezicht uit `faces.clusters` (WP51: met de stand en `hasFormats` van de foto).
  face: {
    photoId: Id<"photos">;
    box: { x: number; y: number; w: number; h: number };
    exifOrientation: number;
    hasFormats: boolean;
  };
  size: number;
}) {
  const { colors } = useTheme();
  const [image, setImage] = useState<Size | null>(null);
  const circle = { width: side, height: side, borderRadius: side / 2, backgroundColor: colors.line };
  if (!face.hasFormats) {
    return (
      <View style={[circle, styles.center]}>
        <Icon name="user" size={side / 2} color={colors.muted} />
      </View>
    );
  }
  const format = cropFormat(face.box, Math.round(side * 0.6 * PixelRatio.get()));
  // Tot het beeld er is, een vierkant als maat; daarna de echte (zelfde beeld, geen nieuwe lading).
  const r = faceCrop(face.box, {
    exifOrientation: face.exifOrientation,
    image: image ?? { width: 1, height: 1 },
    size: side,
  });
  return (
    <View style={[circle, styles.clip]}>
      <View
        style={[styles.abs, { left: r.left, top: r.top, width: r.width, height: r.height, opacity: image ? 1 : 0 }]}
      >
        <PhotoImage
          photoId={face.photoId}
          format={format}
          exifOrientation={face.exifOrientation}
          hasFormats={face.hasFormats}
          box={{ width: r.width, height: r.height }}
          neutralLoading
          onImageSize={setImage}
          fallback={<View />}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  abs: { position: "absolute" },
  clip: { overflow: "hidden" },
  center: { alignItems: "center", justifyContent: "center" },
  centerText: { textAlign: "center" },
  pressed: { opacity: 0.6 },
  inset: { paddingHorizontal: size.screenMargin },
  people: { gap: 0 },
  names: { flexDirection: "row", flexWrap: "wrap", columnGap: space.s },
  name: { minHeight: size.touchMin, justifyContent: "center" },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.s,
    paddingHorizontal: size.screenMargin,
    paddingVertical: space.s,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headerButton: { minWidth: 96, minHeight: size.touchMin, justifyContent: "center" },
  headerTitle: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: space.xs },
  pickBar: {
    position: "absolute",
    left: 0,
    right: 0,
    gap: space.s,
    paddingHorizontal: size.screenMargin,
    paddingVertical: space.s,
    backgroundColor: "rgba(15, 23, 42, 0.86)",
  },
  pickTop: { top: 0, flexDirection: "row", alignItems: "center", minHeight: size.touchMin + space.s * 2 },
  pickBottom: { bottom: 0, paddingBottom: space.m },
  pickCancel: { minHeight: size.touchMin, justifyContent: "center" },
  pickTitle: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: space.xs },
  onBar: { color: "#FFFFFF" },
  frame: { borderRadius: 8 },
  frameShade: { borderRadius: 7, borderWidth: 1, borderColor: "rgba(0,0,0,0.45)", margin: -1 },
  bottom: { flexGrow: 0, flexShrink: 0, maxHeight: "40%" },
  bottomContent: { gap: space.m, paddingVertical: space.l },
  column: {
    width: "100%",
    maxWidth: size.maxTextColumn,
    alignSelf: "center",
    paddingHorizontal: size.screenMargin,
  },
  list: { paddingVertical: space.l, gap: space.m },
  pickRow: {
    minHeight: size.row,
    flexDirection: "row",
    alignItems: "center",
    gap: space.m,
    paddingHorizontal: space.l,
    paddingVertical: space.s,
  },
  pickText: { flex: 1, gap: space.xs / 2 },
});
