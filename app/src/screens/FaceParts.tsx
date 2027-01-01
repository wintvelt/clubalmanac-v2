import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { router, useIsFocused, usePreventRemove, type NativeStackNavigationOptions } from "expo-router";
import { ConvexError } from "convex/values";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ActivityIndicator,
  PixelRatio,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { Id } from "../../../convex/_generated/dataModel";
import { Button } from "../components/Button";
import { FounderKey } from "../components/FounderButton";
import { Icon } from "../components/Icon";
import { ListSection } from "../components/ListRow";
import { Modal } from "../components/Modal";
import { Notice } from "../components/Notice";
import { PhotoImage } from "../components/Photo";
import { QueryBoundary } from "../components/QueryBoundary";
import { SmallButton } from "../components/SmallButton";
import { LoadingState } from "../components/States";
import { Text } from "../components/Text";
import { api } from "../convexApi";
import { useScreenReader } from "../data/accessibility";
import { showAlert } from "../data/alert";
import { READ_ONLY } from "../data/readOnly";
import { useAppState } from "../data/useAppState";
import { useLiveQuery } from "../data/useLiveQuery";
import {
  chooseWho,
  cropFormat,
  editFaces,
  editMode,
  faceCrop,
  faceFrame,
  actionsMenu,
  faceMenuLabel,
  faceMenuNow,
  faceRefusal,
  facesOn,
  founderFaceGroup,
  noFaceChoices,
  noFaceRow,
  noFaceSave,
  noFaceText,
  peopleLine,
  whoIsThis,
  type EditFace,
  type EditRole,
  type FaceAction,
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

/**
 * Wat de probe meldt: de gezichten van één foto (null: doet niet mee, of
 * laadt nog), en de gezichtsacties onder Acties (WP57 A6): `null` zolang die
 * niet vaststaan, `[]` als er geen is.
 */
export type FacesReport = { photoId: string; faces: PhotoFaces | null; menu: FaceMenuItem[] | null };

type FacePhoto = {
  photoId: Id<"photos">;
  exifOrientation?: number;
  hasFormats?: boolean;
  isVideo?: boolean;
};

type MyGroups = FunctionReturnType<typeof api.groups.listMine>;

// --- De reads (A-invarianten 1, 14) --------------------------------------------------

/**
 * Laadt de gezichten van de foto in beeld en meldt ze aan het detail. Tekent
 * zelf niets. WP57: de eigen groepen en `myConsent` hangen niet van de foto
 * af en starten niet per foto opnieuw; de reads van de foto hebben een eigen
 * grens. Lukt het laden niet, dan meldt hij "geen gezichtsactie" (A6), en
 * blijft het detail staan.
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
  const now = faceMenuNow({
    isVideo,
    readOnly: READ_ONLY,
    me,
    routeGroupId,
    photoGroups: undefined,
    myGroups: undefined,
    people: undefined,
    consent: undefined,
  });
  if (now !== null) return <Report photoId={photoId} faces={null} menu={now} onReport={onReport} />;
  return (
    <QueryBoundary
      fallback={(_error, reset) => <FailedProbe photoId={photoId} reset={reset} onReport={onReport} />}
    >
      <GroupsProbe photoId={photoId} routeGroupId={routeGroupId} me={me} onReport={onReport} />
    </QueryBoundary>
  );
}

/**
 * Na een fout in de eigen groepen of `myConsent`: geen gezichtsactie (A6). Bij
 * een andere foto probeert de probe het opnieuw; zonder fout starten die twee
 * reads niet per foto opnieuw.
 */
function FailedProbe({
  photoId,
  reset,
  onReport,
}: {
  photoId: string;
  reset: () => void;
  onReport: (report: FacesReport) => void;
}) {
  const failedOn = useRef(photoId);
  useEffect(() => {
    if (photoId !== failedOn.current) reset();
  }, [photoId, reset]);
  return <Report photoId={photoId} faces={null} menu={[]} onReport={onReport} />;
}

function Report({
  photoId,
  faces,
  menu,
  onReport,
}: {
  photoId: string;
  faces: PhotoFaces | null;
  menu: FaceMenuItem[] | null;
  onReport: (report: FacesReport) => void;
}) {
  // Een nieuwe lijst met dezelfde inhoud is geen nieuwe melding.
  const menuKey = menu === null ? null : menu.join(",");
  useEffect(() => {
    const items = menuKey === null ? null : menuKey === "" ? [] : (menuKey.split(",") as FaceMenuItem[]);
    onReport({ photoId, faces, menu: items });
  }, [photoId, faces, menuKey, onReport]);
  return null;
}

type ProbeProps = {
  photoId: Id<"photos">;
  routeGroupId: Id<"groups"> | null;
  me: Id<"users">;
  onReport: (report: FacesReport) => void;
};

/** De eigen groepen: heeft geen ervan de schakelaar aan, dan staat het meteen vast (A6). */
function GroupsProbe(props: ProbeProps) {
  const myGroups = useLiveQuery(api.groups.listMine, {});
  const { photoId, me, routeGroupId, onReport } = props;
  const now = faceMenuNow({
    isVideo: false,
    readOnly: false,
    me,
    routeGroupId,
    photoGroups: undefined,
    myGroups,
    people: undefined,
    consent: undefined,
  });
  if (myGroups === undefined || now !== null) {
    return <Report photoId={photoId} faces={null} menu={now} onReport={onReport} />;
  }
  return <ConsentProbe {...props} myGroups={myGroups} />;
}

function ConsentProbe(props: ProbeProps & { myGroups: MyGroups }) {
  const consent = useLiveQuery(api.faces.myConsent, {});
  const { photoId, onReport } = props;
  return (
    <QueryBoundary key={photoId} fallback={() => <Report photoId={photoId} faces={null} menu={[]} onReport={onReport} />}>
      <Probe {...props} consent={consent} />
    </QueryBoundary>
  );
}

type PhotoProbeProps = ProbeProps & { myGroups: MyGroups; consent: boolean | undefined };

function Probe(props: PhotoProbeProps) {
  const { photoId, routeGroupId, me, myGroups, consent, onReport } = props;
  const photoGroups = useLiveQuery(api.albums.listForPhoto, { photoId });
  const on = facesOn({ photoGroups, myGroups });
  const menu = faceMenuNow({
    isVideo: false,
    readOnly: false,
    me,
    routeGroupId,
    photoGroups,
    myGroups,
    people: undefined,
    consent,
  });
  if (!on || photoGroups === undefined) return <Report photoId={photoId} faces={null} menu={menu} onReport={onReport} />;
  return <OnPhotoProbe {...props} photoGroups={photoGroups} />;
}

function OnPhotoProbe({
  photoId,
  routeGroupId,
  me,
  myGroups,
  consent,
  photoGroups,
  onReport,
}: PhotoProbeProps & { photoGroups: FunctionReturnType<typeof api.albums.listForPhoto> }) {
  const data = useLiveQuery(api.faces.onPhoto, { photoId });
  const founderGroupId = founderFaceGroup({ me, routeGroupId, photoGroups, myGroups }) as Id<"groups"> | null;
  const faces = useMemo<PhotoFaces | null>(
    () => (data ? { people: data.people, faces: data.faces, consent, founderGroupId } : null),
    [data, consent, founderGroupId],
  );
  const menu = faceMenuNow({
    isVideo: false,
    readOnly: false,
    me,
    routeGroupId,
    photoGroups,
    myGroups,
    people: data?.people,
    consent,
  });
  return <Report photoId={photoId} faces={faces} menu={menu} onReport={onReport} />;
}

/**
 * De gezichten van de foto in beeld uit de laatste melding, of null; en de
 * gezichtsacties onder Acties, of null zolang die voor deze foto niet vaststaan.
 */
export function useFacesFor(photoId: string | undefined) {
  const [report, setReport] = useState<FacesReport | null>(null);
  const mine = report !== null && report.photoId === photoId ? report : null;
  return { faces: mine?.faces ?? null, menu: mine?.menu ?? null, onReport: setReport };
}

// --- "Op deze foto" (A-invariant 3) --------------------------------------------------------

const NAME_ROW = 26;
const NAME_SLOP = { top: (size.touchMin - NAME_ROW) / 2, bottom: (size.touchMin - NAME_ROW) / 2 };

/**
 * In het infoblok, boven "In album". Elke naam is een eigen tikvlak en opent
 * "Foto's met …"; de namen lopen door op de volgende regel. De regels staan
 * dicht op elkaar (wens 2.0.5); het tikvlak loopt boven en onder door tot 44 pt. Geen namen: geen regel.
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
            hitSlop={NAME_SLOP}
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

// --- De acties en de bewerkstand "Wie staat erop?" (G2, A-invarianten 4-7, 9) ---------------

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

type GroupMember = { _id: string; name?: string };
/** De leden van de groep van de oprichter, en wie daarvan toestemming gaf. */
type GroupMembers = { members: GroupMember[]; consenting: string[] };

/** Eén aanroep naar de backend; `assign` zonder `faceId` is "zonder smoeltje". */
type Call = { call: "assign" | "unassign"; userId: string; faceId?: string };

/** De bewerkstand op de foto in het detail (G2). */
export type FacePick = {
  photoId: string;
  role: EditRole;
  me: Id<"users">;
  photo: FacePhoto;
  faces: PhotoFaces;
  /** Oprichter: de leden van zijn groep; null zolang ze laden (of bij een gewoon lid). */
  group: GroupMembers | null;
  busy: boolean;
  notice: Feedback | null;
  tapFace: (face: EditFace<ShownFace>) => void;
  remove: (userId: string) => void;
  add: () => void;
  close: () => void;
};

type EditState = { photoId: string; role: EditRole; groupId: Id<"groups"> | null };

/**
 * De gezichtsactie onder Acties (`extra`, boven de bestaande), de bewerkstand
 * op de foto (`pick`), en wat daarbij in een blad staat: Wie is dit? en de
 * keuze achter "+ Lid" (`sheet`).
 *
 * WP57 (invariant 4, A7, besluit 1): Acties wacht tot de gezichtsactie
 * vaststaat (`menu` van de probe). `onActions` is de tik op Acties: staat ze
 * vast, dan opent `openMenu` meteen; anders één keer zodra ze vaststaat.
 * `waiting` is true als dat merkbaar duurt ("bezig" in de knop).
 */
export function useFaceActions({
  me,
  photo,
  faces,
  menu,
  onFeedback,
  openMenu,
}: {
  me: Id<"users"> | undefined;
  photo: FacePhoto | undefined;
  faces: PhotoFaces | null;
  menu: FaceMenuItem[] | null;
  onFeedback: (feedback: Feedback | null) => void;
  openMenu: (extra: ExtraMenuItem[]) => void;
}): {
  extra: ExtraMenuItem[];
  pick: FacePick | null;
  sheet: ReactNode;
  onActions: () => void;
  waiting: boolean;
} {
  const assign = useMutation(api.faces.assign);
  const unassign = useMutation(api.faces.unassign);
  const setConsent = useMutation(api.faces.setConsent);
  const [state, setState] = useState<EditState | null>(null);
  const [group, setGroup] = useState<GroupMembers | null>(null);
  const [who, setWho] = useState<{ faceId: string; userId: string | null } | null>(null);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Feedback | null>(null);
  const inFlight = useRef(false);
  const photoId = photo?.photoId;

  const start = useCallback((next: EditState | null) => {
    setNotice(null);
    setWho(null);
    setAdding(false);
    if (next === null || next.role !== "founder") setGroup(null);
    setState(next);
  }, []);

  // De foto verdwijnt, of doet niet meer mee (de schakelaar ging uit): de stand sluit.
  const open = state !== null && state.photoId === photoId && faces !== null;
  useEffect(() => {
    if (state === null || open) return;
    start(null);
    if (state.photoId === photoId) {
      onFeedback(
        refusalFeedback(new ConvexError({ code: "NOT_MEMBER" }), {
          action: "assign",
          by: state.role === "member" ? "self" : "founder",
          withFace: false,
          name: null,
        }),
      );
    }
  }, [open, state]); // eslint-disable-line react-hooks/exhaustive-deps

  // A6: de gezichtsacties zodra ze vaststaan (het filter op `myConsent` zit in `faceMenuNow`).
  const items: FaceMenuItem[] = (me && photo ? menu : null) ?? [];

  const perform = useCallback(
    (item: FaceMenuItem) => {
      if (!me || !photoId || !faces) return;
      onFeedback(null);
      if (item === "whoIsOn") {
        const groupId = faces.founderGroupId;
        if (groupId) start({ photoId, role: "founder", groupId });
        return;
      }
      if (faces.consent === undefined) return;
      if (faces.consent === true) {
        start({ photoId, role: "member", groupId: null });
        return;
      }
      // A-invariant 5: zonder toestemming eerst de vraag; wie aanzet, gaat verder bij deze foto.
      afterMenu(() =>
        showAlert(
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
                    start({ photoId, role: "member", groupId: null });
                  } catch (error) {
                    onFeedback(
                      refusalFeedback(error, { action: "setConsent", by: "self", withFace: false, name: null }),
                    );
                  }
                })();
              },
            },
          ],
        ),
      );
    },
    [me, photoId, faces, onFeedback, setConsent, start],
  );

  const extraFor = (list: readonly FaceMenuItem[]): ExtraMenuItem[] =>
    list.map((item) => ({ label: faceMenuLabel(item), onSelect: () => perform(item) }));
  const extra = extraFor(items);
  const actions = useWaitingActions({
    photoId,
    items: me && photo ? menu : null,
    open: (list) => openMenu(extraFor(list)),
  });

  const role = state?.role ?? "member";
  const mode = editMode(role);
  // De naam voor een melding: uit `people` of de leden van de groep.
  const nameOf = (userId: string): string | null => {
    const p = faces?.people.find((x) => x._id === userId)?.name ?? group?.members.find((m) => m._id === userId)?.name;
    return p?.trim() || null;
  };
  const whoText = (userId: string) => (userId === me ? "Je" : (nameOf(userId) ?? "Dit lid"));
  const by = (userId: string) => (userId === me ? ("self" as const) : ("founder" as const));

  const finish = (success: Feedback) => {
    if (mode.closeAfterAction) {
      start(null);
      onFeedback(success);
    } else {
      setNotice(success);
    }
  };

  const refusalNotice = (error: unknown, c: Call): Feedback => {
    const f = refusalFeedback(error, {
      action: c.call,
      by: by(c.userId),
      withFace: c.faceId !== undefined,
      name: nameOf(c.userId),
    });
    const link = f.link;
    return link ? { ...f, link: { title: link.title, onPress: () => (start(null), link.onPress()) } } : f;
  };

  /** De aanroepen na elkaar; stopt bij de eerste weigering (D2). */
  const runCalls = (calls: Call[]) => {
    if (!photoId || calls.length === 0 || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setNotice(null);
    void (async () => {
      const done: Call[] = [];
      try {
        for (const c of calls) {
          try {
            if (c.call === "assign") {
              await assign({
                photoId: photoId as Id<"photos">,
                userId: c.userId as Id<"users">,
                ...(c.faceId ? { faceId: c.faceId as Id<"faces"> } : {}),
              });
            } else {
              await unassign({ photoId: photoId as Id<"photos">, userId: c.userId as Id<"users"> });
            }
            done.push(c);
          } catch (error) {
            const refused = refusalNotice(error, c);
            const first = done[0];
            // D2: de eerste stap lukte, de tweede niet: beide noemen.
            setNotice(
              first
                ? {
                    kind: "error",
                    title: first.userId === me ? "Jij bent eraf gehaald" : `${whoText(first.userId)} is eraf gehaald`,
                    message: `${c.userId === me ? "Jou" : whoText(c.userId)} toewijzen lukte niet. ${refused.title}.`,
                  }
                : refused,
            );
            return;
          }
        }
        const last = calls[calls.length - 1]!;
        const subject = last.userId === me ? "Je staat" : `${whoText(last.userId)} staat`;
        finish({
          kind: "success",
          title: last.call === "assign" ? `${subject} op deze foto` : `${subject} niet meer op deze foto`,
        });
      } finally {
        inFlight.current = false;
        setBusy(false);
      }
    })();
  };

  /** D4: "+ Lid" opslaan; wat weigert, in één melding met de namen. */
  const saveNoFace = (change: { assign: string[]; unassign: string[] }) => {
    if (!photoId || inFlight.current) return;
    const calls: Call[] = [
      ...change.unassign.map((userId) => ({ call: "unassign" as const, userId })),
      ...change.assign.map((userId) => ({ call: "assign" as const, userId })),
    ];
    if (calls.length === 0) return;
    inFlight.current = true;
    setBusy(true);
    setNotice(null);
    void (async () => {
      const failed: string[] = [];
      for (const c of calls) {
        try {
          if (c.call === "assign") await assign({ photoId: photoId as Id<"photos">, userId: c.userId as Id<"users"> });
          else await unassign({ photoId: photoId as Id<"photos">, userId: c.userId as Id<"users"> });
        } catch {
          failed.push(c.userId === me ? "jou" : (nameOf(c.userId) ?? "naam onbekend"));
        }
      }
      inFlight.current = false;
      setBusy(false);
      setNotice(
        failed.length === 0
          ? { kind: "success", title: "Opgeslagen" }
          : {
              kind: "error",
              title: `Niet gelukt voor ${failed.join(", ")}`,
              message: "Misschien besliste dat lid zelf al over deze foto. De rest is bewaard.",
            },
      );
    })();
  };

  const pick: FacePick | null =
    open && me && photo && faces
      ? {
          photoId: state.photoId,
          role: state.role,
          me,
          photo,
          faces,
          group: state.role === "founder" ? group : null,
          busy,
          notice,
          tapFace: (ef) => {
            if (busy || ef.tap === null) return;
            if (ef.tap === "assignMe") runCalls([{ call: "assign", userId: me, faceId: ef.faceId }]);
            else setWho({ faceId: ef.faceId, userId: ef.userId });
          },
          remove: (userId) => runCalls([{ call: "unassign", userId }]),
          add: () => (state.role === "founder" ? setAdding(true) : runCalls([{ call: "assign", userId: me }])),
          close: () => start(null),
        }
      : null;

  const groupId = state?.role === "founder" ? state.groupId : null;
  const sheet =
    pick && groupId ? (
      <>
        <QueryBoundary fallback={() => null}>
          <GroupMembersProbe groupId={groupId} onReport={setGroup} />
        </QueryBoundary>
        <WhoIsThisSheet
          pick={pick}
          face={who}
          onClose={() => setWho(null)}
          onChoose={(chosen) => {
            const w = who;
            setWho(null);
            if (w) runCalls(chooseWho({ faceId: w.faceId, current: w.userId, chosen }));
          }}
        />
        <NoFaceSheet
          pick={pick}
          visible={adding}
          onClose={() => setAdding(false)}
          onSave={(change) => {
            setAdding(false);
            saveNoFace(change);
          }}
        />
      </>
    ) : null;

  return { extra, pick, sheet, onActions: actions.tap, waiting: actions.busy };
}

/** Zo lang wachten is merkbaar: dan "bezig" in de knop (design.md §6). */
const WAIT_NOTICE_MS = 500;

/**
 * WP57 A7: de tik op Acties, met `actionsMenu`. Het wachten vervalt bij een
 * andere foto, een ander scherm in beeld of de app op de achtergrond.
 */
function useWaitingActions({
  photoId,
  items,
  open,
}: {
  photoId: string | undefined;
  items: FaceMenuItem[] | null;
  open: (items: FaceMenuItem[]) => void;
}): { tap: () => void; busy: boolean } {
  const focused = useIsFocused();
  const appState = useAppState();
  const inView = focused && appState === "active";
  const [waiting, setWaiting] = useState<string | null>(null);
  // De ref houdt een tweede menu tegen, ook binnen één render.
  const waitingRef = useRef<string | null>(null);
  const openRef = useRef(open);
  openRef.current = open;
  const [slow, setSlow] = useState(false);

  const apply = useCallback((next: { waiting: string | null; open: FaceMenuItem[] | null }) => {
    waitingRef.current = next.waiting;
    setWaiting(next.waiting);
    if (next.open !== null) openRef.current(next.open);
  }, []);

  const tap = useCallback(() => {
    apply(actionsMenu({ waiting: waitingRef.current, tap: true, photoId, items, inView }));
  }, [apply, photoId, items, inView]);

  useEffect(() => {
    if (waitingRef.current === null) return;
    apply(actionsMenu({ waiting: waitingRef.current, tap: false, photoId, items, inView }));
  }, [apply, photoId, items, inView, waiting]);

  useEffect(() => {
    setSlow(false);
    if (waiting === null) return;
    const timer = setTimeout(() => setSlow(true), WAIT_NOTICE_MS);
    return () => clearTimeout(timer);
  }, [waiting]);

  return { tap, busy: waiting !== null && slow };
}

/** De leden van de groep van de oprichter en wie toestemming gaf (alleen zolang de stand open is). */
function GroupMembersProbe({
  groupId,
  onReport,
}: {
  groupId: Id<"groups">;
  onReport: (group: GroupMembers | null) => void;
}) {
  const members = useLiveQuery(api.groups.listMembers, { groupId });
  const consenting = useLiveQuery(api.faces.consentingMembers, { groupId });
  const value = useMemo<GroupMembers | null>(
    () =>
      members && consenting
        ? {
            members: members.map((m) => ({
              _id: m.membership.userId as string,
              ...(m.user?.name ? { name: m.user.name } : {}),
            })),
            consenting: consenting.map((m) => m._id as string),
          }
        : null,
    [members, consenting],
  );
  useEffect(() => onReport(value), [value, onReport]);
  return null;
}

// WP42 A14: op Android vult de Modal het scherm, dus ook de rand bovenaan.
const EDGES =
  Platform.OS === "android" ? (["top", "left", "right", "bottom"] as const) : (["left", "right", "bottom"] as const);

/** De kop van een blad: Annuleren links, de titel in het midden, eventueel Opslaan rechts. */
function SheetHeader({
  title,
  onClose,
  right,
  cancelTitle = "Annuleren",
}: {
  title: string;
  onClose: () => void;
  right?: ReactNode;
  cancelTitle?: string;
}) {
  const { colors } = useTheme();
  return (
    <View style={[styles.header, { borderBottomColor: colors.line }]}>
      <Pressable
        accessibilityRole="button"
        onPress={onClose}
        hitSlop={space.s}
        style={({ pressed }) => [styles.headerButton, pressed && styles.pressed]}
      >
        <Text variant="button" color="primary">
          {cancelTitle}
        </Text>
      </Pressable>
      <View style={styles.headerTitle}>
        <Text variant="navTitle" accessibilityRole="header" style={styles.centerText}>
          {title}
        </Text>
      </View>
      <View style={[styles.headerButton, styles.headerRight]}>{right}</View>
    </View>
  );
}

/**
 * Wie is dit? (A-invariant 7): de uitsnede van het gezicht, wie er nu op
 * staat met ✕, en de leden van de groep (vrij, al op deze foto, zonder
 * toestemming grijs).
 */
function WhoIsThisSheet({
  pick,
  face,
  onClose,
  onChoose,
}: {
  pick: FacePick;
  face: { faceId: string; userId: string | null } | null;
  onClose: () => void;
  onChoose: (chosen: string | null) => void;
}) {
  const { colors } = useTheme();
  const shown = face ? pick.faces.faces.find((f) => f._id === face.faceId) : undefined;
  const list =
    face && pick.group
      ? whoIsThis({
          me: pick.me,
          faceUserId: face.userId,
          members: pick.group.members,
          consenting: pick.group.consenting,
          people: pick.faces.people,
          faces: pick.faces.faces,
        })
      : null;
  return (
    <Modal visible={face !== null} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <SafeAreaView edges={EDGES} style={[styles.fill, { backgroundColor: colors.bg }]}>
        <SheetHeader title="Wie is dit?" onClose={onClose} />
        <ScrollView contentContainerStyle={[styles.column, styles.list]}>
          {shown && (
            <View style={styles.cropTop}>
              <FaceCrop
                face={{
                  photoId: pick.photo.photoId,
                  box: shown.box,
                  exifOrientation: pick.photo.exifOrientation ?? 1,
                  hasFormats: pick.photo.hasFormats === true,
                }}
                size={96}
              />
            </View>
          )}
          {!list ? (
            <LoadingState label="Leden laden…" />
          ) : (
            <>
              {list.current && (
                <ListSection>
                  <View style={styles.pickRow}>
                    <Icon name="user" color={colors.primary} />
                    <Text variant="listRow" style={styles.pickText}>
                      {list.current.label}
                    </Text>
                    <RemoveButton label={list.current.label} onPress={() => onChoose(null)} />
                  </View>
                </ListSection>
              )}
              <ListSection>
                {list.rows.map((r) => (
                  <ChoiceRow
                    key={r.userId}
                    label={r.label}
                    note={r.note}
                    enabled={r.enabled}
                    onPress={() => onChoose(r.userId)}
                  />
                ))}
              </ListSection>
            </>
          )}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

function ChoiceRow({
  label,
  note,
  enabled,
  checked,
  onPress,
}: {
  label: string;
  note: string | null;
  enabled: boolean;
  checked?: boolean;
  onPress: () => void;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole={checked === undefined ? "button" : "checkbox"}
      accessibilityLabel={note ? `${label}, ${note}` : label}
      accessibilityState={{ disabled: !enabled, ...(checked === undefined ? {} : { checked }) }}
      disabled={!enabled}
      onPress={onPress}
      style={({ pressed }) => [styles.pickRow, pressed && enabled && { backgroundColor: colors.line }]}
    >
      <Icon name="user" color={enabled ? colors.primary : colors.muted} />
      <View style={styles.pickText}>
        <Text variant="listRow" color={enabled ? "text" : "muted"}>
          {label}
        </Text>
        {note && (
          <Text variant="albumMeta" color="muted">
            {note}
          </Text>
        )}
      </View>
      {checked !== undefined && checked && <Icon name="check" color={colors.primary} filled />}
    </Pressable>
  );
}

/** "+ Lid" bij Zonder smoeltje: vinkjes en Opslaan (oprichter). */
function NoFaceSheet({
  pick,
  visible,
  onClose,
  onSave,
}: {
  pick: FacePick;
  visible: boolean;
  onClose: () => void;
  onSave: (change: { assign: string[]; unassign: string[] }) => void;
}) {
  const { colors } = useTheme();
  const choices = pick.group
    ? noFaceChoices({
        me: pick.me,
        members: pick.group.members,
        consenting: pick.group.consenting,
        people: pick.faces.people,
        faces: pick.faces.faces,
      })
    : null;
  const before = choices?.filter((c) => c.checked).map((c) => c.userId) ?? [];
  const [checked, setChecked] = useState<string[] | null>(null);
  useEffect(() => {
    if (!visible) setChecked(null);
  }, [visible]);
  const now = checked ?? before;
  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <SafeAreaView edges={EDGES} style={[styles.fill, { backgroundColor: colors.bg }]}>
        <SheetHeader
          title="Zonder smoeltje"
          onClose={onClose}
          right={
            <Pressable
              accessibilityRole="button"
              onPress={() => onSave(noFaceSave(before, now))}
              hitSlop={space.s}
              style={({ pressed }) => [styles.headerRightButton, pressed && styles.pressed]}
            >
              <Text variant="button" color="primary">
                Opslaan
              </Text>
            </Pressable>
          }
        />
        <ScrollView contentContainerStyle={[styles.column, styles.list]}>
          {!choices ? (
            <LoadingState label="Leden laden…" />
          ) : (
            <ListSection>
              {choices.map((c) => (
                <ChoiceRow
                  key={c.userId}
                  label={c.label}
                  note={c.note}
                  enabled={c.enabled}
                  checked={now.includes(c.userId)}
                  onPress={() =>
                    setChecked(now.includes(c.userId) ? now.filter((id) => id !== c.userId) : [...now, c.userId])
                  }
                />
              ))}
            </ListSection>
          )}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

/** De ✕ bij een naam: van de hele foto af. */
function RemoveButton({ label, onPress, onPhoto = false }: { label: string; onPress: () => void; onPhoto?: boolean }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label === "Jij" ? "Ik sta hier niet op" : `${label} van de foto halen`}
      onPress={onPress}
      hitSlop={11}
      style={({ pressed }) => [
        styles.remove,
        { backgroundColor: onPhoto ? "rgba(255,255,255,0.25)" : colors.line },
        pressed && styles.pressed,
      ]}
    >
      <Icon name="close" size={18} color={onPhoto ? "#FFFFFF" : colors.text} />
    </Pressable>
  );
}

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
  clusterId,
  onChoose,
}: {
  groupId: Id<"groups">;
  me: Id<"users">;
  self: boolean;
  // Fix-cyclus 7: bij Gezichten indelen het groepje, voor "al op x/y".
  clusterId?: string;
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
      <MemberPickerContent groupId={groupId} me={me} self={self} clusterId={clusterId} onChoose={onChoose} />
    </QueryBoundary>
  );
}

type AlreadyInfo = { photoCount: number; already: Map<string, number> };

function MemberPickerContent({
  groupId,
  me,
  self,
  clusterId,
  onChoose,
}: {
  groupId: Id<"groups">;
  me: Id<"users">;
  self: boolean;
  clusterId?: string;
  onChoose: (target: Target) => void;
}) {
  const members = useLiveQuery(api.groups.listMembers, { groupId });
  const consenting = useLiveQuery(api.faces.consentingMembers, { groupId });
  // Fix-cyclus 7 (WP54): op hoeveel foto's van het groepje elk lid al staat.
  // Laadt dit nog (of lukt het niet), dan de lijst zonder de toevoeging.
  const [info, setInfo] = useState<AlreadyInfo | null>(null);
  const probe = clusterId ? (
    <QueryBoundary fallback={() => null}>
      <ClusterMembersProbe groupId={groupId} clusterId={clusterId} onReport={setInfo} />
    </QueryBoundary>
  ) : null;
  if (members === undefined || consenting === undefined) {
    return (
      <>
        {probe}
        <LoadingState label="Leden laden…" />
      </>
    );
  }
  const allowed = new Set(consenting.map((m) => m._id as string));
  const alreadyOf = (userId: string) => {
    const n = info?.already.get(userId) ?? 0;
    return info && n > 0 ? { n, of: info.photoCount, all: n >= info.photoCount } : null;
  };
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
        consent: allowed.has(m.membership.userId),
        already: allowed.has(m.membership.userId) ? alreadyOf(m.membership.userId) : null,
      };
    })
    // Al op alle foto's van het groepje: niet te kiezen (er zou niets gebeuren).
    .map((r) => ({ ...r, can: r.consent && !r.already?.all }))
    .sort(
      (a, b) =>
        Number(b.isMe) - Number(a.isMe) ||
        Number(b.can) - Number(a.can) ||
        (a.name === null ? 1 : 0) - (b.name === null ? 1 : 0) ||
        a.label.localeCompare(b.label, "nl"),
    );
  return (
    <ScrollView contentContainerStyle={[styles.column, styles.list]}>
      {probe}
      {!rows.some((r) => r.can) && (
        <Text color="muted">{rows.length === 0 ? "Er is nog geen ander lid." : "Niemand te kiezen."}</Text>
      )}
      <ListSection>
        {rows.map((r) => (
          <MemberPickRow
            key={r.userId}
            label={r.label}
            can={r.can}
            consent={r.consent}
            already={r.already}
            onPress={() => onChoose({ userId: r.userId, name: r.isMe ? null : r.name })}
          />
        ))}
      </ListSection>
    </ScrollView>
  );
}

/** Fix-cyclus 7 (WP54): de leden van het groepje met hoeveel foto's ze al hebben. */
function ClusterMembersProbe({
  groupId,
  clusterId,
  onReport,
}: {
  groupId: Id<"groups">;
  clusterId: string;
  onReport: (info: AlreadyInfo | null) => void;
}) {
  const data = useLiveQuery(api.faces.clusterMembers, { groupId, clusterId });
  const info = useMemo<AlreadyInfo | null>(
    () =>
      data
        ? { photoCount: data.photoCount, already: new Map(data.members.map((m) => [m.userId as string, m.already])) }
        : null,
    [data],
  );
  useEffect(() => onReport(info), [info, onReport]);
  return null;
}

function MemberPickRow({
  label,
  can,
  consent = can,
  already = null,
  onPress,
}: {
  label: string;
  can: boolean;
  consent?: boolean;
  already?: { n: number; of: number; all: boolean } | null;
  onPress: () => void;
}) {
  const { colors } = useTheme();
  const extra = already ? ` · al op ${already.n}/${already.of}` : "";
  const a11y = !consent
    ? `${label}, geen toestemming`
    : already?.all
      ? `${label}, al op alle foto's, niet te kiezen`
      : already
        ? `${label}, al op ${already.n} van ${already.of} foto's`
        : label;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={a11y}
      accessibilityState={{ disabled: !can }}
      disabled={!can}
      onPress={onPress}
      style={({ pressed }) => [styles.pickRow, pressed && can && { backgroundColor: colors.line }]}
    >
      <Icon name="user" color={can ? colors.primary : colors.muted} />
      <View style={styles.pickText}>
        <Text variant="listRow" color={can ? "text" : "muted"}>
          {label}
          {extra ? (
            <Text variant="listRow" color="muted">
              {extra}
            </Text>
          ) : null}
        </Text>
        {!consent && (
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
  clusterId,
}: {
  groupId: Id<"groups">;
  me: Id<"users">;
  visible: boolean;
  // Fix-cyclus 7: bij Gezichten indelen het groepje ("al op x/y").
  clusterId?: string;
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
        {visible && <MemberPicker groupId={groupId} me={me} self={self} clusterId={clusterId} onChoose={onChoose} />}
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
  const close = useRef(pick?.close);
  close.current = pick?.close;
  // Haalt de stand de tabbalk al weg, dan niet nog eens (één eigenaar per wissel).
  // Het fotovak verandert er niet door: de normale stand rekent met de hoogte
  // met de tabbalk op zijn plek (WP46).
  useHideTabBar(picking && !standHidesTabBar);
  usePreventRemove(picking, () => close.current?.());
  // De opties van de kop worden samengevoegd (setOptions): na de stand moet
  // elke optie die hij zette expliciet terug, anders blijven titel en
  // terugknop van de stand staan (simulatorvondst na fix-cyclus 7). Alleen na
  // een eerste stand: zo blijft de kop daarvoor (en op het web) onaangeroerd.
  const wasPicking = useRef(false);
  if (picking) wasPicking.current = true;
  if (!pick) {
    return wasPicking.current
      ? { headerTitle: undefined, headerLeft: undefined, headerBackVisible: true, gestureEnabled: true }
      : {};
  }
  const mode = editMode(pick.role);
  // Fix-cyclus 6: de bestaande kop, op de plek van de titel en Acties; in de
  // schermvullende en liggende stand de kop over de foto (FacePickOverlay).
  if (black) return { headerShown: false, gestureEnabled: false };
  return {
    headerBackVisible: false,
    gestureEnabled: false,
    headerTitle: () => <PickTitle founder={mode.key} />,
    headerLeft: mode.done ? () => null : () => <HeaderText title="Annuleren" onPress={() => close.current?.()} />,
    headerRight: mode.done ? () => <HeaderText title="Klaar" onPress={() => close.current?.()} /> : () => null,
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

/** Kopje in de kop: "Wie staat erop?" met de sleutel bij de oprichter. */
function PickTitle({ founder, color, fill = false }: { founder: boolean; color?: string; fill?: boolean }) {
  return (
    <View
      style={fill ? styles.pickTitle : styles.navTitleRow}
      accessible
      accessibilityRole="header"
      accessibilityLabel="Wie staat erop?"
    >
      <Text variant="navTitle" numberOfLines={1} allowFontScaling={false} style={color ? { color } : undefined}>
        Wie staat erop?
      </Text>
      {founder && <FounderKey />}
    </View>
  );
}

function HeaderText({ title, onPress, color }: { title: string; onPress: () => void; color?: string }) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      hitSlop={space.s}
      style={({ pressed }) => [styles.headerTextButton, pressed && styles.pressed]}
    >
      <Text variant="button" color="primary" style={color ? { color } : undefined} maxFontSizeMultiplier={1.3}>
        {title}
      </Text>
    </Pressable>
  );
}

/**
 * Zonder smoeltje (G3): de chips met ✕ waar dat mag, "+ Lid" of "+ Ik", en
 * de melding van de bewerkstand. In de normale stand in het infoblok (zelfde
 * plek en maat, dus de foto verschuift niet); schermvullend en liggend in een
 * klein blad achter een zwevende knop.
 */
export function PickInfo({ pick, onDark = false }: { pick: FacePick; onDark?: boolean }) {
  const row =
    pick.role === "founder" && !pick.group
      ? null
      : noFaceRow({
          role: pick.role,
          me: pick.me,
          people: pick.faces.people,
          faces: pick.faces.faces,
          members: pick.group?.members.map((m) => m._id) ?? [],
        });
  const text = onDark ? styles.onBar : undefined;
  return (
    <View style={styles.pickInfo}>
      {pick.notice && (
        <Notice kind={pick.notice.kind} title={pick.notice.title} message={pick.notice.message}>
          {pick.notice.link && <SmallButton title={pick.notice.link.title} onPress={pick.notice.link.onPress} />}
        </Notice>
      )}
      <View style={styles.noFaceHead}>
        <Text variant="fieldLabel" style={text} accessibilityRole="header">
          Zonder smoeltje
        </Text>
        {pick.busy && (
          <View style={styles.noFaceHead} accessibilityLiveRegion="polite" accessibilityLabel="Bezig">
            <ActivityIndicator size="small" />
            <Text variant="albumMeta" color="muted" style={text}>
              Bezig…
            </Text>
          </View>
        )}
      </View>
      {row ? (
        <View style={styles.chips}>
          {row.chips.map((c) => (
            <View key={c.userId} style={[styles.chip, onDark ? styles.chipDark : styles.chipLight]}>
              <Text
                variant="albumMeta"
                style={text}
                accessibilityLabel={noFaceText(c.userId === pick.me ? null : c.label)}
              >
                {c.label}
              </Text>
              {c.remove && <RemoveButton label={c.label} onPress={() => pick.remove(c.userId)} onPhoto={onDark} />}
            </View>
          ))}
          {row.add && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={row.add === "+ Ik" ? noFaceText(null) : "Lid toevoegen zonder smoeltje"}
              onPress={pick.add}
              style={({ pressed }) => [
                styles.chip,
                styles.addChip,
                onDark ? styles.addChipDark : styles.addChipLight,
                pressed && styles.pressed,
              ]}
            >
              <Text variant="albumMeta" color="primary" style={[styles.bold, text]}>
                {row.add}
              </Text>
            </Pressable>
          )}
          {row.chips.length === 0 && !row.add && (
            <Text variant="albumMeta" color="muted" style={text}>
              Niemand
            </Text>
          )}
        </View>
      ) : (
        <ActivityIndicator />
      )}
    </View>
  );
}

/**
 * Wat de bewerkstand op de foto legt in de schermvullende en liggende stand
 * (WP46), waar geen gewone kop of infoblok is: bovenaan de kop over de foto
 * (zoals de kop van die stand), onderaan een kleine knop "Zonder smoeltje"
 * die een blad opent. Het fotovak blijft dat van de stand. In de normale
 * stand niets: daar staan kop en Zonder smoeltje in de kop en het infoblok.
 */
export function FacePickOverlay({ pick, black }: { pick: FacePick; black: boolean }) {
  const [open, setOpen] = useState(false);
  if (!black) return null;
  const mode = editMode(pick.role);
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      <View style={styles.overlayHead}>
        <View style={styles.overlaySide}>
          {!mode.done && <HeaderText title="Annuleren" onPress={pick.close} color="#FFFFFF" />}
        </View>
        <PickTitle founder={mode.key} color="#FFFFFF" fill />
        <View style={[styles.overlaySide, styles.overlaySideRight]}>
          {mode.done && <HeaderText title="Klaar" onPress={pick.close} color="#FFFFFF" />}
        </View>
      </View>
      <View pointerEvents="box-none" style={styles.overlayFoot}>
        {pick.notice && !open && (
          <View style={styles.overlayNotice}>
            <Notice kind={pick.notice.kind} title={pick.notice.title} message={pick.notice.message} />
          </View>
        )}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Zonder smoeltje"
          onPress={() => setOpen(true)}
          style={({ pressed }) => [
            styles.chip,
            styles.addChip,
            styles.addChipDark,
            styles.overlayChip,
            pressed && styles.pressed,
          ]}
        >
          <Text variant="albumMeta" style={[styles.onBar, styles.bold]}>
            Zonder smoeltje
          </Text>
        </Pressable>
      </View>
      <NoFaceRowSheet pick={pick} visible={open} onClose={() => setOpen(false)} />
    </View>
  );
}

/** Schermvullend en liggend: Zonder smoeltje in een klein blad. */
function NoFaceRowSheet({ pick, visible, onClose }: { pick: FacePick; visible: boolean; onClose: () => void }) {
  const { colors } = useTheme();
  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
      supportedOrientations={["portrait", "landscape"]}
    >
      <SafeAreaView edges={EDGES} style={[styles.fill, { backgroundColor: colors.bg }]}>
        <SheetHeader title="Zonder smoeltje" onClose={onClose} cancelTitle="Sluiten" />
        <ScrollView contentContainerStyle={[styles.column, styles.list]}>
          <PickInfo pick={pick} />
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

type ShownEdit = EditFace<ShownFace> & { rect: Rect; hit: Rect };

/**
 * Wat de foto in de bewerkstand krijgt: de kaders (in de zoom; `zoom` is de
 * zoom van nu, voor de labels), en wat een tik doet.
 */
export type PickLayer = { render: (zoom: number) => ReactNode; onTap: (x: number, y: number) => void };

/**
 * De kaders met hun labels in de foto, in punten van de foto zelf (`frame`,
 * zonder zoom): ze zoomen en schuiven mee. Pas als het beeld geladen is, en
 * alleen bij een foto met formaten; ze rekenen met de maat van het geladen
 * beeld. Een tik: het gezicht waarvan het midden het dichtst bij ligt, binnen
 * een tikvlak van minstens 44 × 44 pt; naast een kader, of op een kader dat
 * niet te kiezen is, gebeurt niets. De ✕ bij een label is een eigen knop.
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
  // De oprichter: pas als de leden van zijn groep er zijn (wie hij mag wijzigen).
  if (pick.role === "founder" && !pick.group) return null;
  const shown: ShownEdit[] = editFaces({
    role: pick.role,
    me,
    faces: faces.faces,
    people: faces.people,
    members: pick.group?.members.map((m) => m._id) ?? [],
    exifOrientation: photo.exifOrientation,
  }).map((ef) => {
    const rect = faceFrame(ef.face.box, { exifOrientation: photo.exifOrientation, image, frame });
    return { ...ef, rect, hit: hitRect(rect) };
  });
  const onTap = (x: number, y: number) => {
    if (pick.busy) return;
    let best: ShownEdit | null = null;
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
    if (best) pick.tapFace(best);
  };
  return { render: (zoom) => <FaceFrameLayer shown={shown} pick={pick} zoom={zoom} frame={frame} />, onTap };
}

/**
 * Met VoiceOver is elk kader een eigen knop, in leesvolgorde. De kaders zoomen
 * mee; de labels (naam met ✕, "?") niet: ze houden hun schermmaat (schaal
 * 1/zoom) en hangen onder hun kader, of erboven als er onder geen plek is. De
 * ✕ houdt zo ook gezoomd een tikvlak van 44 pt.
 */
function FaceFrameLayer({
  shown,
  pick,
  zoom,
  frame,
}: {
  shown: ShownEdit[];
  pick: FacePick;
  zoom: number;
  frame: Size;
}) {
  const { colors } = useTheme();
  const screenReader = useScreenReader();
  const z = Math.max(zoom, 1);
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      {shown.map((c) => (
        <Frame
          key={c.faceId}
          rect={c.rect}
          free={c.userId === null}
          dimmed={c.dimmed}
          primary={colors.primary}
          zoom={z}
        />
      ))}
      {screenReader &&
        shown.map((c) => (
          <Pressable
            key={`a-${c.faceId}`}
            accessibilityRole="button"
            accessibilityLabel={c.a11y}
            accessibilityState={{ disabled: c.tap === null || pick.busy }}
            disabled={c.tap === null || pick.busy}
            onPress={() => pick.tapFace(c)}
            style={[styles.abs, { left: c.hit.left, top: c.hit.top, width: c.hit.width, height: c.hit.height }]}
          />
        ))}
      {shown.map((c) => {
        const place = labelPlace(c, shown, z, frame);
        return (
          // Het label bij het kader, zo dat het geen ander gezicht bedekt. Een
          // tik op het label telt als een tik op het kader; de ✕ is een eigen knop.
          <View
            key={`l-${c.faceId}`}
            pointerEvents="box-none"
            style={[styles.labelSlot, place.slot, { transform: [{ scale: 1 / z }], transformOrigin: place.origin }]}
          >
            <Pressable
              accessible={false}
              disabled={c.tap === null || pick.busy}
              onPress={() => pick.tapFace(c)}
              // Het "?" als ronde badge van 28 pt; tikvlak 44 pt.
              hitSlop={c.userId === null ? 8 : undefined}
              style={[c.userId === null ? styles.badge : styles.label, c.dimmed && styles.dim]}
            >
              <View
                pointerEvents="none"
                accessibilityElementsHidden={screenReader}
                importantForAccessibility="no-hide-descendants"
              >
                {c.userId === null ? (
                  <Text style={[styles.onBar, styles.badgeText]} maxFontSizeMultiplier={1}>
                    ?
                  </Text>
                ) : (
                  <Text variant="badge" style={styles.onBar} maxFontSizeMultiplier={1.3}>
                    {c.label}
                  </Text>
                )}
              </View>
              {c.remove && <RemoveButton label={c.label} onPress={() => pick.remove(c.userId!)} onPhoto />}
            </Pressable>
          </View>
        );
      })}
    </View>
  );
}

type Side = "below" | "above" | "right" | "left";

/**
 * Waar het label van een kader komt (in punten van de foto, zonder zoom):
 * onder, boven, rechts of links, de eerste plek die binnen de foto valt en
 * geen ander gezicht raakt; anders onder. De maat is een schatting (de tekst
 * is kort; de ✕ is 26 pt), op schermmaat gedeeld door de zoom.
 */
function labelPlace(
  c: ShownEdit,
  all: readonly ShownEdit[],
  z: number,
  frame: Size,
): { slot: { left: number; top: number; alignItems: "center" | "flex-start" | "flex-end" }; origin: string } {
  const w = (c.userId === null ? BADGE : c.label.length * 8 + 20 + (c.remove ? 30 : 0)) / z;
  const h = LABEL_HEIGHT / z;
  const gap = LABEL_GAP / z;
  const { left, top, width, height } = c.rect;
  const cx = left + width / 2;
  const cy = top + height / 2;
  const box: Record<Side, Rect> = {
    below: { left: cx - w / 2, top: top + height + gap, width: w, height: h },
    above: { left: cx - w / 2, top: top - gap - h, width: w, height: h },
    right: { left: left + width + gap, top: cy - h / 2, width: w, height: h },
    left: { left: left - gap - w, top: cy - h / 2, width: w, height: h },
  };
  const inside = (r: Rect) =>
    r.left >= 0 && r.top >= 0 && r.left + r.width <= frame.width && r.top + r.height <= frame.height;
  const hits = (r: Rect) =>
    all.some(
      (o) =>
        o.faceId !== c.faceId &&
        r.left < o.rect.left + o.rect.width &&
        o.rect.left < r.left + r.width &&
        r.top < o.rect.top + o.rect.height &&
        o.rect.top < r.top + r.height,
    );
  const sides: Side[] = ["below", "above", "right", "left"];
  const side = sides.find((s) => inside(box[s]) && !hits(box[s])) ?? sides.find((s) => inside(box[s])) ?? "below";
  // De slot is LABEL_SLOT breed (op schermmaat) en LABEL_HEIGHT hoog; geschaald met 1/zoom rond `origin`.
  switch (side) {
    case "below":
      return { slot: { left: cx - LABEL_SLOT / 2, top: box.below.top, alignItems: "center" }, origin: "50% 0%" };
    case "above":
      return {
        slot: { left: cx - LABEL_SLOT / 2, top: top - gap - LABEL_HEIGHT, alignItems: "center" },
        origin: "50% 100%",
      };
    case "right":
      return {
        slot: { left: left + width + gap, top: cy - LABEL_HEIGHT / 2, alignItems: "flex-start" },
        origin: "0% 50%",
      };
    case "left":
      return {
        slot: { left: left - gap - LABEL_SLOT, top: cy - LABEL_HEIGHT / 2, alignItems: "flex-end" },
        origin: "100% 50%",
      };
  }
}

const LABEL_SLOT = 240;
/** De hoogte van een label op het scherm (de ✕ is 26 pt), en de ruimte tot het kader. */
const LABEL_HEIGHT = 30;
const LABEL_GAP = 4;

/**
 * Een kader: volgt plek en maat van het gezicht (meezoomen), maar lijn en
 * afronding blijven op schermmaat (gedeeld door de zoom), zoals de labels.
 * Eén lijn van 2 pt, met een zachte schaduw voor contrast op een lichte foto.
 */
function Frame({
  rect,
  free,
  dimmed,
  primary,
  zoom,
}: {
  rect: Rect;
  free: boolean;
  dimmed: boolean;
  primary: string;
  zoom: number;
}) {
  const line = (dimmed ? 1.5 : 2) / zoom;
  const color = dimmed ? "rgba(255,255,255,0.6)" : free ? "#FFFFFF" : primary;
  return (
    <View
      pointerEvents="none"
      style={[
        styles.abs,
        styles.frame,
        {
          left: rect.left,
          top: rect.top,
          width: rect.width,
          height: rect.height,
          borderWidth: line,
          borderColor: color,
          borderRadius: FRAME_RADIUS / zoom,
          shadowRadius: 2 / zoom,
        },
        dimmed && styles.dashed,
      ]}
    />
  );
}

const FRAME_RADIUS = 6;
/** Het "?"-label: een ronde badge. */
const BADGE = 28;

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
  // Een gezicht uit `samples` van `faces.clusterSummaries` (met de stand en `hasFormats` van de foto), of uit `onPhoto`.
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
  name: { minHeight: NAME_ROW, justifyContent: "center" },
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
  pickTitle: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: space.xs },
  onBar: { color: "#FFFFFF" },
  navTitleRow: { flexDirection: "row", alignItems: "center", gap: space.xs },
  pickInfo: { gap: space.s, paddingHorizontal: size.screenMargin, paddingVertical: space.m },
  chipLight: { backgroundColor: "rgba(127,127,127,0.16)" },
  chipDark: { backgroundColor: "rgba(255,255,255,0.14)" },
  addChipLight: { borderColor: "rgba(3,105,161,0.6)" },
  addChipDark: { borderColor: "rgba(255,255,255,0.6)" },
  headerTextButton: { minHeight: size.touchMin, justifyContent: "center", paddingHorizontal: space.xs },
  overlayHead: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    minHeight: size.touchMin + space.s * 2,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: space.s,
    backgroundColor: "rgba(15, 23, 42, 0.62)",
  },
  overlaySide: { minWidth: 96 },
  overlaySideRight: { alignItems: "flex-end" },
  overlayFoot: { position: "absolute", left: 0, right: 0, bottom: space.m, alignItems: "center", gap: space.s },
  overlayNotice: { alignSelf: "stretch", paddingHorizontal: size.screenMargin },
  overlayChip: { backgroundColor: "rgba(15, 23, 42, 0.72)" },
  noFaceHead: { flexDirection: "row", alignItems: "center", gap: space.s },
  bold: { fontWeight: "700" },
  headerRight: { alignItems: "flex-end" },
  headerRightButton: { minHeight: size.touchMin, justifyContent: "center" },
  cropTop: { alignItems: "center", paddingBottom: space.s },
  chips: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.s },
  chip: {
    minHeight: size.touchMin,
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    paddingLeft: space.m,
    paddingRight: space.xs,
    borderRadius: 999,
    backgroundColor: "rgba(255,255,255,0.14)",
  },
  addChip: {
    paddingRight: space.m,
    borderWidth: 1.5,
    borderColor: "rgba(255,255,255,0.6)",
    backgroundColor: "transparent",
  },
  remove: { width: 26, height: 26, borderRadius: 13, alignItems: "center", justifyContent: "center" },
  labelSlot: { position: "absolute", width: 240, height: 30, justifyContent: "center" },
  label: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    paddingLeft: space.s,
    paddingRight: space.xs,
    paddingVertical: 2,
    minHeight: 30,
    borderRadius: 999,
    backgroundColor: "rgba(15, 23, 42, 0.82)",
  },
  dim: { opacity: 0.6 },
  badgeText: { fontSize: 17, fontWeight: "700", lineHeight: 20, textAlign: "center", includeFontPadding: false },
  badge: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(15, 23, 42, 0.82)",
  },
  frame: { shadowColor: "#000000", shadowOpacity: 0.5, shadowOffset: { width: 0, height: 0 } },
  dashed: { borderStyle: "dashed" },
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
